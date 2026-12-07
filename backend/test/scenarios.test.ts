/**
 * End-to-end scenarios for the multi-movie engine, run against an injected fake data source and a
 * fake Telegram sender (test fixtures only; production always reads the live Star Cineplex data).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "movie-alert-")), "test.db");
Object.assign(process.env, {
  DATABASE_PATH: dbFile,
  TELEGRAM_BOT_TOKEN: "test-token",
  TELEGRAM_CHAT_ID: "1",
  PLAYWRIGHT_ENABLED: "false",
  PER_MOVIE_DELAY_MS: "0",
  SEED_LEGACY_MOVIE: "false",
  MONITOR_AUTOSTART: "false",
  ADMIN_TOKEN: "",
});

const { getDb, closeDb, setSetting } = await import("../src/db.js");
const { setSource, runCheck, bootScheduler, shutdownScheduler, runtimeInfo, currentStatus } = await import("../src/monitor.js");
const { setSender } = await import("../src/notifier.js");
const store = await import("../src/store.js");
const { createServer } = await import("../src/server.js");
const { MonitorError } = await import("../src/sources/http.js");
type MovieInfo = import("../src/types.js").MovieInfo;
type ShowInfo = import("../src/types.js").ShowInfo;

// ---------- fixtures ----------
function movie(id: string, title: string, over: Partial<MovieInfo> = {}): MovieInfo {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return {
    id, slug, title, classification: "ComingSoon", bdReleaseMode: "coming-soon", isNowShowing: false, isUpcoming: true,
    releaseDate: "2027-01-01", localReleaseDate: "2027-01-02", formats: ["2D"], durationMinutes: 120,
    pageUrl: `https://starcineplex.com/movies/${slug}`, genres: ["action"], posterUrl: null, synopsis: "x", ...over,
  };
}
function show(id: string, over: Partial<ShowInfo> = {}): ShowInfo {
  return {
    id, venueId: "v1", venueName: "Bashundhara City Shopping Mall, Panthapath", venueSlug: "bashundhara-city", hallName: "Hall 1",
    date: "2027-01-02", time: "19:10", startsAt: "2027-01-02T13:10:00.000Z", format: "2D", language: "en", status: "Selling",
    totalSeats: 100, availableSeats: 100, onlineSeats: 100, salesChannel: "Both", minPriceBdt: 850, bookable: true,
    bookingUrl: `https://starcineplex.com/shows/${id}/seats`, ...over,
  };
}

const DOOM = movie("doom", "Avengers: Doomsday");
const SPIDEY = movie("spidey", "Spider-Man: Brand New Day", { classification: "Released", isNowShowing: true, isUpcoming: false, bdReleaseMode: null });
const DUNE = movie("dune", "Dune: Part Three");
const MI = movie("mi9", "Mission: Impossible 9");
const OTHER = movie("other", "Some Other Film");

const fake = { listing: [DOOM, SPIDEY, DUNE] as MovieInfo[], shows: new Map<string, ShowInfo[]>(), failListing: false, showCalls: [] as string[] };
fake.shows.set("spidey", [show("s1"), show("s2", { venueId: "v2", venueName: "Centrepoint, Uttara" })]);
setSource({
  fetchListing: async () => {
    if (fake.failListing) throw new MonitorError("Network error: connection reset", "network");
    return fake.listing;
  },
  fetchShows: async (m) => {
    fake.showCalls.push(m.id);
    return fake.shows.get(m.id) ?? [];
  },
  fetchVenues: async () => [],
});
const sent: string[] = [];
setSender(async (text) => {
  sent.push(text);
  return { ok: true };
});
const take = () => sent.splice(0, sent.length);

// HTTP API (search / watchlist endpoints)
const server = createServer().listen(0);
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const api = async (p: string, init?: RequestInit) => {
  const r = await fetch(base + p, { ...init, headers: { "Content-Type": "application/json" } });
  return { status: r.status, body: (await r.json()) as any };
};
const watchByTitle = (t: string) => store.activeWatchItems().find((w) => w.requested_title === t)!;
const jobOf = (t: string) => store.getJob(watchByTitle(t).id);

test("baseline: first round learns the catalogue silently", async () => {
  const r = await runCheck("manual");
  assert.equal(r.ok, true);
  assert.equal(store.listMovies({ filter: "all" }).length, 3);
  assert.deepEqual(take(), [], "no 'new movie' spam for the existing catalogue");
});

test("1. add Avengers: Doomsday to the watchlist", async () => {
  const doomRow = store.getMovieByStarId("doom")!;
  const res = await api("/api/watchlist", { method: "POST", body: JSON.stringify({ movieId: doomRow.id }) });
  assert.equal(res.status, 201);
  await runCheck("manual");
  const msgs = take();
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /MOVIE ALERT: AVENGERS: DOOMSDAY/);
  assert.match(msgs[0], /Booking: Not open yet/);
  assert.equal(jobOf("Avengers: Doomsday").status, "monitoring");
});

test("2. add multiple different movies (each gets its own job and status)", async () => {
  for (const id of ["spidey", "dune"]) {
    const res = await api("/api/watchlist", { method: "POST", body: JSON.stringify({ movieId: store.getMovieByStarId(id)!.id }) });
    assert.equal(res.status, 201);
  }
  await runCheck("manual");
  const msgs = take();
  assert.equal(msgs.length, 2);
  assert.ok(msgs.some((m) => /SPIDER-MAN: BRAND NEW DAY/.test(m) && /Booking: <b>OPEN<\/b> \(2 bookable shows\)/.test(m)));
  assert.ok(msgs.some((m) => /DUNE: PART THREE/.test(m)));
  assert.equal(jobOf("Spider-Man: Brand New Day").status, "tickets_available");
  assert.equal(jobOf("Dune: Part Three").status, "monitoring");
  assert.equal(currentStatus(), "stopped", "global status reflects the stopped scheduler");
});

test("2b. no duplicate monitoring jobs for the same film", async () => {
  const res = await api("/api/watchlist", { method: "POST", body: JSON.stringify({ title: "avengers doomsday" }) });
  assert.equal(res.status, 200);
  assert.equal(res.body.created, false);
  assert.equal(store.activeWatchItems().length, 3);
});

test("3. search for a movie (autocomplete + filters)", async () => {
  const s = await api("/api/movies/search?q=spider");
  assert.equal(s.body.length, 1);
  assert.equal(s.body[0].title, "Spider-Man: Brand New Day");
  assert.ok(s.body[0].watchId);
  const now = await api("/api/movies?filter=now");
  assert.deepEqual(now.body.map((m: any) => m.title), ["Spider-Man: Brand New Day"]);
  const up = await api("/api/movies?filter=upcoming");
  assert.equal(up.body.length, 2);
});

test("3b. numbering styles match: 'dune 3' finds and links 'Dune: Part Three'", async () => {
  for (const q of ["dune 3", "Dune three", "dune part iii", "dun"]) {
    const r = await api(`/api/movies/search?q=${encodeURIComponent(q)}`);
    assert.deepEqual(r.body.map((m: any) => m.title), ["Dune: Part Three"], q);
  }
  // Already watched (added in step 2): typing "Dune 3" must not create a second, never-matching entry.
  const res = await api("/api/watchlist", { method: "POST", body: JSON.stringify({ title: "Dune 3" }) });
  assert.equal(res.body.created, false);
  assert.equal(res.body.item.movie.title, "Dune: Part Three");
});

test("4. add a movie that is not listed yet (by title)", async () => {
  const res = await api("/api/watchlist", { method: "POST", body: JSON.stringify({ title: "Mission: Impossible 9" }) });
  assert.equal(res.status, 201);
  assert.equal(res.body.item.movie, null);
  await runCheck("manual");
  const msgs = take();
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /MISSION: IMPOSSIBLE 9/);
  assert.match(msgs[0], /Not listed on Star Cineplex yet/);
  assert.equal(jobOf("Mission: Impossible 9").status, "not_listed");
});

test("5. detect when a movie appears on Star Cineplex (+ new unwatched film alert)", async () => {
  fake.listing = [DOOM, SPIDEY, DUNE, MI, OTHER];
  await runCheck("manual");
  const msgs = take();
  const listed = msgs.filter((m) => /MISSION: IMPOSSIBLE 9/.test(m));
  assert.equal(listed.length, 1, "watched film gets exactly one alert");
  assert.match(listed[0], /is on Star Cineplex/);
  assert.ok(msgs.some((m) => /NEW MOVIE ADDED!/.test(m) && /Some Other Film/.test(m)), "unwatched new film announced");
  assert.ok(!msgs.some((m) => /NEW MOVIE ADDED!/.test(m) && /Mission/.test(m)), "no second alert for the watched one");
  assert.ok(watchByTitle("Mission: Impossible 9").movie_id, "entry linked to the listed film");
});

test("6. detect when advance booking opens", async () => {
  fake.shows.set("doom", [show("d1"), show("d2", { time: "21:30" })]);
  await runCheck("manual");
  const msgs = take();
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /MOVIE ALERT: AVENGERS: DOOMSDAY/);
  assert.match(msgs[0], /Booking is now OPEN!/);
  assert.match(msgs[0], /https:\/\/starcineplex\.com\/shows\/d1\/seats/);
  assert.equal(jobOf("Avengers: Doomsday").status, "tickets_available");
  const hist = getDb().prepare("SELECT COUNT(*) AS n FROM showtime_history WHERE change = 'added'").get() as { n: number };
  assert.ok(hist.n >= 4);
});

test("7. detect new showtimes (and respect per-movie switches)", async () => {
  fake.shows.set("doom", [show("d1"), show("d2", { time: "21:30" }), show("d3", { date: "2027-01-03", startsAt: "2027-01-03T13:10:00.000Z" })]);
  await runCheck("manual");
  let msgs = take();
  assert.ok(msgs.some((m) => /AVENGERS: DOOMSDAY/.test(m) && /New showtimes/.test(m)));
  assert.ok(msgs.some((m) => /New dates are bookable/.test(m)));

  // Turn off "new showtimes" for Spider-Man only; its new show must not alert.
  const sp = watchByTitle("Spider-Man: Brand New Day");
  await api(`/api/watchlist/${sp.id}`, { method: "PATCH", body: JSON.stringify({ prefs: { onNewShowtimes: false } }) });
  fake.shows.set("spidey", [...fake.shows.get("spidey")!, show("s3", { time: "10:00" })]);
  await runCheck("manual");
  msgs = take();
  assert.ok(!msgs.some((m) => /SPIDER-MAN/.test(m) && /New showtimes/.test(m)));
});

test("8+9. correct alert per movie, and no duplicates when nothing changed", async () => {
  await runCheck("manual");
  await runCheck("manual");
  assert.deepEqual(take(), []);
  const n = getDb().prepare("SELECT COUNT(*) AS n, COUNT(DISTINCT dedupe_key) AS d FROM notifications").get() as { n: number; d: number };
  assert.equal(n.n, n.d);
  const unlinked = getDb().prepare("SELECT COUNT(*) AS n FROM notifications WHERE type NOT IN ('NEW_MOVIE_ADDED') AND watch_id IS NULL").get() as { n: number };
  assert.equal(unlinked.n, 0, "every movie alert is linked to its film");
});

test("a failed check is never reported as 'no tickets'", async () => {
  fake.failListing = true;
  const r = await runCheck("manual");
  assert.equal(r.ok, false);
  assert.equal(jobOf("Avengers: Doomsday").status, "error");
  assert.ok(store.jobSnapshot(jobOf("Avengers: Doomsday"))!.shows.length === 3, "last good data kept");
  assert.ok(!take().some((m) => /closed|sold out|no bookable/i.test(m)));
  fake.failListing = false;
  await runCheck("manual");
  assert.equal(jobOf("Avengers: Doomsday").status, "tickets_available");
  assert.ok(!take().some((m) => /Booking is now OPEN/.test(m)), "recovery doesn't re-announce");
});

test("10. remove a movie and stop monitoring it", async () => {
  const sp = watchByTitle("Spider-Man: Brand New Day");
  const res = await api(`/api/watchlist/${sp.id}`, { method: "DELETE" });
  assert.equal(res.status, 200);
  fake.showCalls.length = 0;
  fake.shows.set("spidey", [...fake.shows.get("spidey")!, show("s9")]);
  await runCheck("manual");
  assert.ok(!fake.showCalls.includes("spidey"), "no requests for a removed film");
  assert.ok(!take().some((m) => /SPIDER-MAN/.test(m)));
  assert.equal(store.activeWatchItems().length, 3);
});

test("11. restart the backend and monitoring resumes where it left off", async () => {
  setSetting("monitoringEnabled", true);
  closeDb(); // simulate process restart: drop the connection, reopen the same file
  getDb();
  bootScheduler();
  assert.ok(runtimeInfo().nextCheckAt, "scheduler re-armed automatically");
  shutdownScheduler();
  assert.equal(store.activeWatchItems().length, 3);
  await runCheck("startup");
  assert.deepEqual(take(), [], "no duplicate alerts after restart");
  assert.equal(jobOf("Avengers: Doomsday").status, "tickets_available");
  server.close();
});

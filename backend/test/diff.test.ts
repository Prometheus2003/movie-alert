import { test } from "node:test";
import assert from "node:assert/strict";
import { diffSnapshots } from "../src/diff.js";
import { renderEvent } from "../src/format.js";
import { matchesPreferences } from "../src/notifier.js";
import type { MovieInfo, ShowInfo, Snapshot } from "../src/types.js";

const movie: MovieInfo = {
  id: "m1",
  slug: "avengers-doomsday",
  title: "Avengers: Doomsday",
  classification: "ComingSoon",
  bdReleaseMode: "coming-soon",
  isNowShowing: false,
  isUpcoming: true,
  releaseDate: "2026-12-16",
  localReleaseDate: "2026-12-18",
  formats: ["2D", "3D"],
  durationMinutes: 149,
  pageUrl: "https://starcineplex.com/movies/avengers-doomsday",
};

function show(id: string, over: Partial<ShowInfo> = {}): ShowInfo {
  return {
    id,
    venueId: "v1",
    venueName: "Bashundhara City Shopping Mall, Panthapath",
    venueSlug: "bashundhara-city",
    hallName: "Hall 1",
    date: "2026-12-18",
    time: "19:10",
    startsAt: "2026-12-18T13:10:00.000Z",
    format: "3D",
    language: "en",
    status: "Selling",
    totalSeats: 100,
    availableSeats: 100,
    onlineSeats: 100,
    salesChannel: "Both",
    minPriceBdt: 850,
    bookable: true,
    bookingUrl: `https://starcineplex.com/shows/${id}/seats`,
    ...over,
  };
}
const snap = (shows: ShowInfo[], m: MovieInfo | null = movie, at = "2026-12-10T00:00:00.000Z"): Snapshot => ({
  checkedAt: at,
  source: "api",
  movie: m,
  shows,
  page: null,
});
const types = (evs: { type: string }[]) => evs.map((e) => e.type).sort();

test("first check with listed movie and no shows -> MOVIE_LISTED only", () => {
  assert.deepEqual(types(diffSnapshots(null, snap([]))), ["MOVIE_LISTED"]);
});

test("unchanged state produces no events (no duplicate notifications)", () => {
  const s = snap([show("a")]);
  assert.deepEqual(diffSnapshots(s, snap([show("a")])), []);
  assert.deepEqual(diffSnapshots(snap([]), snap([])), []);
});

test("booking opens -> single BOOKING_OPEN containing all bookable shows", () => {
  const evs = diffSnapshots(snap([]), snap([show("a"), show("b", { venueId: "v2", venueName: "Centrepoint, Uttara" })]));
  assert.deepEqual(types(evs), ["BOOKING_OPEN"]);
  assert.equal(evs[0].shows?.length, 2);
});

test("showtimes announced but not bookable -> NEW_SHOWTIMES, no BOOKING_OPEN", () => {
  const evs = diffSnapshots(snap([]), snap([show("a", { bookable: false, status: "Scheduled" })]));
  assert.deepEqual(types(evs), ["NEW_SHOWTIMES"]);
});

test("new shows after booking open -> NEW_SHOWTIMES (+ NEW_DATES / NEW_BRANCHES when applicable)", () => {
  const prev = snap([show("a")]);
  const curr = snap([show("a"), show("b", { date: "2026-12-19", venueId: "v2", venueName: "Centrepoint, Uttara" })]);
  assert.deepEqual(types(diffSnapshots(prev, curr)), ["NEW_BRANCHES", "NEW_DATES", "NEW_SHOWTIMES"]);
});

test("existing show becomes bookable -> SHOWS_AVAILABLE_AGAIN", () => {
  const prev = snap([show("a"), show("b", { bookable: false, availableSeats: 0 })]);
  const curr = snap([show("a"), show("b")]);
  assert.deepEqual(types(diffSnapshots(prev, curr)), ["SHOWS_AVAILABLE_AGAIN"]);
});

test("status change Coming Soon -> Now Showing is reported", () => {
  const now = { ...movie, classification: "Released", isNowShowing: true, bdReleaseMode: null };
  assert.deepEqual(types(diffSnapshots(snap([]), snap([], now))), ["MOVIE_STATUS_CHANGED"]);
});

test("sold out and cancellations are history-only (no notify)", () => {
  const prev = snap([show("a"), show("b")]);
  const curr = snap([show("a", { bookable: false, availableSeats: 0 })]);
  const evs = diffSnapshots(prev, curr);
  assert.ok(evs.every((e) => !e.notify || e.type === "BOOKING_CLOSED"));
  assert.ok(types(evs).includes("SHOWS_SOLD_OUT"));
  assert.ok(types(evs).includes("SHOWS_CANCELLED"));
});

test("dedupe keys are stable for the same facts", () => {
  const a = diffSnapshots(snap([]), snap([show("x"), show("y")]));
  const b = diffSnapshots(snap([]), snap([show("y"), show("x")], movie, "2026-12-11T00:00:00.000Z"));
  assert.equal(a[0].dedupeKey, b[0].dedupeKey);
});

test("preferences filter by branch and time window", () => {
  const s = show("a", { venueId: "v1", time: "19:10" });
  assert.equal(matchesPreferences(s, { branches: [], timeWindows: [] }), true);
  assert.equal(matchesPreferences(s, { branches: ["v2"], timeWindows: [] }), false);
  assert.equal(matchesPreferences(s, { branches: ["v1"], timeWindows: ["evening"] }), true);
  assert.equal(matchesPreferences(s, { branches: [], timeWindows: ["morning"] }), false);
});

test("BOOKING_OPEN message contains real booking link and required headline", () => {
  const [ev] = diffSnapshots(snap([]), snap([show("abc")]));
  const msg = renderEvent(ev, movie, null);
  assert.match(msg.text, /AVENGERS: DOOMSDAY TICKETS ARE LIVE!/);
  assert.match(msg.text, /https:\/\/starcineplex\.com\/shows\/abc\/seats/);
  assert.match(msg.text, /Cinema: <b>Bashundhara City/);
  assert.equal(msg.button?.url, "https://starcineplex.com/shows/abc/seats");
  assert.ok(msg.text.length < 4096);
});

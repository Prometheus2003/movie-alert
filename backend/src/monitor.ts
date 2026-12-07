/**
 * Multi-movie monitoring engine.
 *
 * Each round (default every 120 s):
 *   1. fetch the official Star Cineplex listing once (all Now Showing + Coming Soon films),
 *      save it, and detect newly added films;
 *   2. for every film on the watchlist, one at a time: link hand-typed titles to listed films,
 *      fetch that film's showtimes, compare with its previous snapshot, and alert per its settings.
 * A failed request never counts as "no tickets": the previous good state is kept and the
 * film/round is marked as an error.
 */
import { createHash } from "node:crypto";
import { config } from "./config.js";
import { getDb, getSetting, nowIso, prune, setSetting } from "./db.js";
import { diffSnapshots, summarize } from "./diff.js";
import { log } from "./logger.js";
import { notifyEvent, notifySystem, retryFailed } from "./notifier.js";
import { MonitorError } from "./sources/http.js";
import { verifyMoviePage } from "./sources/pageVerifier.js";
import { liveSource, type DataSource } from "./sources/starApi.js";
import {
  activeWatchItems,
  findListedMatch,
  getJob,
  getMovieRow,
  getPrefs,
  jobSnapshot,
  linkWatch,
  recordShows,
  rowToMovie,
  saveJobFailure,
  saveJobSuccess,
  setJobStatus,
  upsertListing,
  type MovieRow,
  type WatchRow,
} from "./store.js";
import { esc } from "./telegram.js";
import {
  EVENT_PREF,
  type ChangeEvent,
  type JobStatus,
  type MonitorStatus,
  type MovieInfo,
  type PageVerification,
  type ShowInfo,
  type Snapshot,
} from "./types.js";

const short = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let source: DataSource = liveSource;
/** Tests inject a fake data source; production always uses the live public endpoints. */
export function setSource(s: DataSource) {
  source = s;
}

interface RuntimeState {
  running: boolean;
  currentCheck: Promise<CheckResult> | null;
  timer: NodeJS.Timeout | null;
  nextCheckAt: string | null;
  lastPageCheckAt: number;
  pageBlockedUntil: number;
  pageRotation: number;
  lastPage: PageVerification | null;
  lastManualCheckAt: number;
  startedAt: string;
}
const rt: RuntimeState = {
  running: false,
  currentCheck: null,
  timer: null,
  nextCheckAt: null,
  lastPageCheckAt: 0,
  pageBlockedUntil: 0,
  pageRotation: 0,
  lastPage: null,
  lastManualCheckAt: 0,
  startedAt: nowIso(),
};

export interface CheckResult {
  checkId: number;
  ok: boolean;
  summary: string;
  error?: string;
  events: (ChangeEvent & { watchId?: number })[];
}

// ---------- settings ----------
export const isEnabled = () => getSetting<boolean>("monitoringEnabled", config.autostart);
export const checkIntervalSeconds = () => Math.max(60, getSetting<number>("checkIntervalSeconds", config.checkIntervalSeconds));
export const notifyNewMovies = () => getSetting<boolean>("notifyNewMovies", true);
const failures = () => getSetting<number>("consecutiveFailures", 0);

export function currentStatus(): MonitorStatus {
  if (!isEnabled()) return "stopped";
  if (failures() > 0) return "error";
  const rows = getDb()
    .prepare("SELECT j.status FROM monitoring_jobs j JOIN watchlist w ON w.id = j.watch_id WHERE w.removed_at IS NULL")
    .all() as { status: JobStatus }[];
  if (rows.some((r) => r.status === "tickets_available")) return "tickets_available";
  if (rows.some((r) => r.status === "showtimes_announced")) return "showtimes_announced";
  if (rows.some((r) => r.status === "error")) return "error";
  return "monitoring";
}

export function runtimeInfo() {
  return {
    running: rt.running,
    nextCheckAt: isEnabled() ? rt.nextCheckAt : null,
    lastPage: rt.lastPage,
    pageBlockedUntil: rt.pageBlockedUntil ? new Date(rt.pageBlockedUntil).toISOString() : null,
    startedAt: rt.startedAt,
    consecutiveFailures: failures(),
    intervalSeconds: checkIntervalSeconds(),
  };
}

// ---------- one round ----------
export function runCheck(trigger: "schedule" | "manual" | "startup" | "watch-added"): Promise<CheckResult> {
  if (rt.currentCheck) return rt.currentCheck;
  const p = withTimeout(doCheck(trigger), 10 * 60_000).finally(() => {
    rt.running = false;
    rt.currentCheck = null;
  });
  rt.running = true;
  rt.currentCheck = p;
  return p;
}

export function manualCheckAllowed(): { ok: boolean; waitSeconds: number } {
  const wait = rt.lastManualCheckAt + config.minManualCheckGapSeconds * 1000 - Date.now();
  return { ok: wait <= 0, waitSeconds: Math.ceil(Math.max(0, wait) / 1000) };
}
export function markManualCheck() {
  rt.lastManualCheckAt = Date.now();
}

async function doCheck(trigger: string): Promise<CheckResult> {
  const db = getDb();
  const started = Date.now();
  const checkId = Number(db.prepare("INSERT INTO checks (started_at, trigger, ok) VALUES (?, ?, 0)").run(nowIso(), trigger).lastInsertRowid);
  const items = activeWatchItems();

  // 1. Official listing
  let listing: MovieInfo[];
  try {
    listing = await source.fetchListing();
  } catch (err) {
    const e = asMonitorError(err);
    for (const it of items) {
      if (it.paused) continue;
      saveJobFailure(it.id, `Listing unavailable: ${e.message}`);
      db.prepare("INSERT INTO movie_checks (check_id, watch_id, created_at, ok, status, summary, error) VALUES (?, ?, ?, 0, 'error', ?, ?)").run(
        checkId,
        it.id,
        nowIso(),
        "Check failed; availability UNKNOWN (not assumed unavailable)",
        e.message,
      );
    }
    finishCheck(checkId, started, false, "Check failed; availability UNKNOWN (not assumed unavailable)", 0, 0, e);
    log.error(`Check #${checkId} failed (${e.kind}): ${e.message}`);
    await onFailure(checkId, e, items);
    return { checkId, ok: false, summary: "Check failed", error: e.message, events: [] };
  }

  const { newlyListed } = upsertListing(listing);
  const baselined = getSetting<boolean>("catalogBaselined", false);

  // 2. Each watched film, sequentially (polite)
  const allEvents: CheckResult["events"] = [];
  let okCount = 0;
  let bookable = 0;
  let announced = 0;
  let pageSlotUsed = false;
  const pageDue = config.playwrightEnabled && Date.now() - rt.lastPageCheckAt > config.pageCheckIntervalMinutes * 60_000;
  const rotateStart = rt.pageRotation++;
  for (const [idx, it] of items.entries()) {
    if (it.paused) {
      setJobStatus(it.id, "paused");
      continue;
    }
    if (idx > 0 && config.perMovieDelayMs) await sleep(config.perMovieDelayMs);
    const wantPeriodicPage = pageDue && !pageSlotUsed && (idx + rotateStart) % Math.max(1, items.length) === 0;
    const r = await checkItem(it, checkId, wantPeriodicPage);
    if (r.pageUsed) pageSlotUsed = true;
    if (r.ok) okCount++;
    bookable += r.bookable;
    announced += r.announced;
    allEvents.push(...r.events.map((e) => ({ ...e, watchId: it.id })));
  }

  // 3. New films on Star Cineplex (the very first round only learns the catalogue, silently)
  if (baselined) {
    const watchedIds = new Set(activeWatchItems().map((w) => w.movie_id).filter(Boolean));
    for (const m of newlyListed) {
      const ev: ChangeEvent = {
        type: "NEW_MOVIE_ADDED",
        message: `New on Star Cineplex: ${m.title}`,
        dedupeKey: `new_movie:${m.star_id}`,
        notify: true,
      };
      db.prepare("INSERT INTO events (created_at, check_id, type, message, movie_id) VALUES (?, ?, ?, ?, ?)").run(nowIso(), checkId, ev.type, ev.message, m.id);
      allEvents.push(ev);
      // Watched films already get their own "now listed" alert.
      if (notifyNewMovies() && !watchedIds.has(m.id)) await notifyEvent(ev, rowToMovie(m), null, { movieRowId: m.id });
    }
  }
  if (!baselined) setSetting("catalogBaselined", true);

  const active = items.filter((i) => !i.paused).length;
  const summary = `${listing.length} films listed · ${okCount}/${active} watched film(s) checked · ${bookable} bookable show(s)`;
  const allOk = okCount === active;
  finishCheck(checkId, started, allOk, summary, bookable, announced, allOk ? undefined : new MonitorError("Some films could not be checked", "network"));
  await onSuccess();
  await retryFailed();
  if (checkId % 50 === 0) prune();
  log.info(`Check #${checkId} (${trigger}): ${summary}`, { ms: Date.now() - started });
  return { checkId, ok: allOk, summary, events: allEvents };
}

function finishCheck(checkId: number, started: number, ok: boolean, summary: string, bookable: number, announced: number, e?: MonitorError) {
  getDb()
    .prepare(
      `UPDATE checks SET finished_at = ?, ok = ?, status = ?, summary = ?, error = ?, error_kind = ?, duration_ms = ?, bookable_count = ?, announced_count = ? WHERE id = ?`,
    )
    .run(nowIso(), ok ? 1 : 0, ok ? "ok" : "error", summary, e?.message ?? null, e?.kind ?? null, Date.now() - started, bookable, announced, checkId);
}

function jobStatusOf(s: Snapshot): JobStatus {
  if (!s.movie) return "not_listed";
  if (s.shows.some((x) => x.bookable)) return "tickets_available";
  if (s.shows.length) return "showtimes_announced";
  return "monitoring";
}

async function checkItem(item: WatchRow, checkId: number, periodicPage: boolean) {
  const db = getDb();
  const job = getJob(item.id);
  const prev = jobSnapshot(job);
  const firstCheck = job.last_snapshot === null;
  const prefs = getPrefs(item.id);
  const out = { ok: false, bookable: 0, announced: 0, events: [] as ChangeEvent[], pageUsed: false };

  // Link to the listed film (handles titles typed before the film existed on the site).
  let row: MovieRow | undefined = item.movie_id ? getMovieRow(item.movie_id) : undefined;
  if (!row || !row.listed) {
    const match = findListedMatch(item);
    if (match) {
      if (match.id !== item.movie_id) {
        linkWatch(item.id, match.id, match.slug);
        log.info(`Watchlist "${item.requested_title}" linked to listed film "${match.title}"`);
      }
      row = match;
    }
  }
  const movie = row && row.listed ? rowToMovie(row) : null;

  let shows: ShowInfo[] = [];
  if (movie) {
    try {
      shows = await source.fetchShows(movie, new Date());
    } catch (err) {
      const e = asMonitorError(err);
      saveJobFailure(item.id, e.message);
      db.prepare("INSERT INTO movie_checks (check_id, watch_id, created_at, ok, status, summary, error) VALUES (?, ?, ?, 0, 'error', ?, ?)").run(
        checkId,
        item.id,
        nowIso(),
        "Showtimes unavailable; availability UNKNOWN",
        e.message,
      );
      log.warn(`Showtimes check failed for "${movie.title}" (${e.kind}): ${e.message}`);
      return out;
    }
  }
  const snap: Snapshot = { checkedAt: nowIso(), source: "api", movie, shows, page: null };

  // Playwright: confirm before a booking alert, plus a periodic layout check (one film per interval).
  const prevBookable = new Set(prev?.shows.filter((s) => s.bookable).map((s) => s.id) ?? []);
  const newlyBookable = shows.some((s) => s.bookable && !prevBookable.has(s.id));
  if (movie && config.playwrightEnabled && Date.now() >= rt.pageBlockedUntil && ((newlyBookable && !firstCheck) || periodicPage)) {
    out.pageUsed = periodicPage;
    rt.lastPageCheckAt = Date.now();
    snap.page = await verifyMoviePage(movie.slug, movie.title);
    rt.lastPage = snap.page;
    await handlePageFindings(snap);
  }

  const events = diffSnapshots(prev, snap);
  const movieRowId = row?.id ?? null;
  for (const ev of events) {
    db.prepare("INSERT INTO events (created_at, check_id, type, message, data, movie_id, watch_id) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      nowIso(),
      checkId,
      ev.type,
      ev.message,
      JSON.stringify({ shows: ev.shows?.slice(0, 50), ...ev.data }),
      movieRowId,
      item.id,
    );
    log.info(`Change detected [${movie?.title ?? item.requested_title}]: ${ev.type}`, { message: ev.message });
  }
  if (movie && row) recordShows(row.id, shows);
  const status = jobStatusOf(snap);
  const summary = movie ? summarize(snap) : `Waiting for "${item.requested_title}" to appear on Star Cineplex`;
  // Persist before sending: a crash mid-send can't produce a duplicate (dedupe keys also guard this).
  saveJobSuccess(item.id, status, snap, summary);
  db.prepare("INSERT INTO movie_checks (check_id, watch_id, created_at, ok, status, summary) VALUES (?, ?, ?, 1, ?, ?)").run(
    checkId,
    item.id,
    nowIso(),
    status,
    summary,
  );

  const ctx = { watchId: item.id, movieRowId };
  if (firstCheck) {
    // First look at a newly added film: one confirmation with its current state, no backlog of "changes".
    if (prefs.enabled) {
      await notifyEvent(
        {
          type: "WATCH_ADDED",
          message: `Monitoring started: ${summary}`,
          data: { title: item.requested_title, showCount: shows.length, bookableCount: shows.filter((s) => s.bookable).length },
          dedupeKey: `watch_added:${item.id}`,
          notify: true,
        },
        movie,
        snap.page,
        ctx,
      );
    }
  } else if (prefs.enabled) {
    const titleMovie = movie ?? prev?.movie ?? null;
    for (const ev of events) {
      const key = EVENT_PREF[ev.type];
      const wanted = key ? prefs[key] : ev.notify;
      if (wanted) await notifyEvent(ev, titleMovie, snap.page, ctx);
    }
  }
  out.ok = true;
  out.bookable = shows.filter((s) => s.bookable).length;
  out.announced = shows.length;
  out.events = events;
  return out;
}

async function handlePageFindings(snap: Snapshot) {
  const page = snap.page;
  if (!page) return;
  if (page.blocked) {
    rt.pageBlockedUntil = Date.now() + 6 * 3600_000;
    log.warn("Page check blocked by the site's bot protection; pausing page checks for 6h (JSON checks continue)");
    return;
  }
  const day = nowIso().slice(0, 10);
  if (!page.ok || page.structureOk) setSetting("pageStructureFailures", 0);
  if (page.ok && !page.structureOk) {
    const n = getSetting<number>("pageStructureFailures", 0) + 1;
    setSetting("pageStructureFailures", n);
    log.warn(`Movie page structure not recognised (${n} in a row)`, { error: page.error });
    if (n >= 2)
      await notifySystem(
        "STRUCTURE_CHANGED",
        `page_structure:${day}`,
        `🛠️ <b>Star Cineplex page layout changed</b>\nA movie page no longer matches what the monitor expects:\n<code>${esc((page.error ?? "unknown").slice(0, 400))}</code>\nThe data check still works; ticket alerts continue.`,
      );
  }
  if (page.ok && page.structureOk && page.showtimeButtons.length > 0 && snap.shows.length === 0 && snap.movie) {
    log.warn("Page shows showtimes but the data API returned none", { movie: snap.movie.title });
    await notifySystem(
      "DATA_MISMATCH",
      `mismatch:${short(snap.movie.id + page.showtimeButtons.join("|"))}`,
      `🎬 <b>MOVIE ALERT: ${esc(snap.movie.title.toUpperCase())}</b>\n🔵 Showtimes are visible on the official page but the data feed returned none. Please check:\n${esc(page.url)}`,
    );
  }
}

async function onSuccess() {
  const n = failures();
  if (n > 0) {
    log.info(`Recovered after ${n} failed check(s)`);
    if (getSetting<boolean>("errorAlerted", false)) {
      await notifySystem("MONITOR_RECOVERED", `recovered:${nowIso()}`, `✅ <b>Monitoring recovered</b>\nStar Cineplex is reachable again after ${n} failed check(s).`);
    }
  }
  setSetting("consecutiveFailures", 0);
  setSetting("errorAlerted", false);
}

async function onFailure(checkId: number, e: MonitorError, items: WatchRow[]) {
  const n = failures() + 1;
  setSetting("consecutiveFailures", n);
  if (n === 1) setSetting("failureStreakStart", checkId);
  const streak = getSetting<number>("failureStreakStart", checkId);
  if ((e.kind === "structure" || n >= config.errorAlertAfterFailures) && !getSetting<boolean>("errorAlerted", false)) {
    const title = e.kind === "structure" ? "🛠️ <b>Star Cineplex data structure changed</b>" : "🔴 <b>Monitoring error</b>";
    const status = await notifySystem(
      e.kind === "structure" ? "STRUCTURE_CHANGED" : "MONITOR_ERROR",
      `error_streak:${streak}`,
      `${title}\n${n} check(s) in a row failed.\n<code>${esc(e.message.slice(0, 500))}</code>\n\n⚠️ Ticket availability is UNKNOWN for all ${items.length} watched film(s); it is NOT assumed unavailable. Check ${config.siteUrl}/movies manually.`,
    );
    if (status) setSetting("errorAlerted", true);
  }

  // Fallback: while the data feed is down, look at the real pages of watched films not yet bookable.
  if (!config.playwrightEnabled || Date.now() < rt.pageBlockedUntil || Date.now() - rt.lastPageCheckAt < 5 * 60_000) return;
  rt.lastPageCheckAt = Date.now();
  let checked = 0;
  for (const it of items) {
    if (checked >= 2 || it.paused || !it.movie_id) continue;
    const prev = jobSnapshot(getJob(it.id));
    if (!prev?.movie || prev.shows.some((s) => s.bookable)) continue;
    checked++;
    const page = await verifyMoviePage(prev.movie.slug, prev.movie.title);
    rt.lastPage = page;
    if (page.blocked) {
      rt.pageBlockedUntil = Date.now() + 6 * 3600_000;
      return;
    }
    if (page.ok && page.showtimeButtons.length > 0) {
      const ev: ChangeEvent = {
        type: "PAGE_SHOWS_SHOWTIMES",
        message: `Page fallback: ${page.showtimeButtons.length} showtime button(s) visible`,
        dedupeKey: `page_showtimes:${short(prev.movie.id + page.showtimeButtons.join("|"))}`,
        notify: true,
      };
      getDb()
        .prepare("INSERT INTO events (created_at, check_id, type, message, data, movie_id, watch_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(nowIso(), checkId, ev.type, ev.message, JSON.stringify({ buttons: page.showtimeButtons.slice(0, 50) }), it.movie_id, it.id);
      const prefs = getPrefs(it.id);
      if (prefs.enabled && prefs.onTicketsAvailable) await notifyEvent(ev, prev.movie, page, { watchId: it.id, movieRowId: it.movie_id });
    }
  }
}

function asMonitorError(err: unknown): MonitorError {
  return err instanceof MonitorError ? err : new MonitorError((err as Error)?.message ?? String(err), "unknown");
}

// ---------- on-demand details for films that are not on the watchlist ----------
const showsCache = new Map<string, { at: number; shows: ShowInfo[] }>();
export async function showsFor(movie: MovieInfo): Promise<ShowInfo[]> {
  const hit = showsCache.get(movie.id);
  if (hit && Date.now() - hit.at < 120_000) return hit.shows;
  const shows = await source.fetchShows(movie, new Date());
  showsCache.set(movie.id, { at: Date.now(), shows });
  return shows;
}

// ---------- scheduler ----------
function scheduleNext(delayMs?: number) {
  if (rt.timer) clearTimeout(rt.timer);
  if (!isEnabled()) {
    rt.nextCheckAt = null;
    return;
  }
  const jitter = (Math.random() * 2 - 1) * config.jitterSeconds * 1000;
  const delay = delayMs ?? Math.max(30_000, checkIntervalSeconds() * 1000 + jitter);
  rt.nextCheckAt = new Date(Date.now() + delay).toISOString();
  rt.timer = setTimeout(async () => {
    rt.timer = null;
    try {
      await runCheck("schedule");
    } catch (err) {
      log.error("Scheduled check crashed", { error: (err as Error).message });
    } finally {
      scheduleNext();
    }
  }, delay);
}

/** Re-plan the next run (e.g. after the interval setting changed). */
export function reschedule() {
  if (isEnabled() && !rt.running) scheduleNext();
}

export function startMonitoring(immediate = true) {
  setSetting("monitoringEnabled", true);
  log.info("Monitoring started");
  scheduleNext(immediate ? 1000 : undefined);
}

export function stopMonitoring() {
  setSetting("monitoringEnabled", false);
  if (rt.timer) clearTimeout(rt.timer);
  rt.timer = null;
  rt.nextCheckAt = null;
  log.info("Monitoring stopped");
}

/** Call once at boot: resumes monitoring if it was on before the restart, plus a watchdog. */
export function bootScheduler() {
  const orphaned = getDb()
    .prepare(
      "UPDATE checks SET finished_at = ?, ok = 0, status = 'error', error = 'Interrupted by server restart', error_kind = 'unknown', summary = 'Interrupted' WHERE finished_at IS NULL",
    )
    .run(nowIso()).changes;
  if (orphaned) log.warn(`Marked ${orphaned} interrupted check(s) from before the restart`);
  if (isEnabled()) {
    log.info(`Resuming monitoring after start-up (${activeWatchItems().length} film(s) on the watchlist)`);
    scheduleNext(3000);
  } else {
    log.info("Monitoring is stopped (enable it from the dashboard)");
  }
  setInterval(() => {
    if (!isEnabled() || rt.running) return;
    const overdue = !rt.nextCheckAt || Date.now() - Date.parse(rt.nextCheckAt) > checkIntervalSeconds() * 2000;
    if (overdue) {
      log.warn("Watchdog: scheduler was idle, restarting it");
      scheduleNext(1000);
    }
  }, 60_000).unref();
}

export function shutdownScheduler() {
  if (rt.timer) clearTimeout(rt.timer);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Check exceeded ${ms / 1000}s`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

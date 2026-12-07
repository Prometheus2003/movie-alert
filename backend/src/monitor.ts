import { createHash } from "node:crypto";
import { config } from "./config.js";
import { getDb, getSetting, nowIso, prune, setSetting } from "./db.js";
import { diffSnapshots, summarize } from "./diff.js";
import { log } from "./logger.js";
import { notifyEvent, notifySystem, retryFailed } from "./notifier.js";
import { MonitorError } from "./sources/http.js";
import { verifyMoviePage } from "./sources/pageVerifier.js";
import { fetchApiSnapshot } from "./sources/starApi.js";
import { esc } from "./telegram.js";
import type { ChangeEvent, MonitorStatus, PageVerification, Snapshot } from "./types.js";

const short = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 10);

interface RuntimeState {
  running: boolean;
  currentCheck: Promise<CheckResult> | null;
  timer: NodeJS.Timeout | null;
  nextCheckAt: string | null;
  lastPageCheckAt: number;
  pageBlockedUntil: number;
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
  lastPage: null,
  lastManualCheckAt: 0,
  startedAt: nowIso(),
};

export interface CheckResult {
  checkId: number;
  ok: boolean;
  summary: string;
  error?: string;
  events: ChangeEvent[];
}

// ---------- persisted state ----------
export const isEnabled = () => getSetting<boolean>("monitoringEnabled", config.autostart);
const failures = () => getSetting<number>("consecutiveFailures", 0);
export function lastSnapshot(): Snapshot | null {
  const row = getDb().prepare("SELECT data FROM snapshots ORDER BY id DESC LIMIT 1").get() as { data: string } | undefined;
  return row ? (JSON.parse(row.data) as Snapshot) : null;
}

export function currentStatus(): MonitorStatus {
  if (!isEnabled()) return "stopped";
  if (failures() > 0) return "error";
  const snap = lastSnapshot();
  if (!snap) return "monitoring";
  if (snap.shows.some((s) => s.bookable)) return "tickets_available";
  if (snap.shows.length > 0) return "showtimes_announced";
  return "monitoring";
}

export function runtimeInfo() {
  return {
    running: rt.running,
    nextCheckAt: isEnabled() ? rt.nextCheckAt : null,
    lastPage: rt.lastPage,
    startedAt: rt.startedAt,
    consecutiveFailures: failures(),
    intervalSeconds: config.checkIntervalSeconds,
  };
}

// ---------- one check ----------
export function runCheck(trigger: "schedule" | "manual" | "startup"): Promise<CheckResult> {
  if (rt.currentCheck) return rt.currentCheck;
  const p = withTimeout(doCheck(trigger), 4 * 60_000).finally(() => {
    rt.running = false;
    rt.currentCheck = null;
  });
  rt.running = true;
  rt.currentCheck = p;
  return p;
}

export function manualCheckAllowed(): { ok: boolean; waitSeconds: number } {
  const gap = config.minManualCheckGapSeconds * 1000;
  const wait = rt.lastManualCheckAt + gap - Date.now();
  return { ok: wait <= 0, waitSeconds: Math.ceil(Math.max(0, wait) / 1000) };
}
export function markManualCheck() {
  rt.lastManualCheckAt = Date.now();
}

async function doCheck(trigger: string): Promise<CheckResult> {
  const db = getDb();
  const started = Date.now();
  const checkId = Number(
    db.prepare("INSERT INTO checks (started_at, trigger, ok) VALUES (?, ?, 0)").run(nowIso(), trigger).lastInsertRowid,
  );
  const prev = lastSnapshot();
  try {
    const snap = await fetchApiSnapshot(new Date());

    // Decide whether to load the real page with Playwright.
    const prevBookable = new Set(prev?.shows.filter((s) => s.bookable).map((s) => s.id) ?? []);
    const newlyBookable = snap.shows.some((s) => s.bookable && !prevBookable.has(s.id));
    const pageDue = Date.now() - rt.lastPageCheckAt > config.pageCheckIntervalMinutes * 60_000;
    const pageBlocked = Date.now() < rt.pageBlockedUntil;
    if (config.playwrightEnabled && snap.movie && !pageBlocked && (newlyBookable || pageDue)) {
      rt.lastPageCheckAt = Date.now();
      snap.page = await verifyMoviePage(snap.movie.slug);
      rt.lastPage = snap.page;
      await handlePageFindings(snap);
    } else {
      snap.page = rt.lastPage && snap.movie ? rt.lastPage : null;
    }

    const events = diffSnapshots(prev, snap);
    for (const ev of events) {
      db.prepare("INSERT INTO events (created_at, check_id, type, message, data) VALUES (?, ?, ?, ?, ?)").run(
        nowIso(),
        checkId,
        ev.type,
        ev.message,
        JSON.stringify({ shows: ev.shows?.slice(0, 50), ...ev.data }),
      );
      log.info(`Change detected: ${ev.type}`, { message: ev.message });
    }
    // Save the snapshot BEFORE sending, so a crash mid-send cannot cause a duplicate event next time
    // (the notifications table de-duplicates by key anyway).
    db.prepare("INSERT INTO snapshots (check_id, created_at, data) VALUES (?, ?, ?)").run(checkId, nowIso(), JSON.stringify(snap));
    for (const ev of events.filter((e) => e.notify)) await notifyEvent(ev, snap.movie, snap.page);

    const summary = summarize(snap);
    db.prepare(
      `UPDATE checks SET finished_at = ?, ok = 1, status = ?, summary = ?, duration_ms = ?, bookable_count = ?, announced_count = ?, page_verified = ? WHERE id = ?`,
    ).run(
      nowIso(),
      statusOf(snap),
      summary,
      Date.now() - started,
      snap.shows.filter((s) => s.bookable).length,
      snap.shows.length,
      snap.page ? (snap.page.structureOk ? 1 : 0) : null,
      checkId,
    );
    await onSuccess();
    await retryFailed();
    if (checkId % 50 === 0) prune();
    log.info(`Check #${checkId} ok (${trigger}): ${summary}`, { ms: Date.now() - started });
    return { checkId, ok: true, summary, events };
  } catch (err) {
    const e = err instanceof MonitorError ? err : new MonitorError((err as Error).message ?? String(err), "unknown");
    db.prepare(
      "UPDATE checks SET finished_at = ?, ok = 0, status = 'error', error = ?, error_kind = ?, duration_ms = ?, summary = ? WHERE id = ?",
    ).run(nowIso(), e.message, e.kind, Date.now() - started, "Check failed; availability UNKNOWN (not assumed unavailable)", checkId);
    log.error(`Check #${checkId} failed (${e.kind}): ${e.message}`);
    await onFailure(checkId, e);
    return { checkId, ok: false, summary: "Check failed", error: e.message, events: [] };
  }
}

function statusOf(s: Snapshot): MonitorStatus {
  if (s.shows.some((x) => x.bookable)) return "tickets_available";
  if (s.shows.length) return "showtimes_announced";
  return "monitoring";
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
    // One odd render (slow load, transient error page) shouldn't page you: require 2 in a row.
    const n = getSetting<number>("pageStructureFailures", 0) + 1;
    setSetting("pageStructureFailures", n);
    log.warn(`Movie page structure not recognised (${n} in a row)`, { error: page.error });
    if (n >= 2) await notifySystem(
      "STRUCTURE_CHANGED",
      `page_structure:${day}`,
      `🛠️ <b>Star Cineplex page layout changed</b>\nThe movie page no longer matches what the monitor expects:\n<code>${esc(page.error ?? "unknown")}</code>\nThe JSON data check still works; ticket alerts continue. Please review the page checker.`,
    );
  }
  if (page.ok && page.structureOk && page.showtimeButtons.length > 0 && snap.shows.length === 0) {
    log.warn("Page shows showtimes but the data API returned none", { buttons: page.showtimeButtons.slice(0, 5) });
    await notifySystem(
      "DATA_MISMATCH",
      `mismatch:${short(page.showtimeButtons.join("|"))}`,
      `🔵 <b>Showtimes visible on the official page</b>\nThe page lists showtimes but the data feed returned none. Please check:\n${esc(page.url)}\n\n${esc(page.showtimeButtons.slice(0, 10).join("\n"))}`,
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

async function onFailure(checkId: number, e: MonitorError) {
  const n = failures() + 1;
  setSetting("consecutiveFailures", n);
  if (n === 1) setSetting("failureStreakStart", checkId);
  const streak = getSetting<number>("failureStreakStart", checkId);
  const shouldAlert = e.kind === "structure" || n >= config.errorAlertAfterFailures;
  if (shouldAlert && !getSetting<boolean>("errorAlerted", false)) {
    const title = e.kind === "structure" ? "🛠️ <b>Star Cineplex data structure changed</b>" : "🔴 <b>Monitoring error</b>";
    const status = await notifySystem(
      e.kind === "structure" ? "STRUCTURE_CHANGED" : "MONITOR_ERROR",
      `error_streak:${streak}`,
      `${title}\n${n} check(s) in a row failed.\n<code>${esc(e.message.slice(0, 500))}</code>\n\n⚠️ Ticket availability is UNKNOWN right now; it is NOT assumed unavailable. Check the website manually:\n${config.siteUrl}/movies/${config.movieSlug}`,
    );
    if (status) setSetting("errorAlerted", true);
  }

  // Fallback: if the JSON feed is down, look at the real page so a sale can still be caught.
  if (config.playwrightEnabled && (e.kind === "network" || e.kind === "http" || e.kind === "structure")) {
    const sinceLast = Date.now() - rt.lastPageCheckAt;
    if (sinceLast > 5 * 60_000 && Date.now() >= rt.pageBlockedUntil) {
      rt.lastPageCheckAt = Date.now();
      const page = await verifyMoviePage(lastSnapshot()?.movie?.slug ?? config.movieSlug);
      rt.lastPage = page;
      if (page.ok && page.showtimeButtons.length > 0) {
        const ev: ChangeEvent = {
          type: "PAGE_SHOWS_SHOWTIMES",
          message: `Page fallback: ${page.showtimeButtons.length} showtime button(s) visible`,
          dedupeKey: `page_showtimes:${short(page.showtimeButtons.join("|"))}`,
          notify: true,
        };
        getDb()
          .prepare("INSERT INTO events (created_at, check_id, type, message, data) VALUES (?, ?, ?, ?, ?)")
          .run(nowIso(), checkId, ev.type, ev.message, JSON.stringify({ buttons: page.showtimeButtons.slice(0, 50) }));
        await notifyEvent(ev, lastSnapshot()?.movie ?? null, page);
      }
    }
  }
}

// ---------- scheduler ----------
function scheduleNext(delayMs?: number) {
  if (rt.timer) clearTimeout(rt.timer);
  if (!isEnabled()) {
    rt.nextCheckAt = null;
    return;
  }
  const jitter = (Math.random() * 2 - 1) * config.jitterSeconds * 1000;
  const delay = delayMs ?? Math.max(30_000, config.checkIntervalSeconds * 1000 + jitter);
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
    .prepare("UPDATE checks SET finished_at = ?, ok = 0, status = 'error', error = 'Interrupted by server restart', error_kind = 'unknown', summary = 'Interrupted' WHERE finished_at IS NULL")
    .run(nowIso()).changes;
  if (orphaned) log.warn(`Marked ${orphaned} interrupted check(s) from before the restart`);
  if (isEnabled()) {
    log.info("Resuming monitoring after start-up");
    scheduleNext(3000);
  } else {
    log.info("Monitoring is stopped (enable it from the dashboard)");
  }
  setInterval(() => {
    if (!isEnabled() || rt.running) return;
    const overdue = !rt.nextCheckAt || Date.now() - Date.parse(rt.nextCheckAt) > config.checkIntervalSeconds * 2000;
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

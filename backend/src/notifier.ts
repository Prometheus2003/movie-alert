import { getDb, getSetting, nowIso } from "./db.js";
import { renderEvent, type RenderedMessage } from "./format.js";
import { log } from "./logger.js";
import { sendTelegramWithRetry, telegramConfigured } from "./telegram.js";
import { config } from "./config.js";
import type { ChangeEvent, MovieInfo, PageVerification, ShowInfo } from "./types.js";

type Sender = typeof sendTelegramWithRetry;
let sender: Sender = sendTelegramWithRetry;
/** Tests swap in a fake Telegram sender. */
export function setSender(fn: Sender) {
  sender = fn;
}

export type TimeWindow = "morning" | "afternoon" | "evening" | "night";
export interface Preferences {
  /** Venue (branch) ids. Empty = every branch. */
  branches: string[];
  /** Empty = any time. */
  timeWindows: TimeWindow[];
}

export const TIME_WINDOWS: Record<TimeWindow, { label: string; from: number; to: number }> = {
  morning: { label: "Morning (before 12 PM)", from: 0, to: 12 * 60 },
  afternoon: { label: "Afternoon (12–5 PM)", from: 12 * 60, to: 17 * 60 },
  evening: { label: "Evening (5–9 PM)", from: 17 * 60, to: 21 * 60 },
  night: { label: "Night (9 PM+)", from: 21 * 60, to: 24 * 60 },
};

export const getPreferences = (): Preferences => getSetting<Preferences>("preferences", { branches: [], timeWindows: [] });
export const telegramEnabled = (): boolean => getSetting<boolean>("telegramEnabled", config.telegramEnabledDefault);

export function matchesPreferences(s: ShowInfo, p: Preferences): boolean {
  if (p.branches.length && !p.branches.includes(s.venueId)) return false;
  if (p.timeWindows.length) {
    const [h, m] = s.time.split(":").map(Number);
    const mins = h * 60 + m;
    if (!p.timeWindows.some((w) => TIME_WINDOWS[w] && mins >= TIME_WINDOWS[w].from && mins < TIME_WINDOWS[w].to)) return false;
  }
  return true;
}

const FILTERABLE = new Set(["NEW_SHOWTIMES", "NEW_DATES", "NEW_BRANCHES", "SHOWS_AVAILABLE_AGAIN"]);

/**
 * Record an event as a notification (deduplicated by key) and send it immediately.
 * Returns the notification status, or null if this exact notification was already handled.
 */
export interface NotifyContext {
  watchId?: number | null;
  movieRowId?: number | null;
}

export async function notifyEvent(
  ev: ChangeEvent,
  movie: MovieInfo | null,
  page: PageVerification | null,
  ctx: NotifyContext = {},
): Promise<string | null> {
  const prefs = getPreferences();
  let event = ev;
  let filteredOut = false;
  if (ev.shows?.length) {
    if (FILTERABLE.has(ev.type)) {
      const kept = ev.shows.filter((s) => matchesPreferences(s, prefs));
      filteredOut = kept.length === 0;
      event = { ...ev, shows: kept.length ? kept : ev.shows };
    } else if (ev.type === "BOOKING_OPEN") {
      // Never suppress the main alert; just put preferred shows first.
      const pref = ev.shows.filter((s) => matchesPreferences(s, prefs));
      event = { ...ev, shows: [...pref, ...ev.shows.filter((s) => !pref.includes(s))] };
    }
  }
  const msg = renderEvent(event, movie, page);
  return queue(ev.type, ev.dedupeKey, msg, filteredOut ? "filtered" : undefined, ctx);
}

/** System messages (errors, recovery, structure changes). */
export async function notifySystem(type: string, dedupeKey: string, text: string): Promise<string | null> {
  return queue(type, dedupeKey, { text });
}

async function queue(
  type: string,
  dedupeKey: string,
  msg: RenderedMessage,
  forcedStatus?: string,
  ctx: NotifyContext = {},
): Promise<string | null> {
  const db = getDb();
  let status = forcedStatus ?? "pending";
  let lastError: string | null = forcedStatus === "filtered" ? "No shows match your preferred branches/times" : null;
  if (!forcedStatus && !telegramEnabled()) {
    status = "suppressed";
    lastError = "Telegram notifications disabled in dashboard";
  }
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO notifications (created_at, dedupe_key, type, text, button_url, button_text, status, last_error, movie_id, watch_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      nowIso(),
      dedupeKey,
      type,
      msg.text,
      msg.button?.url ?? null,
      msg.button?.text ?? null,
      status,
      lastError,
      ctx.movieRowId ?? null,
      ctx.watchId ?? null,
    );
  if (res.changes === 0) {
    log.debug("Duplicate notification skipped", { dedupeKey });
    return null;
  }
  log.info(`Notification queued: ${type}`, { dedupeKey, status });
  if (status === "pending") await deliver(Number(res.lastInsertRowid));
  return status;
}

interface NotificationRow {
  id: number;
  type: string;
  text: string;
  button_url: string | null;
  button_text: string | null;
  attempts: number;
}

async function deliver(id: number) {
  const db = getDb();
  const row = db.prepare("SELECT id, type, text, button_url, button_text, attempts FROM notifications WHERE id = ?").get(id) as
    | NotificationRow
    | undefined;
  if (!row) return;
  if (!telegramConfigured()) {
    db.prepare("UPDATE notifications SET status = 'failed', attempts = attempts + 1, last_error = ? WHERE id = ?").run(
      "Telegram not configured (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID)",
      id,
    );
    return;
  }
  const button = row.button_url ? { text: row.button_text ?? "Open", url: row.button_url } : undefined;
  let r = await sender(row.text, button);
  if (!r.ok && /parse entities|can't parse/i.test(r.error ?? "")) {
    // Malformed HTML (e.g. truncated) — fall back to plain text rather than lose the alert.
    r = await sender(row.text.replace(/<[^>]+>/g, ""), button);
  }
  if (r.ok) {
    db.prepare("UPDATE notifications SET status = 'sent', attempts = attempts + 1, sent_at = ?, last_error = NULL WHERE id = ?").run(
      nowIso(),
      id,
    );
    log.info(`Telegram sent: ${row.type}`, { id });
  } else {
    db.prepare("UPDATE notifications SET status = 'failed', attempts = attempts + 1, last_error = ? WHERE id = ?").run(r.error ?? "unknown", id);
    log.error(`Telegram send failed: ${row.type}`, { id, error: r.error });
  }
}

/** Retry notifications that failed earlier (e.g. Telegram outage), up to 6 attempts within 6 hours. */
export async function retryFailed() {
  if (!telegramEnabled() || !telegramConfigured()) return;
  const since = new Date(Date.now() - 6 * 3600_000).toISOString();
  const rows = getDb()
    .prepare("SELECT id FROM notifications WHERE status = 'failed' AND attempts < 6 AND created_at > ? ORDER BY id LIMIT 10")
    .all(since) as { id: number }[];
  for (const r of rows) await deliver(r.id);
}

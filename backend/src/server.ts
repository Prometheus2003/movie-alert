import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { config } from "./config.js";
import { getDb, nowIso, setSetting } from "./db.js";
import { summarize } from "./diff.js";
import { log } from "./logger.js";
import {
  checkIntervalSeconds,
  currentStatus,
  isEnabled,
  manualCheckAllowed,
  markManualCheck,
  notifyNewMovies,
  reschedule,
  runCheck,
  runtimeInfo,
  showsFor,
  startMonitoring,
  stopMonitoring,
} from "./monitor.js";
import { getPreferences, telegramEnabled, TIME_WINDOWS, type Preferences, type TimeWindow } from "./notifier.js";
import { getVenues } from "./sources/starApi.js";
import {
  activeWatchItems,
  addWatch,
  getDefaultPrefs,
  getJob,
  getMovieRow,
  getPrefs,
  getWatch,
  jobSnapshot,
  listMovies,
  removeWatch,
  rowToMovie,
  sanitizePrefs,
  setPaused,
  setPrefs,
  WatchlistError,
  type MovieRow,
  type WatchRow,
} from "./store.js";
import { sendTelegram, telegramConfigured } from "./telegram.js";
import type { Venue } from "./types.js";

let venuesMemo: Venue[] = [];
async function venues(): Promise<Venue[]> {
  try {
    venuesMemo = (await getVenues()).venues;
  } catch {
    /* keep last known */
  }
  return venuesMemo;
}

const limitParam = (req: Request, def: number, max: number) =>
  Math.min(max, Math.max(1, Number.parseInt(String(req.query.limit ?? def), 10) || def));
const idParam = (req: Request) => {
  const n = Number.parseInt(String(req.params.id), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!config.adminToken) return next(); // local dev only; README says to set ADMIN_TOKEN in production
  const header = req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(token);
  const b = Buffer.from(config.adminToken);
  if (a.length === b.length && timingSafeEqual(a, b)) return next();
  res.status(401).json({ error: "Invalid or missing admin token" });
}

/** A movie as the dashboard sees it (+ whether it's on the watchlist). */
function moviePayload(m: MovieRow, watchedByMovie: Map<number, number>) {
  const info = rowToMovie(m);
  return {
    rowId: m.id,
    ...info,
    listed: Boolean(m.listed),
    firstSeenAt: m.first_seen_at,
    watchId: watchedByMovie.get(m.id) ?? null,
  };
}

function watchPayload(w: WatchRow) {
  const job = getJob(w.id);
  const snap = jobSnapshot(job);
  const row = w.movie_id ? getMovieRow(w.movie_id) : undefined;
  return {
    id: w.id,
    requestedTitle: w.requested_title,
    addedAt: w.added_at,
    paused: Boolean(w.paused),
    movie: row ? { rowId: row.id, ...rowToMovie(row), listed: Boolean(row.listed) } : null,
    job: {
      status: w.paused ? "paused" : job.status,
      lastCheckedAt: job.last_checked_at,
      lastSuccessAt: job.last_success_at,
      consecutiveFailures: job.consecutive_failures,
      lastError: job.last_error,
      bookableCount: job.bookable_count,
      showCount: job.show_count,
      summary: job.summary,
    },
    prefs: getPrefs(w.id),
    nextBookable: snap?.shows.find((s) => s.bookable) ?? null,
  };
}

const watchMap = () => new Map(activeWatchItems().filter((w) => w.movie_id).map((w) => [w.movie_id as number, w.id]));

export function createServer() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "32kb" }));
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes("*") || config.corsOrigins.includes(origin)),
      methods: ["GET", "POST", "PATCH", "DELETE"],
      allowedHeaders: ["Content-Type", "Authorization"],
    }),
  );

  app.get("/", (_req, res) => res.json({ service: "movie-alert-backend", docs: "/health, /api/state" }));

  app.get("/health", (_req, res) => {
    try {
      const last = getDb().prepare("SELECT finished_at FROM checks WHERE ok = 1 ORDER BY id DESC LIMIT 1").get() as { finished_at: string } | undefined;
      const info = runtimeInfo();
      res.json({
        ok: true,
        time: nowIso(),
        monitoring: isEnabled(),
        status: currentStatus(),
        watchlistSize: activeWatchItems().length,
        lastSuccessfulCheckAt: last?.finished_at ?? null,
        consecutiveFailures: info.consecutiveFailures,
        nextCheckAt: info.nextCheckAt,
        telegramConfigured: telegramConfigured(),
      });
    } catch (err) {
      res.status(503).json({ ok: false, error: (err as Error).message });
    }
  });

  // ---------- overview ----------
  app.get("/api/state", async (_req, res) => {
    const db = getDb();
    const lastCheck = db.prepare("SELECT * FROM checks WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1").get();
    const lastOk = db.prepare("SELECT * FROM checks WHERE ok = 1 ORDER BY id DESC LIMIT 1").get();
    const items = activeWatchItems().map(watchPayload);
    const counts = (db.prepare("SELECT SUM(is_now_showing) AS now, COUNT(*) AS total FROM movies WHERE listed = 1").get() as { now: number | null; total: number });
    res.json({
      now: nowIso(),
      status: currentStatus(),
      monitoringEnabled: isEnabled(),
      runtime: runtimeInfo(),
      telegram: { enabled: telegramEnabled(), configured: telegramConfigured() },
      authRequired: Boolean(config.adminToken),
      site: { url: config.siteUrl },
      stats: {
        watched: items.length,
        withTickets: items.filter((i) => i.job.status === "tickets_available").length,
        upcoming: items.filter((i) => ["monitoring", "showtimes_announced", "not_listed", "pending"].includes(i.job.status)).length,
        errors: items.filter((i) => i.job.status === "error").length,
        listedMovies: counts.total ?? 0,
        nowShowing: counts.now ?? 0,
      },
      watchlist: items,
      lastCheck: lastCheck ?? null,
      lastSuccessfulCheck: lastOk ?? null,
      settings: {
        checkIntervalSeconds: checkIntervalSeconds(),
        notifyNewMovies: notifyNewMovies(),
        defaultPrefs: getDefaultPrefs(),
        maxWatchlist: config.maxWatchlist,
      },
      preferences: getPreferences(),
      timeWindows: Object.entries(TIME_WINDOWS).map(([id, w]) => ({ id, label: w.label })),
      branches: await venues(),
    });
  });

  // ---------- discover ----------
  app.get("/api/movies", (req, res) => {
    const filter = ["now", "upcoming", "all"].includes(String(req.query.filter)) ? String(req.query.filter) : "all";
    const q = String(req.query.q ?? "").slice(0, 80);
    const wm = watchMap();
    res.json(listMovies({ filter, q: q || undefined, limit: limitParam(req, 200, 500) }).map((m) => moviePayload(m, wm)));
  });

  /** Autocomplete: listed films first, then films seen earlier. */
  app.get("/api/movies/search", (req, res) => {
    const q = String(req.query.q ?? "").trim().slice(0, 80);
    if (q.length < 1) return res.json([]);
    const wm = watchMap();
    res.json(
      listMovies({ filter: "everything", q, limit: 8 }).map((m) => ({
        rowId: m.id,
        title: m.title,
        slug: m.slug,
        listed: Boolean(m.listed),
        isNowShowing: Boolean(m.is_now_showing),
        posterUrl: m.poster_url,
        localReleaseDate: m.local_release_date,
        watchId: wm.get(m.id) ?? null,
      })),
    );
  });

  app.get("/api/movies/:id", async (req, res) => {
    const m = getMovieRow(idParam(req));
    if (!m) return res.status(404).json({ error: "Movie not found" });
    const wm = watchMap();
    const watchId = wm.get(m.id);
    let shows = null;
    let showsError: string | null = null;
    let source = "watchlist";
    if (watchId) {
      shows = jobSnapshot(getJob(watchId))?.shows ?? [];
    } else if (m.listed) {
      source = "live";
      try {
        shows = await showsFor(rowToMovie(m)); // cached 2 min; one public request
      } catch (err) {
        showsError = `Couldn't load showtimes right now: ${(err as Error).message}`;
      }
    }
    res.json({ movie: moviePayload(m, wm), shows, showsSource: source, showsError, summary: shows ? summarize({ checkedAt: nowIso(), source: "api", movie: rowToMovie(m), shows, page: null }) : null });
  });

  // ---------- watchlist ----------
  app.get("/api/watchlist", (_req, res) => res.json(activeWatchItems().map(watchPayload)));

  app.get("/api/watchlist/:id", (req, res) => {
    const w = getWatch(idParam(req));
    if (!w || w.removed_at) return res.status(404).json({ error: "Not on the watchlist" });
    const db = getDb();
    res.json({
      ...watchPayload(w),
      shows: jobSnapshot(getJob(w.id))?.shows ?? [],
      checks: db.prepare("SELECT * FROM movie_checks WHERE watch_id = ? ORDER BY id DESC LIMIT 40").all(w.id),
      events: db.prepare("SELECT id, created_at, type, message FROM events WHERE watch_id = ? ORDER BY id DESC LIMIT 60").all(w.id),
      notifications: db
        .prepare("SELECT id, created_at, type, text, status, last_error, sent_at FROM notifications WHERE watch_id = ? ORDER BY id DESC LIMIT 40")
        .all(w.id),
      showtimeHistory: w.movie_id
        ? db.prepare("SELECT * FROM showtime_history WHERE movie_id = ? ORDER BY id DESC LIMIT 60").all(w.movie_id)
        : [],
    });
  });

  app.post("/api/watchlist", requireAdmin, (req, res) => {
    const body = req.body as { movieId?: unknown; title?: unknown; prefs?: unknown };
    try {
      const { item, created } = addWatch({
        movieRowId: typeof body.movieId === "number" ? body.movieId : undefined,
        title: typeof body.title === "string" ? body.title : undefined,
      });
      if (created && body.prefs) setPrefs(item.id, sanitizePrefs(body.prefs, getDefaultPrefs()));
      log.info(created ? `Added to watchlist: ${item.requested_title}` : `Already on watchlist: ${item.requested_title}`);
      if (created && isEnabled()) void runCheck("watch-added").catch(() => undefined); // first look right away
      res.status(created ? 201 : 200).json({ created, item: watchPayload(item) });
    } catch (err) {
      const status = err instanceof WatchlistError ? err.status : 500;
      res.status(status).json({ error: (err as Error).message });
    }
  });

  app.patch("/api/watchlist/:id", requireAdmin, (req, res) => {
    const w = getWatch(idParam(req));
    if (!w || w.removed_at) return res.status(404).json({ error: "Not on the watchlist" });
    const body = req.body as { prefs?: unknown; paused?: unknown };
    if (body.prefs) setPrefs(w.id, sanitizePrefs(body.prefs, getPrefs(w.id)));
    if (typeof body.paused === "boolean") setPaused(w.id, body.paused);
    res.json(watchPayload(getWatch(w.id)!));
  });

  app.delete("/api/watchlist/:id", requireAdmin, (req, res) => {
    const w = getWatch(idParam(req));
    if (!w || w.removed_at) return res.status(404).json({ error: "Not on the watchlist" });
    removeWatch(w.id);
    log.info(`Removed from watchlist (monitoring stopped): ${w.requested_title}`);
    res.json({ ok: true });
  });

  // ---------- history ----------
  app.get("/api/checks", (req, res) => {
    res.json(getDb().prepare("SELECT * FROM checks ORDER BY id DESC LIMIT ?").all(limitParam(req, 50, 500)));
  });
  app.get("/api/events", (req, res) => {
    const movieId = Number(req.query.movieId) || null;
    const sql = `SELECT e.id, e.created_at, e.check_id, e.type, e.message, e.movie_id, e.watch_id, m.title AS movie_title
                 FROM events e LEFT JOIN movies m ON m.id = e.movie_id ${movieId ? "WHERE e.movie_id = ?" : ""} ORDER BY e.id DESC LIMIT ?`;
    res.json(movieId ? getDb().prepare(sql).all(movieId, limitParam(req, 50, 500)) : getDb().prepare(sql).all(limitParam(req, 50, 500)));
  });
  app.get("/api/notifications", (req, res) => {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (Number(req.query.movieId)) {
      where.push("n.movie_id = ?");
      args.push(Number(req.query.movieId));
    }
    if (req.query.type) {
      where.push("n.type = ?");
      args.push(String(req.query.type).slice(0, 40));
    }
    const rows = getDb()
      .prepare(
        `SELECT n.id, n.created_at, n.type, n.text, n.button_url, n.status, n.attempts, n.last_error, n.sent_at, n.movie_id, n.watch_id, m.title AS movie_title
         FROM notifications n LEFT JOIN movies m ON m.id = n.movie_id ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY n.id DESC LIMIT ?`,
      )
      .all(...args, limitParam(req, 50, 500));
    res.json(rows);
  });
  app.get("/api/notifications/types", (_req, res) => {
    res.json((getDb().prepare("SELECT DISTINCT type FROM notifications ORDER BY type").all() as { type: string }[]).map((r) => r.type));
  });
  app.get("/api/logs", requireAdmin, (req, res) => {
    const level = String(req.query.level ?? "");
    const rows = ["info", "warn", "error"].includes(level)
      ? getDb().prepare("SELECT * FROM logs WHERE level = ? ORDER BY id DESC LIMIT ?").all(level, limitParam(req, 200, 2000))
      : getDb().prepare("SELECT * FROM logs ORDER BY id DESC LIMIT ?").all(limitParam(req, 200, 2000));
    res.json(rows);
  });

  // ---------- controls & settings ----------
  app.post("/api/auth/check", requireAdmin, (_req, res) => res.json({ ok: true }));
  app.post("/api/monitor/start", requireAdmin, (_req, res) => {
    startMonitoring(true);
    res.json({ ok: true, monitoringEnabled: true });
  });
  app.post("/api/monitor/stop", requireAdmin, (_req, res) => {
    stopMonitoring();
    res.json({ ok: true, monitoringEnabled: false });
  });
  app.post("/api/monitor/check", requireAdmin, async (_req, res) => {
    const gate = manualCheckAllowed();
    if (!gate.ok) return res.status(429).json({ error: `Please wait ${gate.waitSeconds}s between manual checks (rate limit)` });
    markManualCheck();
    const r = await runCheck("manual").catch((e: Error) => ({ ok: false, error: e.message, summary: "failed", checkId: 0, events: [] }));
    res.json({ ok: r.ok, summary: r.summary, error: r.error ?? null, changes: r.events.map((e) => e.message) });
  });

  app.post("/api/settings", requireAdmin, async (req, res) => {
    const body = req.body as {
      telegramEnabled?: unknown;
      preferences?: Partial<Preferences>;
      checkIntervalSeconds?: unknown;
      notifyNewMovies?: unknown;
      defaultPrefs?: unknown;
    };
    if (typeof body.telegramEnabled === "boolean") {
      setSetting("telegramEnabled", body.telegramEnabled);
      log.info(`Telegram notifications ${body.telegramEnabled ? "enabled" : "disabled"}`);
    }
    if (typeof body.checkIntervalSeconds === "number" && Number.isFinite(body.checkIntervalSeconds)) {
      const v = Math.min(3600, Math.max(60, Math.round(body.checkIntervalSeconds)));
      setSetting("checkIntervalSeconds", v);
      reschedule();
      log.info(`Check interval set to ${v}s`);
    }
    if (typeof body.notifyNewMovies === "boolean") setSetting("notifyNewMovies", body.notifyNewMovies);
    if (body.defaultPrefs) setSetting("defaultPrefs", sanitizePrefs(body.defaultPrefs, getDefaultPrefs()));
    if (body.preferences) {
      const known = new Set((await venues()).map((v) => v.id));
      const branches = Array.isArray(body.preferences.branches)
        ? body.preferences.branches.filter((b): b is string => typeof b === "string" && (known.size === 0 || known.has(b)))
        : getPreferences().branches;
      const timeWindows = Array.isArray(body.preferences.timeWindows)
        ? body.preferences.timeWindows.filter((w): w is TimeWindow => typeof w === "string" && w in TIME_WINDOWS)
        : getPreferences().timeWindows;
      setSetting("preferences", { branches, timeWindows });
      log.info("Branch/time preferences updated", { branches: branches.length, timeWindows });
    }
    res.json({
      ok: true,
      telegramEnabled: telegramEnabled(),
      checkIntervalSeconds: checkIntervalSeconds(),
      notifyNewMovies: notifyNewMovies(),
      defaultPrefs: getDefaultPrefs(),
      preferences: getPreferences(),
    });
  });

  app.post("/api/telegram/test", requireAdmin, async (_req, res) => {
    const n = activeWatchItems().length;
    const r = await sendTelegram(`✅ <b>MovieAlert test</b>\nTelegram is connected. Watching ${n} film(s) on Star Cineplex.`);
    log.info("Telegram test message", { ok: r.ok, error: r.error });
    res.status(r.ok ? 200 : 502).json(r);
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    log.error("Unhandled API error", { error: err.message });
    res.status(500).json({ error: "Internal error" });
  });
  return app;
}

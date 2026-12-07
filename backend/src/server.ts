import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { config } from "./config.js";
import { getDb, nowIso, setSetting } from "./db.js";
import { log } from "./logger.js";
import {
  currentStatus,
  isEnabled,
  lastSnapshot,
  manualCheckAllowed,
  markManualCheck,
  runCheck,
  runtimeInfo,
  startMonitoring,
  stopMonitoring,
} from "./monitor.js";
import { getPreferences, telegramEnabled, TIME_WINDOWS, type Preferences, type TimeWindow } from "./notifier.js";
import { getVenues } from "./sources/starApi.js";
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

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!config.adminToken) return next(); // local dev only — README tells you to set ADMIN_TOKEN in production
  const header = req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(token);
  const b = Buffer.from(config.adminToken);
  if (a.length === b.length && timingSafeEqual(a, b)) return next();
  res.status(401).json({ error: "Invalid or missing admin token" });
}

export function createServer() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "32kb" }));
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes("*") || config.corsOrigins.includes(origin)),
      methods: ["GET", "POST"],
      allowedHeaders: ["Content-Type", "Authorization"],
    }),
  );

  app.get("/", (_req, res) => res.json({ service: "movie-alert-backend", docs: "/health, /api/state" }));

  app.get("/health", (_req, res) => {
    try {
      const last = getDb().prepare("SELECT finished_at FROM checks WHERE ok = 1 ORDER BY id DESC LIMIT 1").get() as
        | { finished_at: string }
        | undefined;
      const info = runtimeInfo();
      res.json({
        ok: true,
        time: nowIso(),
        monitoring: isEnabled(),
        status: currentStatus(),
        lastSuccessfulCheckAt: last?.finished_at ?? null,
        consecutiveFailures: info.consecutiveFailures,
        nextCheckAt: info.nextCheckAt,
        telegramConfigured: telegramConfigured(),
      });
    } catch (err) {
      res.status(503).json({ ok: false, error: (err as Error).message });
    }
  });

  app.get("/api/state", async (_req, res) => {
    const db = getDb();
    const snap = lastSnapshot();
    const lastCheck = db.prepare("SELECT * FROM checks WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1").get();
    const lastOk = db.prepare("SELECT * FROM checks WHERE ok = 1 ORDER BY id DESC LIMIT 1").get();
    res.json({
      now: nowIso(),
      status: currentStatus(),
      monitoringEnabled: isEnabled(),
      runtime: runtimeInfo(),
      telegram: { enabled: telegramEnabled(), configured: telegramConfigured() },
      authRequired: Boolean(config.adminToken),
      site: { url: config.siteUrl, movieUrl: snap?.movie?.pageUrl ?? `${config.siteUrl}/movies/${config.movieSlug}` },
      movieTitle: config.movieTitle,
      snapshot: snap,
      lastCheck: lastCheck ?? null,
      lastSuccessfulCheck: lastOk ?? null,
      preferences: getPreferences(),
      timeWindows: Object.entries(TIME_WINDOWS).map(([id, w]) => ({ id, label: w.label })),
      branches: await venues(),
    });
  });

  app.get("/api/checks", (req, res) => {
    res.json(getDb().prepare("SELECT * FROM checks ORDER BY id DESC LIMIT ?").all(limitParam(req, 50, 500)));
  });
  app.get("/api/events", (req, res) => {
    const rows = getDb().prepare("SELECT id, created_at, check_id, type, message FROM events ORDER BY id DESC LIMIT ?").all(limitParam(req, 50, 500));
    res.json(rows);
  });
  app.get("/api/notifications", (req, res) => {
    res.json(
      getDb()
        .prepare("SELECT id, created_at, type, text, button_url, status, attempts, last_error, sent_at FROM notifications ORDER BY id DESC LIMIT ?")
        .all(limitParam(req, 50, 500)),
    );
  });
  app.get("/api/logs", requireAdmin, (req, res) => {
    const level = String(req.query.level ?? "");
    const rows = ["info", "warn", "error"].includes(level)
      ? getDb().prepare("SELECT * FROM logs WHERE level = ? ORDER BY id DESC LIMIT ?").all(level, limitParam(req, 200, 2000))
      : getDb().prepare("SELECT * FROM logs ORDER BY id DESC LIMIT ?").all(limitParam(req, 200, 2000));
    res.json(rows);
  });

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
    const body = req.body as { telegramEnabled?: unknown; preferences?: Partial<Preferences> };
    if (typeof body.telegramEnabled === "boolean") {
      setSetting("telegramEnabled", body.telegramEnabled);
      log.info(`Telegram notifications ${body.telegramEnabled ? "enabled" : "disabled"}`);
    }
    if (body.preferences) {
      const known = new Set((await venues()).map((v) => v.id));
      const branches = Array.isArray(body.preferences.branches)
        ? body.preferences.branches.filter((b): b is string => typeof b === "string" && (known.size === 0 || known.has(b)))
        : getPreferences().branches;
      const timeWindows = Array.isArray(body.preferences.timeWindows)
        ? body.preferences.timeWindows.filter((w): w is TimeWindow => typeof w === "string" && w in TIME_WINDOWS)
        : getPreferences().timeWindows;
      setSetting("preferences", { branches, timeWindows });
      log.info("Preferences updated", { branches: branches.length, timeWindows });
    }
    res.json({ ok: true, telegramEnabled: telegramEnabled(), preferences: getPreferences() });
  });

  app.post("/api/telegram/test", requireAdmin, async (_req, res) => {
    const r = await sendTelegram(
      `✅ <b>MovieAlert test</b>\nTelegram is connected. You'll get alerts here for ${config.movieTitle} on Star Cineplex.`,
    );
    log.info("Telegram test message", { ok: r.ok, error: r.error });
    res.status(r.ok ? 200 : 502).json(r);
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    log.error("Unhandled API error", { error: err.message });
    res.status(500).json({ error: "Internal error" });
  });
  return app;
}

import "dotenv/config";

function str(name: string, fallback = ""): string {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v.trim();
}
function int(name: string, fallback: number, min?: number): number {
  const raw = process.env[name];
  const n = raw ? Number.parseInt(raw, 10) : fallback;
  const value = Number.isFinite(n) ? n : fallback;
  return min !== undefined ? Math.max(min, value) : value;
}
function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return ["1", "true", "yes", "on"].includes(raw.toLowerCase());
}

export const config = {
  port: int("PORT", 4000),
  /** Required for start/stop/check/settings endpoints. Leave empty only for local dev. */
  adminToken: str("ADMIN_TOKEN"),
  /** Comma-separated list of origins allowed to call the API (your dashboard URL). */
  corsOrigins: str("CORS_ORIGINS", "http://localhost:3000")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  databasePath: str("DATABASE_PATH", "./data/movie-alert.db"),

  // Data source
  siteUrl: str("STAR_SITE_URL", "https://starcineplex.com").replace(/\/+$/, ""),
  apiBase: str("STAR_API_BASE", "https://api.kichole.com").replace(/\/+$/, ""),
  /** Star Cineplex organisation id on the ticketing platform (used by the site's own listing request). */
  starOrgId: str("STAR_ORG_ID", "0ab00001-0000-0000-0000-000000000001"),
  /** Watchlist size cap, to keep polling polite. */
  maxWatchlist: int("MAX_WATCHLIST", 25, 1),
  /** Pause between per-movie showtime requests within one check round. */
  perMovieDelayMs: int("PER_MOVIE_DELAY_MS", 750, 0),

  // Legacy single-movie settings: now only used to seed the watchlist on first start / migration.
  movieSlug: str("MOVIE_SLUG", "avengers-doomsday"),
  movieTitle: str("MOVIE_TITLE", "Avengers: Doomsday"),
  /** On a brand-new database, put MOVIE_TITLE on the watchlist (keeps the original behaviour). */
  seedLegacyMovie: bool("SEED_LEGACY_MOVIE", true),
  /** Regex (case-insensitive) used to find the film in the catalogue if the slug changes. */
  movieMatch: str("MOVIE_MATCH_REGEX", "avengers\\W*doomsday"),
  timezoneOffset: str("SITE_UTC_OFFSET", "+06:00"),

  // Scheduling
  checkIntervalSeconds: int("CHECK_INTERVAL_SECONDS", 120, 60),
  jitterSeconds: int("CHECK_JITTER_SECONDS", 10, 0),
  autostart: bool("MONITOR_AUTOSTART", true),
  minManualCheckGapSeconds: int("MIN_MANUAL_CHECK_GAP_SECONDS", 20, 5),
  requestTimeoutMs: int("REQUEST_TIMEOUT_MS", 20000, 2000),
  requestRetries: int("REQUEST_RETRIES", 3, 1),
  errorAlertAfterFailures: int("ERROR_ALERT_AFTER_FAILURES", 3, 1),

  // Playwright page verification
  playwrightEnabled: bool("PLAYWRIGHT_ENABLED", true),
  pageCheckIntervalMinutes: int("PAGE_CHECK_INTERVAL_MINUTES", 15, 2),

  // Telegram
  telegramBotToken: str("TELEGRAM_BOT_TOKEN"),
  telegramChatId: str("TELEGRAM_CHAT_ID"),
  telegramEnabledDefault: bool("TELEGRAM_ENABLED", true),

  userAgent: str(
    "HTTP_USER_AGENT",
    "MovieAlert/1.0 (personal ticket-availability monitor; polite 2-min polling)",
  ),
};

export type Config = typeof config;

export const movieRegex = new RegExp(config.movieMatch, "i");

import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

export type Db = DatabaseSync;
export const nowIso = () => new Date().toISOString();

let db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (db) return db;
  const file = config.databasePath;
  if (file !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  migrate(db);
  return db;
}

/** Close the connection (graceful shutdown, or simulating a restart in tests). */
export function closeDb() {
  if (db) {
    db.close();
    db = null;
  }
}

/** For tests: use a fresh in-memory database. */
export function useMemoryDb(): DatabaseSync {
  db = new DatabaseSync(":memory:");
  migrate(db);
  return db;
}

function migrate(d: DatabaseSync) {
  migrateV1(d);
  d.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  const applied = new Set(
    (d.prepare("SELECT version FROM schema_migrations").all() as { version: number }[]).map((r) => r.version),
  );
  for (const [version, fn] of MIGRATIONS) {
    if (applied.has(version)) continue;
    d.exec("BEGIN");
    try {
      fn(d);
      d.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(version, nowIso());
      d.exec("COMMIT");
    } catch (err) {
      d.exec("ROLLBACK");
      throw err;
    }
  }
}

/** Normalised title used to match a watchlist entry to a catalogue film ("Avengers: Doomsday" → "avengersdoomsday"). */
export const matchKey = (title: string) => title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9ঀ-৿]+/g, "");

const MIGRATIONS: [number, (d: DatabaseSync) => void][] = [
  [
    2,
    (d) => {
      // ---- Multi-movie schema (additive: nothing from v1 is dropped) ----
      d.exec(`
        CREATE TABLE IF NOT EXISTS movies (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          star_id TEXT NOT NULL UNIQUE,
          slug TEXT NOT NULL,
          title TEXT NOT NULL,
          title_bn TEXT,
          synopsis TEXT,
          poster_url TEXT,
          banner_url TEXT,
          trailer_url TEXT,
          genres TEXT,
          language TEXT,
          certificate TEXT,
          duration_minutes INTEGER,
          formats TEXT,
          release_date TEXT,
          local_release_date TEXT,
          classification TEXT,
          bd_release_mode TEXT,
          is_now_showing INTEGER NOT NULL DEFAULT 0,
          is_upcoming INTEGER NOT NULL DEFAULT 0,
          listed INTEGER NOT NULL DEFAULT 0,
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT,
          delisted_at TEXT,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_movies_listed ON movies(listed, is_now_showing);
        CREATE INDEX IF NOT EXISTS idx_movies_slug ON movies(slug);

        -- UserWatchlist (single-owner app, so no user column)
        CREATE TABLE IF NOT EXISTS watchlist (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          movie_id INTEGER REFERENCES movies(id) ON DELETE SET NULL,
          requested_title TEXT NOT NULL,
          match_key TEXT NOT NULL,
          slug_hint TEXT,
          paused INTEGER NOT NULL DEFAULT 0,
          added_at TEXT NOT NULL,
          removed_at TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS ux_watch_active_movie ON watchlist(movie_id) WHERE movie_id IS NOT NULL AND removed_at IS NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS ux_watch_active_key ON watchlist(match_key) WHERE removed_at IS NULL;

        CREATE TABLE IF NOT EXISTS notification_preferences (
          watch_id INTEGER PRIMARY KEY REFERENCES watchlist(id) ON DELETE CASCADE,
          enabled INTEGER NOT NULL DEFAULT 1,
          on_listed INTEGER NOT NULL DEFAULT 1,
          on_release_date INTEGER NOT NULL DEFAULT 1,
          on_booking_open INTEGER NOT NULL DEFAULT 1,
          on_tickets_available INTEGER NOT NULL DEFAULT 1,
          on_new_showtimes INTEGER NOT NULL DEFAULT 1,
          on_new_branches INTEGER NOT NULL DEFAULT 1,
          on_availability_change INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );

        -- One monitoring job per watchlist entry (no duplicate jobs by construction)
        CREATE TABLE IF NOT EXISTS monitoring_jobs (
          watch_id INTEGER PRIMARY KEY REFERENCES watchlist(id) ON DELETE CASCADE,
          status TEXT NOT NULL DEFAULT 'pending',
          last_checked_at TEXT,
          last_success_at TEXT,
          consecutive_failures INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          bookable_count INTEGER NOT NULL DEFAULT 0,
          show_count INTEGER NOT NULL DEFAULT 0,
          summary TEXT,
          last_snapshot TEXT,
          updated_at TEXT NOT NULL
        );

        -- Latest known state of every show of a monitored film
        CREATE TABLE IF NOT EXISTS booking_availability (
          show_id TEXT PRIMARY KEY,
          movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
          venue_id TEXT NOT NULL,
          venue_name TEXT NOT NULL,
          hall_name TEXT,
          date TEXT NOT NULL,
          time TEXT NOT NULL,
          starts_at TEXT NOT NULL,
          format TEXT,
          status TEXT NOT NULL,
          total_seats INTEGER,
          available_seats INTEGER,
          bookable INTEGER NOT NULL,
          booking_url TEXT NOT NULL,
          min_price_bdt INTEGER,
          active INTEGER NOT NULL DEFAULT 1,
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_avail_movie ON booking_availability(movie_id, active, starts_at);

        -- Append-only log of showtime changes
        CREATE TABLE IF NOT EXISTS showtime_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          show_id TEXT NOT NULL,
          movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
          change TEXT NOT NULL,
          status TEXT,
          available_seats INTEGER,
          bookable INTEGER,
          recorded_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_showhist_movie ON showtime_history(movie_id, recorded_at);

        -- Per-movie result of each check round (monitoring history)
        CREATE TABLE IF NOT EXISTS movie_checks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          check_id INTEGER REFERENCES checks(id) ON DELETE CASCADE,
          watch_id INTEGER NOT NULL REFERENCES watchlist(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          ok INTEGER NOT NULL,
          status TEXT,
          summary TEXT,
          error TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_movie_checks_watch ON movie_checks(watch_id, id);
      `);
      // NotificationHistory = existing notifications table, now linked to a film; events likewise.
      for (const t of ["notifications", "events"]) {
        const cols = (d.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
        if (!cols.includes("movie_id")) d.exec(`ALTER TABLE ${t} ADD COLUMN movie_id INTEGER REFERENCES movies(id) ON DELETE SET NULL`);
        if (!cols.includes("watch_id")) d.exec(`ALTER TABLE ${t} ADD COLUMN watch_id INTEGER REFERENCES watchlist(id) ON DELETE SET NULL`);
      }
      d.exec(`
        CREATE INDEX IF NOT EXISTS idx_notifications_movie ON notifications(movie_id, id);
        CREATE INDEX IF NOT EXISTS idx_notifications_type ON notifications(type, id);
        CREATE INDEX IF NOT EXISTS idx_events_movie ON events(movie_id, id);
      `);
      backfillLegacy(d);
    },
  ],
];

/**
 * Carry the original single-movie (Avengers: Doomsday) monitor into the watchlist:
 * its film record, last snapshot (so nothing is re-alerted), notifications and change history.
 */
function backfillLegacy(d: DatabaseSync) {
  const now = nowIso();
  const snapRow = d.prepare("SELECT data FROM snapshots ORDER BY id DESC LIMIT 1").get() as { data: string } | undefined;
  const snap = snapRow ? (JSON.parse(snapRow.data) as { movie: Record<string, unknown> | null; shows: unknown[] }) : null;
  const m = snap?.movie as
    | { id: string; slug: string; title: string; classification: string; bdReleaseMode: string | null; isNowShowing: boolean; isUpcoming: boolean; releaseDate: string | null; localReleaseDate: string | null; formats: string[]; durationMinutes: number | null }
    | null
    | undefined;
  let movieRowId: number | null = null;
  if (m) {
    movieRowId = Number(
      d
        .prepare(
          `INSERT INTO movies (star_id, slug, title, classification, bd_release_mode, is_now_showing, is_upcoming, release_date, local_release_date, formats, duration_minutes, listed, first_seen_at, last_seen_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        )
        .run(m.id, m.slug, m.title, m.classification, m.bdReleaseMode, m.isNowShowing ? 1 : 0, m.isUpcoming ? 1 : 0, m.releaseDate, m.localReleaseDate, JSON.stringify(m.formats ?? []), m.durationMinutes, now, now, now)
        .lastInsertRowid,
    );
  }
  if (!m && !config.seedLegacyMovie) return;
  const title = m?.title ?? config.movieTitle;
  if (!title) return;
  const watchId = Number(
    d
      .prepare("INSERT INTO watchlist (movie_id, requested_title, match_key, slug_hint, added_at) VALUES (?, ?, ?, ?, ?)")
      .run(movieRowId, title, matchKey(title), m?.slug ?? config.movieSlug, now).lastInsertRowid,
  );
  d.prepare("INSERT INTO notification_preferences (watch_id, updated_at) VALUES (?, ?)").run(watchId, now);
  d.prepare("INSERT INTO monitoring_jobs (watch_id, status, last_snapshot, updated_at) VALUES (?, 'pending', ?, ?)").run(
    watchId,
    snapRow?.data ?? null,
    now,
  );
  if (snapRow) {
    // Legacy rows all belong to the one film that was being watched.
    d.prepare("UPDATE notifications SET movie_id = ?, watch_id = ? WHERE watch_id IS NULL AND type NOT IN ('MONITOR_ERROR','MONITOR_RECOVERED','STRUCTURE_CHANGED','DATA_MISMATCH')").run(movieRowId, watchId);
    d.prepare("UPDATE events SET movie_id = ?, watch_id = ? WHERE watch_id IS NULL").run(movieRowId, watchId);
  }
}

function migrateV1(d: DatabaseSync) {
  d.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      trigger TEXT NOT NULL,
      ok INTEGER NOT NULL DEFAULT 0,
      status TEXT,
      summary TEXT,
      error TEXT,
      error_kind TEXT,
      duration_ms INTEGER,
      bookable_count INTEGER,
      announced_count INTEGER,
      page_verified INTEGER
    );
    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      check_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      check_id INTEGER,
      type TEXT NOT NULL,
      message TEXT NOT NULL,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      dedupe_key TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL,
      text TEXT NOT NULL,
      button_url TEXT,
      button_text TEXT,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      sent_at TEXT
    );
    CREATE TABLE IF NOT EXISTS logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      level TEXT NOT NULL,
      msg TEXT NOT NULL,
      ctx TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_checks_started ON checks(started_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_status ON notifications(status);
    CREATE INDEX IF NOT EXISTS idx_logs_ts ON logs(ts);
  `);
}

// ---------- settings ----------
export function getSetting<T>(key: string, fallback: T): T {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}
export function setSetting(key: string, value: unknown) {
  getDb()
    .prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(key, JSON.stringify(value));
}

/** Keep tables from growing without bound. */
export function prune() {
  const d = getDb();
  d.exec(`
    DELETE FROM logs WHERE id <= (SELECT id FROM logs ORDER BY id DESC LIMIT 1 OFFSET 5000);
    DELETE FROM snapshots WHERE id <= (SELECT id FROM snapshots ORDER BY id DESC LIMIT 1 OFFSET 300);
    DELETE FROM checks WHERE id <= (SELECT id FROM checks ORDER BY id DESC LIMIT 1 OFFSET 20000);
    DELETE FROM movie_checks WHERE id <= (SELECT id FROM movie_checks ORDER BY id DESC LIMIT 1 OFFSET 50000);
    DELETE FROM showtime_history WHERE id <= (SELECT id FROM showtime_history ORDER BY id DESC LIMIT 1 OFFSET 100000);
  `);
}

/** Data access for the multi-movie model: movies, watchlist, preferences, jobs, availability history. */
import { config } from "./config.js";
import { getDb, getSetting, matchKey, nowIso } from "./db.js";
import { DEFAULT_PREFS, type JobStatus, type MovieInfo, type NotificationPrefs, type ShowInfo, type Snapshot } from "./types.js";

// ---------------- movies ----------------
export interface MovieRow {
  id: number;
  star_id: string;
  slug: string;
  title: string;
  title_bn: string | null;
  synopsis: string | null;
  poster_url: string | null;
  banner_url: string | null;
  trailer_url: string | null;
  genres: string | null;
  language: string | null;
  certificate: string | null;
  duration_minutes: number | null;
  formats: string | null;
  release_date: string | null;
  local_release_date: string | null;
  classification: string | null;
  bd_release_mode: string | null;
  is_now_showing: number;
  is_upcoming: number;
  listed: number;
  first_seen_at: string;
  last_seen_at: string | null;
  delisted_at: string | null;
}

const parseArr = (s: string | null): string[] => {
  try {
    const v = s ? JSON.parse(s) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

export function rowToMovie(r: MovieRow): MovieInfo {
  return {
    id: r.star_id,
    slug: r.slug,
    title: r.title,
    titleBn: r.title_bn,
    synopsis: r.synopsis,
    posterUrl: r.poster_url,
    bannerUrl: r.banner_url,
    trailerUrl: r.trailer_url,
    genres: parseArr(r.genres),
    language: r.language,
    certificate: r.certificate,
    classification: r.classification ?? "",
    bdReleaseMode: r.bd_release_mode,
    isNowShowing: Boolean(r.is_now_showing),
    isUpcoming: Boolean(r.is_upcoming),
    releaseDate: r.release_date,
    localReleaseDate: r.local_release_date,
    formats: parseArr(r.formats),
    durationMinutes: r.duration_minutes,
    pageUrl: `${config.siteUrl}/movies/${r.slug}`,
  };
}

export const getMovieRow = (id: number) =>
  getDb().prepare("SELECT * FROM movies WHERE id = ?").get(id) as MovieRow | undefined;
export const getMovieByStarId = (starId: string) =>
  getDb().prepare("SELECT * FROM movies WHERE star_id = ?").get(starId) as MovieRow | undefined;

/**
 * Save the official listing. Returns films that became listed in this round
 * (brand new, or back after being removed) — used for "new movie" detection.
 */
export function upsertListing(list: MovieInfo[]): { newlyListed: MovieRow[]; delisted: MovieRow[] } {
  const db = getDb();
  const now = nowIso();
  const newlyListed: MovieRow[] = [];
  const seen = new Set<string>();
  db.exec("BEGIN");
  try {
    for (const m of list) {
      seen.add(m.id);
      const existing = getMovieByStarId(m.id);
      const vals = [
        m.slug, m.title, m.titleBn ?? null, m.synopsis ?? null, m.posterUrl ?? null, m.bannerUrl ?? null, m.trailerUrl ?? null,
        JSON.stringify(m.genres ?? []), m.language ?? null, m.certificate ?? null, m.durationMinutes, JSON.stringify(m.formats ?? []),
        m.releaseDate, m.localReleaseDate, m.classification, m.bdReleaseMode, m.isNowShowing ? 1 : 0, m.isUpcoming ? 1 : 0,
      ];
      if (existing) {
        db.prepare(
          `UPDATE movies SET slug=?, title=?, title_bn=?, synopsis=?, poster_url=?, banner_url=?, trailer_url=?, genres=?, language=?, certificate=?,
             duration_minutes=?, formats=?, release_date=?, local_release_date=?, classification=?, bd_release_mode=?, is_now_showing=?, is_upcoming=?,
             listed=1, last_seen_at=?, delisted_at=NULL, updated_at=? WHERE id=?`,
        ).run(...(vals as never[]), now, now, existing.id);
        if (!existing.listed) newlyListed.push(getMovieRow(existing.id)!);
      } else {
        const id = Number(
          db
            .prepare(
              `INSERT INTO movies (slug, title, title_bn, synopsis, poster_url, banner_url, trailer_url, genres, language, certificate,
                 duration_minutes, formats, release_date, local_release_date, classification, bd_release_mode, is_now_showing, is_upcoming,
                 star_id, listed, first_seen_at, last_seen_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
            )
            .run(...(vals as never[]), m.id, now, now, now).lastInsertRowid,
        );
        newlyListed.push(getMovieRow(id)!);
      }
    }
    const gone = (db.prepare("SELECT * FROM movies WHERE listed = 1").all() as unknown as MovieRow[]).filter((r) => !seen.has(r.star_id));
    for (const r of gone) db.prepare("UPDATE movies SET listed = 0, delisted_at = ?, updated_at = ? WHERE id = ?").run(now, now, r.id);
    db.exec("COMMIT");
    return { newlyListed, delisted: gone };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

// ---------------- title matching ----------------
// "Dune 3", "Dune: Part Three" and "DUNE PART III" are the same film: numbers, number words and
// Roman numerals are unified and filler words dropped. Applied identically to both sides.
const NUMBER_WORDS: Record<string, string> = {
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  ii: "2", iii: "3", iv: "4", vi: "6", vii: "7", viii: "8", ix: "9",
};
const FILLER = new Set(["part", "chapter", "the", "a", "an", "of", "and", "vol", "volume"]);
export function titleTokens(title: string): string[] {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9ঀ-৿]+/)
    .filter(Boolean)
    .map((w) => NUMBER_WORDS[w] ?? w)
    .filter((w) => !FILLER.has(w));
}
/** Search: plain substring, or every typed word starts some word of the title ("dune 3", "spider man"). */
function matchesQuery(m: MovieRow, q: string): boolean {
  const needle = q.toLowerCase().trim();
  if ([m.title, m.slug, m.title_bn ?? ""].some((t) => t.toLowerCase().includes(needle))) return true;
  const qt = titleTokens(q);
  if (!qt.length) return false;
  const tt = [...titleTokens(m.title), ...titleTokens(m.slug)];
  return qt.every((w) => tt.some((t) => t.startsWith(w)));
}
/** Same film, ignoring numbering style and filler words. */
function sameTitle(a: string, b: string): boolean {
  const x = titleTokens(a).join(" ");
  return x.length > 0 && x === titleTokens(b).join(" ");
}

export function listMovies(opts: { filter?: string; q?: string; limit?: number }): MovieRow[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (opts.filter === "now") where.push("listed = 1 AND is_now_showing = 1");
  else if (opts.filter === "upcoming") where.push("listed = 1 AND is_now_showing = 0");
  else if (opts.filter !== "everything") where.push("listed = 1");
  const sql = `SELECT * FROM movies ${where.length ? "WHERE " + where.join(" AND ") : ""}
               ORDER BY listed DESC, is_now_showing DESC, IFNULL(local_release_date, release_date) ASC, title ASC`;
  let rows = getDb().prepare(sql).all(...args) as unknown as MovieRow[];
  const q = opts.q?.trim();
  if (q) rows = rows.filter((m) => matchesQuery(m, q));
  return rows.slice(0, opts.limit ?? 200);
}

// ---------------- watchlist ----------------
export interface WatchRow {
  id: number;
  movie_id: number | null;
  requested_title: string;
  match_key: string;
  slug_hint: string | null;
  paused: number;
  added_at: string;
  removed_at: string | null;
}

export const getWatch = (id: number) => getDb().prepare("SELECT * FROM watchlist WHERE id = ?").get(id) as WatchRow | undefined;
export const activeWatchItems = () =>
  getDb().prepare("SELECT * FROM watchlist WHERE removed_at IS NULL ORDER BY added_at, id").all() as unknown as WatchRow[];

export class WatchlistError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

/** Find the listed film a (possibly hand-typed) watchlist entry refers to. */
export function findListedMatch(item: Pick<WatchRow, "slug_hint" | "match_key" | "requested_title">): MovieRow | undefined {
  const listed = getDb().prepare("SELECT * FROM movies WHERE listed = 1").all() as unknown as MovieRow[];
  if (item.slug_hint) {
    const bySlug = listed.find((m) => m.slug === item.slug_hint);
    if (bySlug) return bySlug;
  }
  const exact = listed.find((m) => matchKey(m.title) === item.match_key || matchKey(m.slug) === item.match_key);
  if (exact) return exact;
  const same = listed.filter((m) => sameTitle(m.title, item.requested_title));
  if (same.length === 1) return same[0];
  if (item.match_key.length >= 6) {
    // "Doomsday" ⊂ "Avengers: Doomsday", or the reverse. Only when unambiguous.
    const loose = listed.filter((m) => {
      const k = matchKey(m.title);
      return k.includes(item.match_key) || (k.length >= 6 && item.match_key.includes(k));
    });
    if (loose.length === 1) return loose[0];
  }
  return undefined;
}

export function addWatch(input: { movieRowId?: number; title?: string }): { item: WatchRow; created: boolean } {
  const db = getDb();
  let movie: MovieRow | undefined;
  let title: string;
  if (input.movieRowId) {
    movie = getMovieRow(input.movieRowId);
    if (!movie) throw new WatchlistError("Unknown movie", 404);
    title = movie.title;
  } else {
    title = (input.title ?? "").trim().replace(/\s+/g, " ");
    if (title.length < 2 || title.length > 120) throw new WatchlistError("Enter a movie title (2–120 characters)");
  }
  const key = matchKey(title);
  if (!key) throw new WatchlistError("Title must contain letters or numbers");

  // No duplicate monitoring jobs: same film or same normalised title → return the existing entry.
  const dup = (movie
    ? db.prepare("SELECT * FROM watchlist WHERE removed_at IS NULL AND (movie_id = ? OR match_key = ?)").get(movie.id, key)
    : db.prepare("SELECT * FROM watchlist WHERE removed_at IS NULL AND match_key = ?").get(key)) as WatchRow | undefined;
  if (dup) {
    if (movie && !dup.movie_id) db.prepare("UPDATE watchlist SET movie_id = ? WHERE id = ?").run(movie.id, dup.id);
    return { item: getWatch(dup.id)!, created: false };
  }
  if (!movie) {
    movie = findListedMatch({ slug_hint: null, match_key: key, requested_title: title });
    if (movie) {
      const dup2 = db.prepare("SELECT * FROM watchlist WHERE removed_at IS NULL AND movie_id = ?").get(movie.id) as WatchRow | undefined;
      if (dup2) return { item: dup2, created: false };
    }
  }
  const count = (db.prepare("SELECT COUNT(*) AS n FROM watchlist WHERE removed_at IS NULL").get() as { n: number }).n;
  if (count >= config.maxWatchlist) throw new WatchlistError(`Watchlist is full (${config.maxWatchlist} films). Remove one first.`, 409);

  const now = nowIso();
  const defaults = getDefaultPrefs();
  db.exec("BEGIN");
  try {
    const id = Number(
      db
        .prepare("INSERT INTO watchlist (movie_id, requested_title, match_key, slug_hint, added_at) VALUES (?, ?, ?, ?, ?)")
        .run(movie?.id ?? null, movie?.title ?? title, key, movie?.slug ?? null, now).lastInsertRowid,
    );
    db.prepare(
      `INSERT INTO notification_preferences (watch_id, enabled, on_listed, on_release_date, on_booking_open, on_tickets_available,
         on_new_showtimes, on_new_branches, on_availability_change, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).run(id, ...prefsToCols(defaults), now);
    db.prepare("INSERT INTO monitoring_jobs (watch_id, status, updated_at) VALUES (?, 'pending', ?)").run(id, now);
    db.exec("COMMIT");
    return { item: getWatch(id)!, created: true };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Stop monitoring: the entry is soft-deleted so its alert history stays readable. */
export function removeWatch(id: number): boolean {
  const db = getDb();
  const r = db.prepare("UPDATE watchlist SET removed_at = ? WHERE id = ? AND removed_at IS NULL").run(nowIso(), id);
  db.prepare("DELETE FROM monitoring_jobs WHERE watch_id = ?").run(id);
  return r.changes > 0;
}

export function setPaused(id: number, paused: boolean) {
  getDb().prepare("UPDATE watchlist SET paused = ? WHERE id = ? AND removed_at IS NULL").run(paused ? 1 : 0, id);
}

export function linkWatch(id: number, movieRowId: number, slug: string) {
  getDb().prepare("UPDATE watchlist SET movie_id = ?, slug_hint = ? WHERE id = ?").run(movieRowId, slug, id);
}

// ---------------- preferences ----------------
const PREF_COLS: [keyof NotificationPrefs, string][] = [
  ["enabled", "enabled"],
  ["onListed", "on_listed"],
  ["onReleaseDate", "on_release_date"],
  ["onBookingOpen", "on_booking_open"],
  ["onTicketsAvailable", "on_tickets_available"],
  ["onNewShowtimes", "on_new_showtimes"],
  ["onNewBranches", "on_new_branches"],
  ["onAvailabilityChange", "on_availability_change"],
];
const prefsToCols = (p: NotificationPrefs) => PREF_COLS.map(([k]) => (p[k] ? 1 : 0));

export function getDefaultPrefs(): NotificationPrefs {
  return { ...DEFAULT_PREFS, ...getSetting<Partial<NotificationPrefs>>("defaultPrefs", {}) };
}
export function sanitizePrefs(input: unknown, base: NotificationPrefs): NotificationPrefs {
  const out = { ...base };
  if (input && typeof input === "object") {
    for (const [k] of PREF_COLS) {
      const v = (input as Record<string, unknown>)[k];
      if (typeof v === "boolean") out[k] = v;
    }
  }
  return out;
}

export function getPrefs(watchId: number): NotificationPrefs {
  const r = getDb().prepare("SELECT * FROM notification_preferences WHERE watch_id = ?").get(watchId) as Record<string, number> | undefined;
  if (!r) return getDefaultPrefs();
  return Object.fromEntries(PREF_COLS.map(([k, c]) => [k, Boolean(r[c])])) as unknown as NotificationPrefs;
}
export function setPrefs(watchId: number, prefs: NotificationPrefs) {
  getDb()
    .prepare(
      `INSERT INTO notification_preferences (watch_id, ${PREF_COLS.map(([, c]) => c).join(", ")}, updated_at)
       VALUES (?, ${PREF_COLS.map(() => "?").join(", ")}, ?)
       ON CONFLICT(watch_id) DO UPDATE SET ${PREF_COLS.map(([, c]) => `${c} = excluded.${c}`).join(", ")}, updated_at = excluded.updated_at`,
    )
    .run(watchId, ...prefsToCols(prefs), nowIso());
}

// ---------------- jobs ----------------
export interface JobRow {
  watch_id: number;
  status: JobStatus;
  last_checked_at: string | null;
  last_success_at: string | null;
  consecutive_failures: number;
  last_error: string | null;
  bookable_count: number;
  show_count: number;
  summary: string | null;
  last_snapshot: string | null;
}

export function getJob(watchId: number): JobRow {
  const db = getDb();
  let r = db.prepare("SELECT * FROM monitoring_jobs WHERE watch_id = ?").get(watchId) as JobRow | undefined;
  if (!r) {
    db.prepare("INSERT OR IGNORE INTO monitoring_jobs (watch_id, status, updated_at) VALUES (?, 'pending', ?)").run(watchId, nowIso());
    r = db.prepare("SELECT * FROM monitoring_jobs WHERE watch_id = ?").get(watchId) as unknown as JobRow;
  }
  return r;
}
export const jobSnapshot = (j: JobRow): Snapshot | null => (j.last_snapshot ? (JSON.parse(j.last_snapshot) as Snapshot) : null);

export function saveJobSuccess(watchId: number, status: JobStatus, snap: Snapshot, summary: string) {
  const now = nowIso();
  getDb()
    .prepare(
      `UPDATE monitoring_jobs SET status = ?, last_checked_at = ?, last_success_at = ?, consecutive_failures = 0, last_error = NULL,
         bookable_count = ?, show_count = ?, summary = ?, last_snapshot = ?, updated_at = ? WHERE watch_id = ?`,
    )
    .run(status, now, now, snap.shows.filter((s) => s.bookable).length, snap.shows.length, summary, JSON.stringify(snap), now, watchId);
}
export function saveJobFailure(watchId: number, error: string) {
  const now = nowIso();
  getDb()
    .prepare(
      `UPDATE monitoring_jobs SET status = 'error', last_checked_at = ?, consecutive_failures = consecutive_failures + 1, last_error = ?, updated_at = ? WHERE watch_id = ?`,
    )
    .run(now, error.slice(0, 500), now, watchId);
}
export function setJobStatus(watchId: number, status: JobStatus) {
  getDb().prepare("UPDATE monitoring_jobs SET status = ?, updated_at = ? WHERE watch_id = ?").run(status, nowIso(), watchId);
}

// ---------------- availability + showtime history ----------------
export function recordShows(movieRowId: number, shows: ShowInfo[]) {
  const db = getDb();
  const now = nowIso();
  const prev = new Map(
    (db.prepare("SELECT show_id, bookable, available_seats, status FROM booking_availability WHERE movie_id = ? AND active = 1").all(movieRowId) as {
      show_id: string;
      bookable: number;
      available_seats: number | null;
      status: string;
    }[]).map((r) => [r.show_id, r]),
  );
  const hist = db.prepare(
    "INSERT INTO showtime_history (show_id, movie_id, change, status, available_seats, bookable, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  db.exec("BEGIN");
  try {
    for (const s of shows) {
      const p = prev.get(s.id);
      if (!p) hist.run(s.id, movieRowId, "added", s.status, s.availableSeats, s.bookable ? 1 : 0, now);
      else if (Boolean(p.bookable) !== s.bookable) hist.run(s.id, movieRowId, s.bookable ? "became_bookable" : "became_unbookable", s.status, s.availableSeats, s.bookable ? 1 : 0, now);
      else if (p.status !== s.status) hist.run(s.id, movieRowId, "status_changed", s.status, s.availableSeats, s.bookable ? 1 : 0, now);
      prev.delete(s.id);
      db.prepare(
        `INSERT INTO booking_availability (show_id, movie_id, venue_id, venue_name, hall_name, date, time, starts_at, format, status, total_seats,
           available_seats, bookable, booking_url, min_price_bdt, active, first_seen_at, last_seen_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)
         ON CONFLICT(show_id) DO UPDATE SET status=excluded.status, total_seats=excluded.total_seats, available_seats=excluded.available_seats,
           bookable=excluded.bookable, min_price_bdt=excluded.min_price_bdt, active=1, last_seen_at=excluded.last_seen_at`,
      ).run(s.id, movieRowId, s.venueId, s.venueName, s.hallName, s.date, s.time, s.startsAt, s.format, s.status, s.totalSeats, s.availableSeats, s.bookable ? 1 : 0, s.bookingUrl, s.minPriceBdt, now, now);
    }
    // Shows no longer listed (started, cancelled or removed)
    for (const [showId, p] of prev) {
      hist.run(showId, movieRowId, "removed_or_started", p.status, p.available_seats, 0, now);
      db.prepare("UPDATE booking_availability SET active = 0, bookable = 0, last_seen_at = ? WHERE show_id = ?").run(now, showId);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

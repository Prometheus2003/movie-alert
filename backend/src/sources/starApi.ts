/**
 * Reads the same public JSON endpoints that https://starcineplex.com uses in the browser
 * to render its movie pages and "Showtimes by branch" section. No login, cookies or
 * tokens are used; only anonymous public GET requests.
 */
import { config, movieRegex } from "../config.js";
import { log } from "../logger.js";
import type { MovieInfo, ShowInfo, Snapshot, Venue } from "../types.js";
import { getJson, MonitorError } from "./http.js";

type Loc = { en?: string; bn?: string } | string | null | undefined;
const loc = (v: Loc): string => (typeof v === "string" ? v : (v?.en ?? v?.bn ?? ""));

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function requireFields(obj: unknown, fields: Record<string, string>, what: string): asserts obj is Record<string, unknown> {
  if (!isObj(obj)) throw new MonitorError(`${what}: expected an object, site structure may have changed`, "structure");
  const missing: string[] = [];
  for (const [k, type] of Object.entries(fields)) {
    const v = obj[k];
    const ok =
      type === "loc" ? typeof v === "string" || isObj(v) : type === "nullable-string" ? v === null || typeof v === "string" : typeof v === type;
    if (!ok) missing.push(`${k}:${type}`);
  }
  if (missing.length) {
    throw new MonitorError(`${what}: unexpected data shape (missing/changed ${missing.join(", ")})`, "structure", {
      missing,
    });
  }
}

const MOVIE_FIELDS = { id: "string", slug: "string", title: "loc", releaseClassification: "string", isNowShowing: "boolean" };
const SHOW_FIELDS = { id: "string", venueId: "string", date: "string", time: "string", status: "string" };
const VENUE_FIELDS = { id: "string", name: "loc" };

/** Pluggable data source so the engine can be tested without touching the real site. */
export interface DataSource {
  fetchListing(): Promise<MovieInfo[]>;
  fetchShows(movie: Pick<MovieInfo, "id">, now: Date): Promise<ShowInfo[]>;
  fetchVenues(): Promise<Venue[]>;
}
export const liveSource: DataSource = {
  fetchListing: () => fetchActiveListing(),
  fetchShows: (m, now) => getShows(m, now),
  fetchVenues: async () => (await getVenues()).venues,
};

function toMovie(raw: Record<string, unknown>): MovieInfo {
  requireFields(raw, MOVIE_FIELDS, "Movie");
  return {
    id: raw.id as string,
    slug: raw.slug as string,
    title: loc(raw.title as Loc),
    classification: raw.releaseClassification as string,
    bdReleaseMode: (raw.bdReleaseMode as string | null) ?? null,
    isNowShowing: Boolean(raw.isNowShowing),
    isUpcoming: Boolean(raw.isUpcoming),
    releaseDate: (raw.releaseDate as string | null) ?? null,
    localReleaseDate: (raw.localReleaseDate as string | null) ?? null,
    formats: Array.isArray(raw.formats) ? (raw.formats as string[]) : [],
    durationMinutes: typeof raw.duration === "number" ? raw.duration : null,
    pageUrl: `${config.siteUrl}/movies/${raw.slug as string}`,
    titleBn: isObj(raw.title) ? ((raw.title as { bn?: string }).bn ?? null) : null,
    synopsis: loc(raw.synopsis as Loc) || null,
    posterUrl: typeof raw.posterUrl === "string" && raw.posterUrl ? raw.posterUrl : null,
    bannerUrl: typeof raw.bannerUrl === "string" && raw.bannerUrl ? raw.bannerUrl : null,
    trailerUrl: typeof raw.trailerUrl === "string" && raw.trailerUrl ? raw.trailerUrl : null,
    genres: Array.isArray(raw.genres) ? (raw.genres as unknown[]).filter((g): g is string => typeof g === "string") : [],
    language: typeof raw.language === "string" ? raw.language : null,
    certificate: typeof raw.certificate === "string" ? raw.certificate : null,
  };
}

/**
 * The exact list the website's Movies page shows ("Now Showing" + "Coming Soon"):
 * GET /catalog/api/movies?listing=active&orgId=<Star Cineplex>.
 */
export async function fetchActiveListing(): Promise<MovieInfo[]> {
  const list = await getJson<unknown>(
    `${config.apiBase}/catalog/api/movies?listing=active&orgId=${encodeURIComponent(config.starOrgId)}`,
  );
  if (!Array.isArray(list)) throw new MonitorError("Movie listing is no longer a list; site structure may have changed", "structure");
  // The site always lists films; an empty list means something is wrong, not "nothing is showing".
  if (list.length === 0) throw new MonitorError("Movie listing came back empty; refusing to treat that as 'no films'", "structure");
  return list.map((m) => toMovie(m as Record<string, unknown>));
}

export { toMovie };

const matches = (m: Record<string, unknown>) =>
  movieRegex.test(loc(m.title as Loc)) || movieRegex.test(String(m.slug ?? "").replace(/-/g, " "));

/** Find the movie: first by slug, then by searching the full catalogue for title variations. */
export async function findMovie(): Promise<MovieInfo | null> {
  const bySlug = await getJson<Record<string, unknown>>(
    `${config.apiBase}/catalog/api/movies/${encodeURIComponent(config.movieSlug)}`,
    { allow404: true },
  );
  if (bySlug && matches(bySlug)) return toMovie(bySlug);

  const list = await getJson<unknown>(`${config.apiBase}/catalog/api/movies`);
  if (!Array.isArray(list)) throw new MonitorError("Movie catalogue is no longer a list; site structure may have changed", "structure");
  if (list.length === 0) throw new MonitorError("Movie catalogue came back empty; refusing to conclude the film is absent", "structure");
  list.slice(0, 3).forEach((m) => requireFields(m, MOVIE_FIELDS, "Catalogue movie"));
  const hit = (list as Record<string, unknown>[]).find(
    (m) => matches(m) && (m.organizerSlug === undefined || m.organizerSlug === "star-cineplex") && !m.manuallyArchivedAtUtc,
  );
  if (hit) log.info("Film found via catalogue search", { slug: hit.slug });
  return hit ? toMovie(hit) : null;
}

let venueCache: { at: number; venues: Venue[]; halls: Map<string, string> } | null = null;

export async function getVenues(force = false): Promise<{ venues: Venue[]; halls: Map<string, string> }> {
  if (!force && venueCache && Date.now() - venueCache.at < 60 * 60 * 1000) return venueCache;
  const rawVenues = await getJson<unknown>(`${config.apiBase}/catalog/api/venues`);
  if (!Array.isArray(rawVenues)) throw new MonitorError("Branch list is not a list; site structure may have changed", "structure");
  const venues: Venue[] = rawVenues.map((v) => {
    requireFields(v, VENUE_FIELDS, "Branch");
    const addr = loc(v.address as Loc);
    return {
      id: v.id as string,
      slug: (v.slug as string) ?? null,
      name: loc(v.name as Loc),
      city: (v.cityName as string) ?? null,
      address: addr || null,
      isActive: v.isActive !== false,
    };
  });
  const halls = new Map<string, string>();
  try {
    const rawHalls = await getJson<unknown>(`${config.apiBase}/catalog/api/halls`);
    if (Array.isArray(rawHalls)) for (const h of rawHalls) if (isObj(h) && typeof h.id === "string") halls.set(h.id, loc(h.name as Loc));
  } catch (err) {
    log.warn("Could not load hall names (non-fatal)", { error: (err as Error).message });
  }
  venueCache = { at: Date.now(), venues, halls };
  return venueCache;
}

export function showStartsAt(date: string, time: string): Date {
  return new Date(`${date}T${time.length === 5 ? time + ":00" : time}${config.timezoneOffset}`);
}

const KNOWN_STATUSES = new Set(["Selling", "Cancelled"]);
const warnedStatuses = new Set<string>();

export async function getShows(movie: Pick<MovieInfo, "id">, now = new Date()): Promise<ShowInfo[]> {
  const raw = await getJson<unknown>(`${config.apiBase}/inventory/api/shows?movieId=${encodeURIComponent(movie.id)}`);
  if (!Array.isArray(raw)) throw new MonitorError("Showtimes response is not a list; site structure may have changed", "structure");
  const { venues, halls } = await getVenues();
  const venueById = new Map(venues.map((v) => [v.id, v]));
  const out: ShowInfo[] = [];
  for (const s of raw) {
    requireFields(s, SHOW_FIELDS, "Show");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date as string) || !/^\d{2}:\d{2}/.test(s.time as string)) {
      throw new MonitorError("Show date/time format changed; site structure may have changed", "structure", {
        date: s.date,
        time: s.time,
      });
    }
    const status = s.status as string;
    if (!KNOWN_STATUSES.has(status) && !warnedStatuses.has(status)) {
      warnedStatuses.add(status);
      log.warn("Unknown show status seen; treating as announced but not bookable", { status });
    }
    if (status === "Cancelled") continue;
    const time = (s.time as string).slice(0, 5);
    const start = showStartsAt(s.date as string, time);
    if (start.getTime() <= now.getTime()) continue; // started / past
    const venue = venueById.get(s.venueId as string);
    const num = (k: string) => (typeof s[k] === "number" ? (s[k] as number) : null);
    const availableSeats = num("availableSeats");
    const onlineSeats = num("onlineSeats");
    const salesChannel = (s.effectiveSalesChannel as string) ?? (s.salesChannel as string) ?? null;
    const cutoffMin = num("effectiveOnlineSalesCutoffMinutes") ?? 0;
    const onlineOpen = start.getTime() - cutoffMin * 60_000 > now.getTime();
    const priceRange = s.priceRange as { minPaisa?: number } | undefined;
    const bookable =
      status === "Selling" &&
      onlineOpen &&
      (availableSeats === null || availableSeats > 0) &&
      (onlineSeats === null || onlineSeats > 0) &&
      salesChannel !== "Counter";
    out.push({
      id: s.id as string,
      venueId: s.venueId as string,
      venueName: venue?.name ?? "Unknown branch",
      venueSlug: venue?.slug ?? null,
      hallName: halls.get(s.hallId as string) ?? null,
      date: s.date as string,
      time,
      startsAt: start.toISOString(),
      format: (s.format as string) ?? null,
      language: (s.language as string) ?? null,
      status,
      totalSeats: num("totalSeats"),
      availableSeats,
      onlineSeats,
      salesChannel,
      minPriceBdt: typeof priceRange?.minPaisa === "number" ? Math.round(priceRange.minPaisa / 100) : null,
      bookable,
      bookingUrl: `${config.siteUrl}/shows/${s.id as string}/seats`,
    });
  }
  out.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.venueName.localeCompare(b.venueName));
  return out;
}

export async function fetchApiSnapshot(now = new Date()): Promise<Snapshot> {
  const movie = await findMovie();
  const shows = movie ? await getShows(movie, now) : [];
  return { checkedAt: now.toISOString(), source: "api", movie, shows, page: null };
}

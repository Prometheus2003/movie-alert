export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "");

export type MonitorStatus = "monitoring" | "tickets_available" | "showtimes_announced" | "error" | "stopped";

export interface Show {
  id: string;
  venueId: string;
  venueName: string;
  hallName: string | null;
  date: string;
  time: string;
  startsAt: string;
  format: string | null;
  status: string;
  totalSeats: number | null;
  availableSeats: number | null;
  minPriceBdt: number | null;
  bookable: boolean;
  bookingUrl: string;
}
export interface Movie {
  id: string;
  slug: string;
  title: string;
  titleBn?: string | null;
  synopsis?: string | null;
  posterUrl?: string | null;
  bannerUrl?: string | null;
  trailerUrl?: string | null;
  genres?: string[];
  language?: string | null;
  certificate?: string | null;
  classification: string;
  bdReleaseMode: string | null;
  isNowShowing: boolean;
  isUpcoming?: boolean;
  releaseDate: string | null;
  localReleaseDate: string | null;
  formats: string[];
  durationMinutes: number | null;
  pageUrl: string;
}
/** A film from the catalogue, as the Discover page sees it. */
export interface MovieCard extends Movie {
  rowId: number;
  listed: boolean;
  firstSeenAt?: string;
  watchId: number | null;
}
export type JobStatus = "pending" | "not_listed" | "monitoring" | "showtimes_announced" | "tickets_available" | "error" | "paused";
export interface NotificationPrefs {
  enabled: boolean;
  onListed: boolean;
  onReleaseDate: boolean;
  onBookingOpen: boolean;
  onTicketsAvailable: boolean;
  onNewShowtimes: boolean;
  onNewBranches: boolean;
  onAvailabilityChange: boolean;
}
export const PREF_LABELS: { key: Exclude<keyof NotificationPrefs, "enabled">; label: string; hint: string }[] = [
  { key: "onListed", label: "Movie listed", hint: "Appears on (or leaves) Star Cineplex" },
  { key: "onReleaseDate", label: "Release date", hint: "Release date announced or changed" },
  { key: "onBookingOpen", label: "Booking opens", hint: "Advance booking goes live" },
  { key: "onTicketsAvailable", label: "Tickets available", hint: "New bookable dates, tickets back" },
  { key: "onNewShowtimes", label: "New showtimes", hint: "Extra shows added" },
  { key: "onNewBranches", label: "New branches", hint: "Another cinema starts showing it" },
  { key: "onAvailabilityChange", label: "Availability changes", hint: "Sold out / closed / cancelled" },
];
export interface WatchItem {
  id: number;
  requestedTitle: string;
  addedAt: string;
  paused: boolean;
  movie: (Movie & { rowId: number; listed: boolean }) | null;
  job: {
    status: JobStatus;
    lastCheckedAt: string | null;
    lastSuccessAt: string | null;
    consecutiveFailures: number;
    lastError: string | null;
    bookableCount: number | null;
    showCount: number | null;
    summary: string | null;
  };
  prefs: NotificationPrefs;
  nextBookable: Show | null;
}
export interface WatchDetail extends WatchItem {
  shows: Show[];
  checks: { id: number; check_id: number; ok: number; status: string | null; summary: string | null; error: string | null; created_at?: string }[];
  events: EventRow[];
  notifications: NotificationRow[];
  showtimeHistory: { id: number; show_id: string; change: string; status: string | null; available_seats: number | null; bookable: number; recorded_at: string }[];
}
export interface PageVerification {
  checkedAt: string;
  ok: boolean;
  structureOk: boolean;
  badge: string | null;
  bookingsClosedNotice: boolean;
  pickShowtimeCta: boolean;
  showtimeButtons: string[];
  blocked?: boolean;
  error: string | null;
}
export interface CheckRow {
  id: number;
  started_at: string;
  finished_at: string | null;
  trigger: string;
  ok: number;
  status: string | null;
  summary: string | null;
  error: string | null;
  error_kind: string | null;
  duration_ms: number | null;
  bookable_count: number | null;
  announced_count: number | null;
  page_verified: number | null;
}
export interface Branch {
  id: string;
  name: string;
  city: string | null;
  address: string | null;
}
export interface Preferences {
  branches: string[];
  timeWindows: string[];
}
export interface State {
  now: string;
  status: MonitorStatus;
  monitoringEnabled: boolean;
  runtime: {
    running: boolean;
    nextCheckAt: string | null;
    lastPage: PageVerification | null;
    pageBlockedUntil: string | null;
    consecutiveFailures: number;
    intervalSeconds: number;
  };
  telegram: { enabled: boolean; configured: boolean };
  authRequired: boolean;
  site: { url: string };
  stats: { watched: number; withTickets: number; upcoming: number; errors: number; listedMovies: number; nowShowing: number };
  watchlist: WatchItem[];
  lastCheck: CheckRow | null;
  lastSuccessfulCheck: CheckRow | null;
  settings: { checkIntervalSeconds: number; notifyNewMovies: boolean; defaultPrefs: NotificationPrefs; maxWatchlist: number };
  preferences: Preferences;
  timeWindows: { id: string; label: string }[];
  branches: Branch[];
}
export interface EventRow {
  id: number;
  created_at: string;
  type: string;
  message: string;
  movie_id?: number | null;
  watch_id?: number | null;
  movie_title?: string | null;
}
export interface NotificationRow {
  id: number;
  created_at: string;
  type: string;
  text: string;
  button_url: string | null;
  status: string;
  attempts: number;
  last_error: string | null;
  sent_at: string | null;
  movie_id?: number | null;
  watch_id?: number | null;
  movie_title?: string | null;
}
export interface LogRow {
  id: number;
  ts: string;
  level: string;
  msg: string;
  ctx: string | null;
}

export async function apiGet<T>(path: string, token?: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    cache: "no-store",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? `HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

export async function apiPost<T>(path: string, token: string, body?: unknown, method = "POST"): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
  return json as T;
}

/** Telegram HTML → plain text for previews. */
export const stripHtml = (t: string) => t.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');

export const fmtTime = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};
export const fmtDate = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const fmtDateTime = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "—";
export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "never";
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
export const apiPatch = <T,>(path: string, token: string, body: unknown) => apiPost<T>(path, token, body, "PATCH");
export const apiDelete = <T,>(path: string, token: string) => apiPost<T>(path, token, undefined, "DELETE");

export function listingLabel(m: Pick<Movie, "isNowShowing" | "classification" | "isUpcoming"> | null | undefined) {
  if (!m) return "Not listed yet";
  if (m.isNowShowing) return "Now Showing";
  if (m.isUpcoming || /coming/i.test(m.classification)) return "Coming Soon";
  return m.classification;
}

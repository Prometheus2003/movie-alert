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
  classification: string;
  bdReleaseMode: string | null;
  isNowShowing: boolean;
  releaseDate: string | null;
  localReleaseDate: string | null;
  formats: string[];
  durationMinutes: number | null;
  pageUrl: string;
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
    consecutiveFailures: number;
    intervalSeconds: number;
  };
  telegram: { enabled: boolean; configured: boolean };
  authRequired: boolean;
  site: { url: string; movieUrl: string };
  movieTitle: string;
  snapshot: { checkedAt: string; movie: Movie | null; shows: Show[]; page: PageVerification | null } | null;
  lastCheck: CheckRow | null;
  lastSuccessfulCheck: CheckRow | null;
  preferences: Preferences;
  timeWindows: { id: string; label: string }[];
  branches: Branch[];
}
export interface EventRow {
  id: number;
  created_at: string;
  type: string;
  message: string;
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

export async function apiPost<T>(path: string, token: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
  return json as T;
}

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

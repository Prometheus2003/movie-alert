export interface MovieInfo {
  id: string;
  slug: string;
  title: string;
  classification: string; // e.g. ComingSoon, Released
  bdReleaseMode: string | null; // e.g. "coming-soon"
  isNowShowing: boolean;
  isUpcoming: boolean;
  releaseDate: string | null; // international
  localReleaseDate: string | null; // Bangladesh
  formats: string[];
  durationMinutes: number | null;
  pageUrl: string;
}

export interface ShowInfo {
  id: string;
  venueId: string;
  venueName: string;
  venueSlug: string | null;
  hallName: string | null;
  date: string; // YYYY-MM-DD (Bangladesh local)
  time: string; // HH:mm (Bangladesh local)
  startsAt: string; // ISO UTC
  format: string | null;
  language: string | null;
  status: string; // Selling, Cancelled, ...
  totalSeats: number | null;
  availableSeats: number | null;
  onlineSeats: number | null;
  salesChannel: string | null; // Both / Online / Counter
  minPriceBdt: number | null;
  bookable: boolean;
  bookingUrl: string;
}

export interface Venue {
  id: string;
  slug: string | null;
  name: string;
  city: string | null;
  address: string | null;
  isActive: boolean;
}

export interface PageVerification {
  checkedAt: string;
  url: string;
  ok: boolean;
  /** Page reached and recognised (title + known booking section). */
  structureOk: boolean;
  httpStatus: number | null;
  titleFound: boolean;
  badge: string | null; // "Coming Soon" / "Now Showing"
  bookingsClosedNotice: boolean; // "Bookings open closer to release"
  pickShowtimeCta: boolean; // "Pick a showtime"
  showtimeButtons: string[]; // aria-labels like "7:10 PM 2D - Hall 5 (VIP)" for the default (first) date
  branchesOnPage: string[];
  /** The site's bot protection (e.g. Cloudflare) refused this server. */
  blocked?: boolean;
  error: string | null;
}

export interface Snapshot {
  checkedAt: string;
  source: "api" | "page";
  movie: MovieInfo | null;
  /** Upcoming (not yet started), non-cancelled shows. */
  shows: ShowInfo[];
  page: PageVerification | null;
}

export type EventType =
  | "MOVIE_LISTED"
  | "MOVIE_REMOVED"
  | "MOVIE_STATUS_CHANGED"
  | "BOOKING_OPEN"
  | "BOOKING_CLOSED"
  | "NEW_SHOWTIMES"
  | "NEW_DATES"
  | "NEW_BRANCHES"
  | "SHOWS_AVAILABLE_AGAIN"
  | "SHOWS_SOLD_OUT"
  | "SHOWS_CANCELLED"
  | "PAGE_SHOWS_SHOWTIMES";

export interface ChangeEvent {
  type: EventType;
  message: string;
  shows?: ShowInfo[];
  data?: Record<string, unknown>;
  /** Stable key so the same fact is never notified twice. */
  dedupeKey: string;
  /** Whether this event should produce a Telegram message. */
  notify: boolean;
}

export type MonitorStatus = "monitoring" | "tickets_available" | "showtimes_announced" | "error" | "stopped";

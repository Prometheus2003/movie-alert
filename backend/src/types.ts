export interface MovieInfo {
  id: string; // Star Cineplex catalogue id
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
  | "NEW_MOVIE_ADDED"
  | "WATCH_ADDED"
  | "RELEASE_DATE_ANNOUNCED"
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

/** Per-movie job status. "not_listed" = waiting for the film to appear on Star Cineplex. */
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

export const DEFAULT_PREFS: NotificationPrefs = {
  enabled: true,
  onListed: true,
  onReleaseDate: true,
  onBookingOpen: true,
  onTicketsAvailable: true,
  onNewShowtimes: true,
  onNewBranches: true,
  onAvailabilityChange: false,
};

/** Which preference switch controls each event type. */
export const EVENT_PREF: Partial<Record<EventType, keyof NotificationPrefs>> = {
  MOVIE_LISTED: "onListed",
  MOVIE_REMOVED: "onListed",
  RELEASE_DATE_ANNOUNCED: "onReleaseDate",
  BOOKING_OPEN: "onBookingOpen",
  SHOWS_AVAILABLE_AGAIN: "onTicketsAvailable",
  NEW_DATES: "onTicketsAvailable",
  PAGE_SHOWS_SHOWTIMES: "onTicketsAvailable",
  NEW_SHOWTIMES: "onNewShowtimes",
  NEW_BRANCHES: "onNewBranches",
  MOVIE_STATUS_CHANGED: "onListed",
  BOOKING_CLOSED: "onAvailabilityChange",
  SHOWS_SOLD_OUT: "onAvailabilityChange",
  SHOWS_CANCELLED: "onAvailabilityChange",
};

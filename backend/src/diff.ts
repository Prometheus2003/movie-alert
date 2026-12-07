import { createHash } from "node:crypto";
import type { ChangeEvent, ShowInfo, Snapshot } from "./types.js";

const hash = (parts: string[]) => createHash("sha1").update([...parts].sort().join("|")).digest("hex").slice(0, 12);
const uniq = <T>(xs: T[]) => Array.from(new Set(xs));

/**
 * Compare the last successful snapshot with the current one and describe what changed.
 * Pure function: no I/O. `prev` is null on the very first successful check.
 */
export function diffSnapshots(prev: Snapshot | null, curr: Snapshot): ChangeEvent[] {
  const events: ChangeEvent[] = [];
  const pm = prev?.movie ?? null;
  const cm = curr.movie;

  if (!pm && cm) {
    events.push({
      type: "MOVIE_LISTED",
      message: `${cm.title} is listed on Star Cineplex (${humanStatus(cm.classification, cm.isNowShowing)})`,
      data: { showCount: curr.shows.length, bookableCount: curr.shows.filter((s) => s.bookable).length },
      dedupeKey: `movie_listed:${cm.id}`,
      notify: true,
    });
  }
  if (pm && !cm) {
    events.push({
      type: "MOVIE_REMOVED",
      message: `${pm.title} is no longer listed on Star Cineplex`,
      dedupeKey: `movie_removed:${pm.id}:${curr.checkedAt.slice(0, 10)}`,
      notify: true,
    });
  }
  if (pm && cm && pm.id === cm.id) {
    const changed =
      pm.classification !== cm.classification || pm.bdReleaseMode !== cm.bdReleaseMode || pm.isNowShowing !== cm.isNowShowing;
    if (changed) {
      events.push({
        type: "MOVIE_STATUS_CHANGED",
        message: `Listing status changed: ${humanStatus(pm.classification, pm.isNowShowing)} → ${humanStatus(cm.classification, cm.isNowShowing)}`,
        data: { from: pick(pm), to: pick(cm) },
        dedupeKey: `status:${cm.id}:${cm.classification}:${cm.bdReleaseMode}:${cm.isNowShowing}`,
        notify: true,
      });
    }
    if (pm.localReleaseDate !== cm.localReleaseDate && cm.localReleaseDate) {
      events.push({
        type: "RELEASE_DATE_ANNOUNCED",
        message: pm.localReleaseDate
          ? `Bangladesh release date changed: ${pm.localReleaseDate} → ${cm.localReleaseDate}`
          : `Bangladesh release date announced: ${cm.localReleaseDate}`,
        data: { from: pm.localReleaseDate, to: cm.localReleaseDate },
        dedupeKey: `release_date:${cm.id}:${cm.localReleaseDate}`,
        notify: true,
      });
    }
  }
  if (!cm) return events;

  const prevShows = new Map((prev?.movie?.id === cm.id ? prev.shows : []).map((s) => [s.id, s]));
  const currShows = new Map(curr.shows.map((s) => [s.id, s]));
  const prevBookable = [...prevShows.values()].filter((s) => s.bookable);
  const currBookable = curr.shows.filter((s) => s.bookable);

  // 1. Booking opens (nothing bookable before, something bookable now)
  const bookingOpened = prevBookable.length === 0 && currBookable.length > 0;
  if (bookingOpened) {
    events.push({
      type: "BOOKING_OPEN",
      message: `Booking is OPEN: ${currBookable.length} bookable show(s) at ${uniq(currBookable.map((s) => s.venueName)).length} branch(es)`,
      shows: currBookable,
      dedupeKey: `booking_open:${cm.id}:${hash(currBookable.map((s) => s.id))}`,
      notify: true,
    });
  }
  if (prevBookable.length > 0 && currBookable.length === 0) {
    events.push({
      type: "BOOKING_CLOSED",
      message: "No bookable shows right now (sold out, closed or all started)",
      dedupeKey: `booking_closed:${cm.id}:${curr.checkedAt}`,
      notify: false,
    });
  }

  // 2. New showtimes (announced, whether or not bookable yet)
  const newShows = curr.shows.filter((s) => !prevShows.has(s.id));
  const newShowsNotCovered = bookingOpened ? newShows.filter((s) => !s.bookable) : newShows;
  if (newShowsNotCovered.length > 0) {
    const anyBookable = newShowsNotCovered.some((s) => s.bookable);
    events.push({
      type: "NEW_SHOWTIMES",
      message: `${newShowsNotCovered.length} new showtime(s) announced${anyBookable ? "" : " (not bookable yet)"}`,
      shows: newShowsNotCovered,
      dedupeKey: `new_shows:${cm.id}:${hash(newShowsNotCovered.map((s) => s.id))}`,
      notify: true,
    });
  }

  if (!bookingOpened) {
    // 3. Dates that became bookable
    const prevDates = new Set(prevBookable.map((s) => s.date));
    const newDates = uniq(currBookable.map((s) => s.date)).filter((d) => !prevDates.has(d));
    if (newDates.length > 0) {
      const shows = currBookable.filter((s) => newDates.includes(s.date));
      events.push({
        type: "NEW_DATES",
        message: `Newly bookable date(s): ${newDates.join(", ")}`,
        shows,
        data: { dates: newDates },
        dedupeKey: `new_dates:${cm.id}:${newDates.sort().join(",")}`,
        notify: true,
      });
    }

    // 4. Additional branches
    const prevVenues = new Set([...prevShows.values()].map((s) => s.venueId));
    const newVenueIds = uniq(curr.shows.map((s) => s.venueId)).filter((v) => !prevVenues.has(v));
    if (newVenueIds.length > 0 && prevVenues.size > 0) {
      const shows = curr.shows.filter((s) => newVenueIds.includes(s.venueId));
      events.push({
        type: "NEW_BRANCHES",
        message: `Additional branch(es) now showing it: ${uniq(shows.map((s) => s.venueName)).join(", ")}`,
        shows,
        dedupeKey: `new_branches:${cm.id}:${newVenueIds.sort().join(",")}`,
        notify: true,
      });
    }

    // 5. Existing shows that became bookable again (e.g. seats released, sales opened)
    const again = currBookable.filter((s) => prevShows.has(s.id) && !prevShows.get(s.id)!.bookable);
    if (again.length > 0) {
      events.push({
        type: "SHOWS_AVAILABLE_AGAIN",
        message: `${again.length} show(s) became bookable`,
        shows: again,
        dedupeKey: `available:${cm.id}:${hash(again.map((s) => s.id))}:${curr.checkedAt}`,
        notify: true,
      });
    }
  }

  // 6. Informational (history only)
  const soldOut = [...currShows.values()].filter(
    (s) => prevShows.get(s.id)?.bookable && !s.bookable && s.availableSeats === 0,
  );
  if (soldOut.length > 0) {
    events.push({
      type: "SHOWS_SOLD_OUT",
      message: `${soldOut.length} show(s) sold out`,
      shows: soldOut,
      dedupeKey: `sold_out:${hash(soldOut.map((s) => s.id))}:${curr.checkedAt}`,
      notify: false,
    });
  }
  const now = Date.parse(curr.checkedAt);
  const vanished = [...prevShows.values()].filter((s) => !currShows.has(s.id) && Date.parse(s.startsAt) > now);
  if (vanished.length > 0) {
    events.push({
      type: "SHOWS_CANCELLED",
      message: `${vanished.length} previously listed show(s) were removed or cancelled`,
      shows: vanished,
      dedupeKey: `cancelled:${hash(vanished.map((s) => s.id))}`,
      notify: false,
    });
  }
  return events;
}

function pick(m: NonNullable<Snapshot["movie"]>) {
  return { classification: m.classification, bdReleaseMode: m.bdReleaseMode, isNowShowing: m.isNowShowing };
}

export function humanStatus(classification: string, isNowShowing: boolean): string {
  if (isNowShowing) return "Now Showing";
  if (/coming/i.test(classification)) return "Coming Soon";
  if (/released/i.test(classification)) return "Released";
  return classification;
}

export function summarize(s: Snapshot): string {
  if (!s.movie) return "Film not listed on Star Cineplex yet";
  const b = s.shows.filter((x) => x.bookable).length;
  if (b > 0) return `${b} bookable show(s) at ${uniq(s.shows.filter((x) => x.bookable).map((x) => x.venueName)).length} branch(es)`;
  if (s.shows.length > 0) return `${s.shows.length} showtime(s) announced, none bookable yet`;
  return `Listed (${humanStatus(s.movie.classification, s.movie.isNowShowing)}), no showtimes yet`;
}

export type { ShowInfo };

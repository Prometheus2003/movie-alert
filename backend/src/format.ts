import { config } from "./config.js";
import { humanStatus } from "./diff.js";
import { esc } from "./telegram.js";
import type { ChangeEvent, MovieInfo, PageVerification, ShowInfo } from "./types.js";

const MAX_LEN = 3900; // Telegram hard limit is 4096

export function fmtTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const ampm = h >= 12 ? "PM" : "AM";
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${ampm}`;
}
export function fmtDate(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

/** Group shows: branch → date → list, rendered compactly. */
export function showsBlock(shows: ShowInfo[], maxLen = 2600): string {
  const byVenue = new Map<string, ShowInfo[]>();
  for (const s of shows) byVenue.set(s.venueName, [...(byVenue.get(s.venueName) ?? []), s]);
  const lines: string[] = [];
  let omitted = 0;
  for (const [venue, list] of byVenue) {
    const block: string[] = [`🏢 <b>Cinema: ${esc(venue)}</b>`];
    const byDate = new Map<string, ShowInfo[]>();
    for (const s of list) byDate.set(s.date, [...(byDate.get(s.date) ?? []), s]);
    for (const [date, ds] of byDate) {
      const times = ds
        .map((s) => {
          const seats = s.availableSeats !== null ? `, ${s.availableSeats} seats` : "";
          const label = `${fmtTime(s.time)} ${s.format ?? ""}`.trim();
          return s.bookable ? `<a href="${s.bookingUrl}">${esc(label)}</a>${seats}` : `${esc(label)} (${esc(s.status)})`;
        })
        .join(" · ");
      block.push(`   📅 ${fmtDate(date)}: ${times}`);
    }
    const chunk = block.join("\n");
    if (lines.join("\n").length + chunk.length > maxLen) {
      omitted += list.length;
      continue;
    }
    lines.push(chunk);
  }
  if (omitted) lines.push(`…and ${omitted} more show(s). See the website for the full list.`);
  return lines.join("\n");
}

function verificationLine(page: PageVerification | null): string {
  if (!page) return "✅ Source: official Star Cineplex showtime data";
  if (page.ok && page.structureOk && (page.showtimeButtons.length > 0 || page.pickShowtimeCta))
    return "✅ Verified on the official Star Cineplex movie page";
  if (page.ok && page.bookingsClosedNotice)
    return "⚠️ Official showtime data says Selling, but the movie page still shows “Bookings open closer to release”. Try the link anyway.";
  return "✅ Source: official Star Cineplex showtime data (page check unavailable)";
}

export interface RenderedMessage {
  text: string;
  button?: { text: string; url: string };
}

export function renderEvent(ev: ChangeEvent, movie: MovieInfo | null, page: PageVerification | null): RenderedMessage {
  const title = esc(movie?.title ?? (typeof ev.data?.title === "string" ? ev.data.title : config.movieTitle));
  const movieUrl = movie?.pageUrl ?? `${config.siteUrl}/movies`;
  const shows = ev.shows ?? [];
  const firstBookable = shows.find((s) => s.bookable);
  const bookBtn = firstBookable
    ? { text: "🎟️ Book now on Star Cineplex", url: shows.length === 1 ? firstBookable.bookingUrl : movieUrl }
    : { text: "Open on Star Cineplex", url: movieUrl };
  let text: string;

  switch (ev.type) {
    case "BOOKING_OPEN": {
      const first = shows[0];
      text = [
        `🎬 <b>MOVIE ALERT: ${title.toUpperCase()}</b>`,
        `🔥 <b>Booking is now OPEN!</b> ${title.toUpperCase()} TICKETS ARE LIVE!`,
        ``,
        first
          ? `Cinema: <b>${esc(first.venueName)}</b>\nDate: <b>${fmtDate(first.date)}</b>\nShowtime: <b>${fmtTime(first.time)}</b> ${esc(first.format ?? "")}\nAvailability: <b>Booking Open</b>${first.availableSeats !== null ? ` (${first.availableSeats} seats)` : ""}`
          : "",
        ``,
        `🎟️ <b>BOOK YOUR TICKETS:</b>`,
        first ? first.bookingUrl : movieUrl,
        ``,
        `<b>All bookable shows (${shows.length}):</b>`,
        showsBlock(shows, 2000),
        ``,
        `⚡ Open the website and book before seats sell out!`,
        verificationLine(page),
      ].join("\n");
      return { text: clip(text), button: { text: "🎟️ Book now", url: first?.bookingUrl ?? movieUrl } };
    }
    case "NEW_MOVIE_ADDED": {
      const st = movie ? humanStatus(movie.classification, movie.isNowShowing) : "Listed";
      text = [
        `🚨 <b>NEW MOVIE ADDED!</b>`,
        `<b>${title}</b> is now listed on Star Cineplex.`,
        `Status: ${esc(st === "Coming Soon" ? "Upcoming" : st)}`,
        movie?.localReleaseDate ? `Release (BD): ${fmtDate(movie.localReleaseDate)}` : "",
        `Booking: ${movie?.isNowShowing ? "check the website" : "Not Open Yet"}`,
        ``,
        `Add it to your watchlist to get an alert when tickets become available.`,
        `🔗 ${movieUrl}`,
      ]
        .filter((l, i, a) => l !== "" || a[i - 1] !== "")
        .join("\n");
      return { text: clip(text), button: { text: "Open on Star Cineplex", url: movieUrl } };
    }
    case "WATCH_ADDED": {
      const d = ev.data ?? {};
      const listed = Boolean(movie);
      text = [
        `🎬 <b>MOVIE ALERT: ${title.toUpperCase()}</b>`,
        `👀 Now monitoring this film.`,
        listed ? `Status: <b>${esc(humanStatus(movie!.classification, movie!.isNowShowing))}</b>` : `Not listed on Star Cineplex yet. You'll be alerted when it appears.`,
        listed
          ? Number(d.bookableCount)
            ? `Booking: <b>OPEN</b> (${Number(d.bookableCount)} bookable shows)`
            : Number(d.showCount)
              ? `Booking: ${Number(d.showCount)} showtime(s) published, not bookable yet`
              : `Booking: Not open yet`
          : "",
        listed ? `🔗 ${movieUrl}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      return { text: clip(text), button: listed ? { text: "Open on Star Cineplex", url: movieUrl } : undefined };
    }
    case "RELEASE_DATE_ANNOUNCED":
      text = [`📆 <b>Release date update for ${title}</b>`, esc(ev.message), `🔗 ${movieUrl}`].join("\n");
      break;
    case "NEW_SHOWTIMES":
      text = [
        `🆕 <b>New showtimes for ${title}!</b>`,
        ``,
        showsBlock(shows),
        ``,
        shows.some((s) => s.bookable) ? `🎟️ Tap a time above to open its seat page.` : `⏳ Not bookable yet; you'll be alerted when booking opens.`,
        `🔗 ${movieUrl}`,
      ].join("\n");
      break;
    case "NEW_DATES":
      text = [
        `📅 <b>New dates are bookable for ${title}</b>`,
        esc(((ev.data?.dates as string[]) ?? []).map(fmtDate).join(", ")),
        ``,
        showsBlock(shows),
        ``,
        `🔗 ${movieUrl}`,
      ].join("\n");
      break;
    case "NEW_BRANCHES":
      text = [`🏢 <b>More branches are showing ${title}</b>`, ``, showsBlock(shows), ``, `🔗 ${movieUrl}`].join("\n");
      break;
    case "SHOWS_AVAILABLE_AGAIN":
      text = [`🟢 <b>Seats available for ${title}</b>`, `These shows became bookable:`, ``, showsBlock(shows), ``, `🔗 ${movieUrl}`].join("\n");
      break;
    case "MOVIE_LISTED":
      text = [
        `👀 <b>${title} is on Star Cineplex</b>`,
        `Status: <b>${movie ? humanStatus(movie.classification, movie.isNowShowing) : "listed"}</b>`,
        movie?.localReleaseDate ? `Bangladesh release (per site): ${fmtDate(movie.localReleaseDate)}` : "",
        Number(ev.data?.bookableCount)
          ? `Tickets: <b>on sale</b> (${Number(ev.data?.bookableCount)} bookable shows; details in the next message)`
          : Number(ev.data?.showCount)
            ? `Tickets: ${Number(ev.data?.showCount)} showtime(s) published, not bookable yet`
            : `Tickets: not on sale yet. You'll get an alert the moment booking opens.`,
        `🔗 ${movieUrl}`,
      ]
        .filter(Boolean)
        .join("\n");
      break;
    case "MOVIE_STATUS_CHANGED":
      text = [`🔔 <b>${title}: listing updated</b>`, esc(ev.message), `🔗 ${movieUrl}`].join("\n");
      break;
    case "MOVIE_REMOVED":
      text = [`⚠️ <b>${title} disappeared from Star Cineplex listings</b>`, `It may be temporary. Monitoring continues.`].join("\n");
      break;
    case "PAGE_SHOWS_SHOWTIMES":
      text = [
        `🔵 <b>Showtimes appeared on the ${title} page</b>`,
        `The data API is unreachable, but the official movie page now lists showtimes:`,
        esc(page?.showtimeButtons.slice(0, 15).join("\n") ?? ""),
        ``,
        `🔗 ${movieUrl}`,
      ].join("\n");
      break;
    default:
      text = `${title}: ${esc(ev.message)}`;
  }
  // Every per-movie alert names its film on the first line.
  return { text: clip(`🎬 <b>MOVIE ALERT: ${title.toUpperCase()}</b>\n${text}`), button: bookBtn };
}

function clip(s: string): string {
  return s.length <= MAX_LEN ? s : s.slice(0, MAX_LEN - 20) + "\n…(truncated)";
}

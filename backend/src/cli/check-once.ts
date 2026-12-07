/** Run one check from the command line and print what the monitor sees (no scheduler). */
import { fetchApiSnapshot } from "../sources/starApi.js";
import { verifyMoviePage, closeBrowser } from "../sources/pageVerifier.js";
import { summarize } from "../diff.js";
import { fmtDate, fmtTime } from "../format.js";

const snap = await fetchApiSnapshot();
console.log("Movie:", snap.movie ? `${snap.movie.title} [${snap.movie.classification}] ${snap.movie.pageUrl}` : "not listed");
console.log("BD release:", snap.movie?.localReleaseDate ?? "-");
console.log("Summary:", summarize(snap));
for (const s of snap.shows.slice(0, 30)) {
  console.log(
    `  ${s.bookable ? "BOOKABLE" : s.status.padEnd(8)} ${s.venueName} | ${fmtDate(s.date)} ${fmtTime(s.time)} ${s.format ?? ""} | seats ${s.availableSeats}/${s.totalSeats} | ${s.bookingUrl}`,
  );
}
if (process.argv.includes("--page") && snap.movie) {
  const page = await verifyMoviePage(snap.movie.slug);
  console.log("Page check:", JSON.stringify(page, null, 2));
  await closeBrowser();
}

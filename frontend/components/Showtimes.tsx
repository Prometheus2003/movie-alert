"use client";
import { AnimatePresence, motion } from "framer-motion";
import { useMemo, useState } from "react";
import { fmtDate, fmtTime, type Branch, type Preferences, type Show } from "@/lib/api";

const WINDOWS: Record<string, [number, number]> = {
  morning: [0, 720],
  afternoon: [720, 1020],
  evening: [1020, 1260],
  night: [1260, 1440],
};
function isPreferred(s: Show, p: Preferences) {
  if (p.branches.length && !p.branches.includes(s.venueId)) return false;
  if (p.timeWindows.length) {
    const [h, m] = s.time.split(":").map(Number);
    const t = h * 60 + m;
    if (!p.timeWindows.some((w) => WINDOWS[w] && t >= WINDOWS[w][0] && t < WINDOWS[w][1])) return false;
  }
  return true;
}

export function Showtimes({
  shows,
  branches,
  prefs,
  movieUrl,
  hasData,
}: {
  shows: Show[];
  branches: Branch[];
  prefs: Preferences;
  movieUrl: string;
  hasData: boolean;
}) {
  const dates = useMemo(() => Array.from(new Set(shows.map((s) => s.date))).sort(), [shows]);
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked && dates.includes(picked) ? picked : dates[0];
  const prefsActive = prefs.branches.length > 0 || prefs.timeWindows.length > 0;

  const byVenue = useMemo(() => {
    const m = new Map<string, Show[]>();
    for (const s of shows.filter((x) => x.date === date)) m.set(s.venueId, [...(m.get(s.venueId) ?? []), s]);
    return m;
  }, [shows, date]);

  const venuesWithShows = new Set(shows.map((s) => s.venueId));

  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="label">Verified on starcineplex.com</div>
          <h2 className="card-title">Dates &amp; Showtimes</h2>
        </div>
        <a href={movieUrl} target="_blank" rel="noreferrer" className="btn-ghost text-xs">
          Official movie page ↗
        </a>
      </div>

      {!hasData ? (
        <p className="text-sm text-zinc-400">No successful check yet. Data appears after the first check completes.</p>
      ) : shows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line p-6 text-center">
          <div className="text-3xl">🎞️</div>
          <p className="mt-2 font-medium text-zinc-200">No showtimes published yet</p>
          <p className="mt-1 text-sm text-zinc-400">
            Star Cineplex hasn&apos;t opened bookings. Nothing is shown here until it appears on the official site.
          </p>
        </div>
      ) : (
        <>
          <div className="scrollbar-thin -mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1">
            {dates.map((d) => {
              const bookable = shows.some((s) => s.date === d && s.bookable);
              return (
                <button
                  key={d}
                  onClick={() => setPicked(d)}
                  className={`chip shrink-0 ${d === date ? "border-gold bg-gold/15 text-gold-soft" : "border-line bg-white/5 text-zinc-300 hover:bg-white/10"}`}
                >
                  {fmtDate(d)}
                  <span className={`h-1.5 w-1.5 rounded-full ${bookable ? "bg-emerald-400" : "bg-zinc-500"}`} />
                </button>
              );
            })}
          </div>
          <div className="space-y-3">
            <AnimatePresence mode="popLayout">
              {[...byVenue.entries()].map(([venueId, list]) => (
                <motion.div
                  key={`${date}-${venueId}`}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="rounded-xl border border-line bg-black/20 p-4"
                >
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="font-semibold text-zinc-100">🏢 {list[0].venueName}</div>
                    <div className="text-xs text-zinc-500">{list.length} show(s)</div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {list.map((s) => {
                      const pref = prefsActive && isPreferred(s, prefs);
                      const inner = (
                        <>
                          <span className="font-semibold">{fmtTime(s.time)}</span>
                          {s.format && <span className="rounded bg-white/10 px-1 text-[10px]">{s.format}</span>}
                          {s.hallName && <span className="text-[11px] text-zinc-400">{s.hallName}</span>}
                          <span className="text-[11px] text-zinc-400">
                            {s.bookable ? `${s.availableSeats ?? "?"} seats` : s.availableSeats === 0 ? "Sold out" : s.status}
                          </span>
                          {s.minPriceBdt ? <span className="text-[11px] text-zinc-500">৳{s.minPriceBdt}+</span> : null}
                          {pref && <span title="Matches your preferences">⭐</span>}
                        </>
                      );
                      return s.bookable ? (
                        <a
                          key={s.id}
                          href={s.bookingUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="chip border-emerald-400/40 bg-emerald-400/10 text-emerald-100 hover:bg-emerald-400/20"
                        >
                          {inner} <span aria-hidden>↗</span>
                        </a>
                      ) : (
                        <span key={s.id} className="chip cursor-default border-line bg-white/5 text-zinc-400">
                          {inner}
                        </span>
                      );
                    })}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </>
      )}

      {branches.length > 0 && (
        <div className="mt-6">
          <div className="label mb-2">Star Cineplex branches</div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {branches.map((b) => (
              <div key={b.id} className="flex items-start gap-2 rounded-lg border border-line bg-white/[0.02] px-3 py-2 text-sm">
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${venuesWithShows.has(b.id) ? "bg-emerald-400" : "bg-zinc-600"}`} />
                <div>
                  <div className="text-zinc-200">{b.name}</div>
                  <div className="text-xs text-zinc-500">{venuesWithShows.has(b.id) ? "Has showtimes" : "No shows yet"}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

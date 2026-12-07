"use client";
import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import { apiGet, fmtDate, fmtDateTime, listingLabel, stripHtml, timeAgo, type Movie, type MovieCard, type NotificationPrefs, type Show, type WatchDetail } from "@/lib/api";
import type { Ctx } from "@/lib/ctx";
import { addToWatchlist } from "./DiscoverView";
import { PrefToggles } from "./PrefToggles";
import { Poster } from "./Poster";
import { Showtimes } from "./Showtimes";
import { JobBadge } from "./StatusBadge";
import { bookingText, patchWatch, removeWatch } from "./WatchlistView";

type MovieDetail = { movie: MovieCard; shows: Show[] | null; showsSource: string; showsError: string | null };
type HistTab = "changes" | "alerts" | "showtimes" | "checks";

export function MovieModal({ ctx, watchId, movieId, onClose }: { ctx: Ctx; watchId?: number; movieId?: number; onClose: () => void }) {
  const [watch, setWatch] = useState<WatchDetail | null>(null);
  const [detail, setDetail] = useState<MovieDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [hist, setHist] = useState<HistTab>("changes");
  const [busy, setBusy] = useState(false);
  // Moving from "movie" to "watch" mode after adding it.
  const [wid, setWid] = useState<number | undefined>(watchId);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  // Keep the detail fresh while it's open (state polling bumps lastCheck).
  const lastCheckId = ctx.state.lastCheck?.id;
  useEffect(() => {
    setErr(null);
    if (wid)
      apiGet<WatchDetail>(`/api/watchlist/${wid}`)
        .then((d) => {
          setWatch(d);
          setPrefs((p) => p ?? d.prefs);
        })
        .catch((e) => setErr((e as Error).message));
    else if (movieId) apiGet<MovieDetail>(`/api/movies/${movieId}`).then(setDetail).catch((e) => setErr((e as Error).message));
  }, [wid, movieId, ctx.refreshKey, lastCheckId]);

  const movie: Movie | null = watch ? watch.movie : detail?.movie ?? null;
  const title = movie?.title ?? watch?.requestedTitle ?? "…";
  const shows = watch ? watch.shows : detail?.shows ?? [];
  const prefsDirty = watch && prefs && JSON.stringify(prefs) !== JSON.stringify(watch.prefs);

  return (
    <motion.div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/70 p-3 backdrop-blur-sm sm:p-8"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        initial={{ y: 30, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 20, opacity: 0 }}
        className="relative mx-auto max-w-5xl overflow-hidden rounded-2xl border border-line bg-[#0c0c13] shadow-2xl"
      >
        {movie?.bannerUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={movie.bannerUrl} alt="" className="absolute inset-x-0 top-0 h-56 w-full object-cover opacity-25 [mask-image:linear-gradient(to_bottom,black,transparent)]" />
        )}
        <button onClick={onClose} className="absolute right-3 top-3 z-10 grid h-9 w-9 place-items-center rounded-full bg-black/50 text-lg hover:bg-black/80" aria-label="Close">
          ✕
        </button>

        <div className="relative p-5 sm:p-8">
          {err && <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</div>}
          {!watch && !detail && !err && <div className="animate-pulse text-zinc-500">Loading…</div>}

          {(watch || detail) && (
            <div className="grid gap-6 md:grid-cols-[200px_1fr]">
              <div className="mx-auto w-full max-w-[200px]">
                <Poster title={title} posterUrl={movie?.posterUrl} />
              </div>
              <div>
                <div className="label mb-1">{listingLabel(movie)}{movie?.certificate ? ` · ${movie.certificate}` : ""}</div>
                <h2 className="font-display text-5xl leading-[0.9] tracking-wide">{title}</h2>
                {movie?.titleBn && <div className="mt-1 text-zinc-400">{movie.titleBn}</div>}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {watch ? <JobBadge status={watch.job.status} /> : <span className="rounded-lg border border-line px-2 py-0.5 text-xs text-zinc-400">Not on your watchlist</span>}
                  {watch && <span className={`text-sm ${bookingText(watch).tone}`}>Booking: {bookingText(watch).text}</span>}
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <Meta label="BD release" value={movie?.localReleaseDate ? fmtDate(movie.localReleaseDate) : movie?.releaseDate ? fmtDate(movie.releaseDate) : "—"} />
                  <Meta label="Formats" value={movie?.formats?.join(" / ") || "—"} />
                  <Meta label="Runtime" value={movie?.durationMinutes ? `${movie.durationMinutes} min` : "—"} />
                  <Meta label="Genre" value={movie?.genres?.slice(0, 3).join(", ") || "—"} />
                </dl>
                {movie?.synopsis && <p className="mt-4 line-clamp-4 text-sm leading-relaxed text-zinc-400">{movie.synopsis}</p>}
                {watch && (
                  <div className="mt-3 text-xs text-zinc-500">
                    Last checked {timeAgo(watch.job.lastCheckedAt, ctx.now)} · {watch.job.summary ?? "no data yet"}
                    {watch.job.status === "error" && watch.job.lastError && <div className="text-red-300">Last error: {watch.job.lastError}</div>}
                  </div>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  {movie && (
                    <a className="btn-primary" href={movie.pageUrl} target="_blank" rel="noreferrer">
                      Star Cineplex page ↗
                    </a>
                  )}
                  {movie?.trailerUrl && (
                    <a className="btn-ghost" href={movie.trailerUrl} target="_blank" rel="noreferrer">
                      ▶ Trailer
                    </a>
                  )}
                  {!watch && detail && (
                    <button
                      className="btn-primary"
                      disabled={ctx.locked || busy}
                      onClick={async () => {
                        setBusy(true);
                        const r = await addToWatchlist(ctx, { movieId: detail.movie.rowId });
                        if (r) setWid(r.item.id);
                        setBusy(false);
                      }}
                    >
                      ⭐ Add to watchlist
                    </button>
                  )}
                  {watch && (
                    <>
                      <button
                        className="btn-ghost"
                        disabled={ctx.locked || busy}
                        onClick={async () => {
                          setBusy(true);
                          await patchWatch(ctx, watch.id, { paused: !watch.paused }, watch.paused ? "Monitoring resumed" : "Monitoring paused");
                          setBusy(false);
                        }}
                      >
                        {watch.paused ? "▶ Resume" : "⏸ Pause"}
                      </button>
                      <button
                        className="btn text-red-300 hover:bg-red-500/10"
                        disabled={ctx.locked || busy}
                        onClick={async () => {
                          setBusy(true);
                          if (await removeWatch(ctx, watch)) onClose();
                          setBusy(false);
                        }}
                      >
                        Remove
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {(watch || detail) && (
            <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_320px]">
              <div className="space-y-6">
                {movie ? (
                  <>
                    {detail?.showsError && <div className="text-xs text-red-300">Couldn&apos;t load showtimes right now: {detail.showsError}</div>}
                    <Showtimes shows={shows ?? []} branches={ctx.state.branches} prefs={ctx.state.preferences} movieUrl={movie.pageUrl} hasData={!!shows} />
                  </>
                ) : (
                  <div className="card p-6 text-sm text-zinc-400">
                    🔎 Not on Star Cineplex yet. Every check compares new listings with “{watch?.requestedTitle}”, and you&apos;ll get an alert when it appears.
                  </div>
                )}
                {watch && <HistoryTabs watch={watch} tab={hist} setTab={setHist} now={ctx.now} />}
              </div>
              {watch && prefs && (
                <section className="card h-fit p-4">
                  <div className="label">This movie only</div>
                  <h3 className="card-title mb-3 text-xl">Notify me when…</h3>
                  <PrefToggles prefs={prefs} onChange={setPrefs} disabled={ctx.locked || busy} />
                  <button
                    className="btn-primary mt-3 w-full"
                    disabled={ctx.locked || busy || !prefsDirty}
                    onClick={async () => {
                      setBusy(true);
                      await patchWatch(ctx, watch.id, { prefs }, "Notification settings saved");
                      setBusy(false);
                    }}
                  >
                    {prefsDirty ? "Save" : "Saved"}
                  </button>
                  <p className="mt-2 text-[11px] text-zinc-500">Branch and showtime filters in Settings apply to every movie.</p>
                </section>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

const CHANGE_LABEL: Record<string, string> = {
  added: "➕ Show added",
  became_bookable: "🟢 Became bookable",
  became_unbookable: "⚪ No longer bookable",
  status_changed: "🔁 Status changed",
  removed_or_started: "➖ Removed / started",
};

function HistoryTabs({ watch, tab, setTab, now }: { watch: WatchDetail; tab: HistTab; setTab: (t: HistTab) => void; now: number }) {
  const tabs: [HistTab, string, number][] = [
    ["changes", "Changes", watch.events.length],
    ["alerts", "Alerts sent", watch.notifications.length],
    ["showtimes", "Showtime history", watch.showtimeHistory.length],
    ["checks", "Checks", watch.checks.length],
  ];
  const showById = new Map(watch.shows.map((s) => [s.id, s]));
  return (
    <section className="card p-4">
      <div className="mb-3 flex flex-wrap gap-2">
        {tabs.map(([id, label, n]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`chip text-xs ${tab === id ? "border-crimson bg-crimson/20 text-white" : "border-line bg-white/5 text-zinc-400 hover:bg-white/10"}`}
          >
            {label} <span className="opacity-60">{n}</span>
          </button>
        ))}
      </div>
      <div className="scrollbar-thin max-h-80 space-y-2 overflow-auto text-sm">
        {tab === "changes" &&
          (watch.events.length ? (
            watch.events.map((e) => (
              <Row key={e.id} left={e.message} right={timeAgo(e.created_at, now)} title={fmtDateTime(e.created_at)} />
            ))
          ) : (
            <Empty />
          ))}
        {tab === "alerts" &&
          (watch.notifications.length ? (
            watch.notifications.map((n) => (
              <div key={n.id} className="rounded-lg border border-line bg-black/20 px-3 py-2">
                <div className="flex justify-between text-xs text-zinc-500">
                  <span className="font-mono">{n.type}</span>
                  <span>
                    {n.status} · {fmtDateTime(n.sent_at ?? n.created_at)}
                  </span>
                </div>
                <pre className="mt-1 whitespace-pre-wrap font-sans text-[13px] leading-relaxed text-zinc-300">{stripHtml(n.text)}</pre>
              </div>
            ))
          ) : (
            <Empty />
          ))}
        {tab === "showtimes" &&
          (watch.showtimeHistory.length ? (
            watch.showtimeHistory.map((h) => {
              const s = showById.get(h.show_id);
              return (
                <Row
                  key={h.id}
                  left={`${CHANGE_LABEL[h.change] ?? h.change}${s ? ` · ${s.venueName}, ${fmtDate(s.date)} ${s.time}` : ""}${h.available_seats !== null ? ` · ${h.available_seats} seats` : ""}`}
                  right={timeAgo(h.recorded_at, now)}
                  title={fmtDateTime(h.recorded_at)}
                />
              );
            })
          ) : (
            <Empty />
          ))}
        {tab === "checks" &&
          (watch.checks.length ? (
            watch.checks.map((c) => (
              <Row key={c.id} left={`${c.ok ? "✅" : "❌"} ${c.summary ?? c.error ?? ""}`} right={c.created_at ? timeAgo(c.created_at, now) : ""} title={c.error ?? undefined} />
            ))
          ) : (
            <Empty />
          ))}
      </div>
    </section>
  );
}
const Empty = () => <div className="text-zinc-500">Nothing yet.</div>;
function Row({ left, right, title }: { left: string; right: string; title?: string }) {
  return (
    <div className="flex justify-between gap-3 rounded-lg border border-line bg-black/20 px-3 py-2" title={title}>
      <span className="text-zinc-200">{left}</span>
      <span className="shrink-0 text-xs text-zinc-500">{right}</span>
    </div>
  );
}
function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="label">{label}</dt>
      <dd className="mt-0.5 font-medium text-zinc-200">{value}</dd>
    </div>
  );
}

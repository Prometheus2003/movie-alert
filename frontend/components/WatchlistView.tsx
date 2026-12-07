"use client";
import { AnimatePresence, motion } from "framer-motion";
import { useState } from "react";
import { apiDelete, apiPatch, fmtDate, fmtTime, listingLabel, timeAgo, type NotificationPrefs, type WatchItem } from "@/lib/api";
import type { Ctx } from "@/lib/ctx";
import { Switch } from "./PrefToggles";
import { Poster } from "./Poster";
import { JobBadge } from "./StatusBadge";

export async function patchWatch(ctx: Ctx, id: number, body: { prefs?: Partial<NotificationPrefs>; paused?: boolean }, okMsg?: string) {
  try {
    await apiPatch(`/api/watchlist/${id}`, ctx.token, body);
    if (okMsg) ctx.toast(okMsg, "ok");
    ctx.refresh();
    return true;
  } catch (e) {
    ctx.toast((e as Error).message, "err");
    return false;
  }
}
export async function removeWatch(ctx: Ctx, w: WatchItem) {
  const name = w.movie?.title ?? w.requestedTitle;
  if (!window.confirm(`Stop monitoring “${name}”? Its alert history is kept.`)) return false;
  try {
    await apiDelete(`/api/watchlist/${w.id}`, ctx.token);
    ctx.toast(`Stopped monitoring ${name}`, "ok");
    ctx.refresh();
    return true;
  } catch (e) {
    ctx.toast((e as Error).message, "err");
    return false;
  }
}

export function bookingText(w: WatchItem) {
  if (w.job.status === "error") return { text: "Unknown (check failing)", tone: "text-red-300" };
  if (w.job.status === "pending") return { text: "Waiting for first check", tone: "text-zinc-400" };
  if (!w.movie) return { text: "Not listed yet", tone: "text-yellow-300" };
  if (w.job.bookableCount) return { text: `OPEN · ${w.job.bookableCount} bookable show(s)`, tone: "text-emerald-300" };
  if (w.job.showCount) return { text: "Showtimes up, not bookable yet", tone: "text-sky-300" };
  return { text: "Not open yet", tone: "text-yellow-300" };
}

export function WatchlistView({ ctx }: { ctx: Ctx }) {
  const { state } = ctx;
  const [busy, setBusy] = useState<number | null>(null);

  if (state.watchlist.length === 0)
    return (
      <div className="card p-10 text-center">
        <div className="text-4xl">⭐</div>
        <p className="mt-2 font-semibold">Your watchlist is empty</p>
        <p className="mt-1 text-sm text-zinc-400">Add films from Discover, or monitor a title before Star Cineplex lists it.</p>
        <button className="btn-primary mt-4" onClick={() => ctx.go("discover")}>
          Discover movies
        </button>
      </div>
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-zinc-400">
        <span>
          {state.watchlist.length} of {state.settings.maxWatchlist} movies monitored · checked together every {Math.round(state.runtime.intervalSeconds / 60)} min
        </span>
        <button className="btn-ghost text-xs" onClick={() => ctx.go("discover")}>
          + Add movie
        </button>
      </div>
      <AnimatePresence initial={false}>
        {state.watchlist.map((w) => {
          const title = w.movie?.title ?? w.requestedTitle;
          const b = bookingText(w);
          return (
            <motion.div
              key={w.id}
              layout
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: -30 }}
              className={`card flex flex-col gap-4 p-4 sm:flex-row ${w.job.status === "tickets_available" ? "border-emerald-400/40 shadow-glow-green" : ""}`}
            >
              <button className="w-24 shrink-0 self-start" onClick={() => ctx.openWatch(w.id)}>
                <Poster title={title} posterUrl={w.movie?.posterUrl} />
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button className="text-left font-display text-3xl leading-none tracking-wide hover:text-gold-soft" onClick={() => ctx.openWatch(w.id)}>
                    {title}
                  </button>
                  <JobBadge status={w.job.status} />
                </div>
                {!w.movie && <div className="mt-1 text-xs text-zinc-500">Watching for a listing that matches “{w.requestedTitle}”</div>}
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm md:grid-cols-4">
                  <Item label="Listing" value={listingLabel(w.movie)} />
                  <Item label="BD release" value={w.movie?.localReleaseDate ? fmtDate(w.movie.localReleaseDate) : w.movie?.releaseDate ? fmtDate(w.movie.releaseDate) : "—"} />
                  <Item label="Booking" value={b.text} tone={b.tone} />
                  <Item label="Last checked" value={timeAgo(w.job.lastCheckedAt, ctx.now)} />
                </dl>
                {w.nextBookable && (
                  <a href={w.nextBookable.bookingUrl} target="_blank" rel="noreferrer" className="chip mt-3 border-emerald-400/40 bg-emerald-400/10 text-emerald-100 hover:bg-emerald-400/20">
                    🎟️ Next: {w.nextBookable.venueName} · {fmtDate(w.nextBookable.date)} {fmtTime(w.nextBookable.time)} ↗
                  </a>
                )}
                {w.job.status === "error" && w.job.lastError && (
                  <div className="mt-2 text-xs text-red-300">
                    {w.job.consecutiveFailures} failed check(s): {w.job.lastError}. Availability unknown, not assumed unavailable.
                  </div>
                )}
              </div>
              <div className="flex shrink-0 flex-row flex-wrap items-center gap-2 sm:w-44 sm:flex-col sm:items-stretch">
                <label className="flex items-center justify-between gap-2 rounded-lg border border-line bg-black/20 px-3 py-2 text-xs">
                  Alerts
                  <Switch
                    on={w.prefs.enabled}
                    label="Alerts for this movie"
                    disabled={ctx.locked || busy === w.id}
                    onChange={async (v) => {
                      setBusy(w.id);
                      await patchWatch(ctx, w.id, { prefs: { enabled: v } }, v ? `Alerts on for ${title}` : `Alerts muted for ${title}`);
                      setBusy(null);
                    }}
                  />
                </label>
                <button className="btn-ghost py-1.5 text-xs" onClick={() => ctx.openWatch(w.id)}>
                  Details &amp; settings
                </button>
                <button
                  className="btn-ghost py-1.5 text-xs"
                  disabled={ctx.locked || busy === w.id}
                  onClick={async () => {
                    setBusy(w.id);
                    await patchWatch(ctx, w.id, { paused: !w.paused }, w.paused ? `Resumed ${title}` : `Paused ${title}`);
                    setBusy(null);
                  }}
                >
                  {w.paused ? "▶ Resume" : "⏸ Pause"}
                </button>
                <button
                  className="btn py-1.5 text-xs text-red-300 hover:bg-red-500/10"
                  disabled={ctx.locked || busy === w.id}
                  onClick={async () => {
                    setBusy(w.id);
                    await removeWatch(ctx, w);
                    setBusy(null);
                  }}
                >
                  Remove
                </button>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
      {ctx.locked && <p className="text-xs text-zinc-500">Unlock with the admin token in Settings to change the watchlist.</p>}
    </div>
  );
}

function Item({ label, value, tone = "text-zinc-200" }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <dt className="label">{label}</dt>
      <dd className={`mt-0.5 font-medium ${tone}`}>{value}</dd>
    </div>
  );
}

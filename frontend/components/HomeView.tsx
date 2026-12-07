"use client";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { apiGet, fmtDate, fmtDateTime, fmtTime, stripHtml, timeAgo, type EventRow, type NotificationRow } from "@/lib/api";
import type { Ctx } from "@/lib/ctx";
import { Poster } from "./Poster";
import { JobBadge, STATUS_META } from "./StatusBadge";

export function HomeView({ ctx }: { ctx: Ctx }) {
  const { state, now } = ctx;
  const [events, setEvents] = useState<EventRow[]>([]);
  const [notifs, setNotifs] = useState<NotificationRow[]>([]);

  useEffect(() => {
    const load = () => {
      apiGet<EventRow[]>("/api/events?limit=12").then(setEvents).catch(() => {});
      apiGet<NotificationRow[]>("/api/notifications?limit=6").then(setNotifs).catch(() => {});
    };
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [ctx.refreshKey]);

  const live = state.watchlist.filter((w) => w.job.status === "tickets_available");
  const nextIn = state.runtime.nextCheckAt ? Math.max(0, Math.round((Date.parse(state.runtime.nextCheckAt) - now) / 1000)) : null;
  const s = state.stats;

  return (
    <div className="space-y-6">
      <AnimatePresence>
        {live.map((w) => (
          <motion.button
            key={w.id}
            onClick={() => ctx.openWatch(w.id)}
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="block w-full rounded-2xl border border-emerald-400/50 bg-gradient-to-r from-emerald-500/25 via-emerald-400/10 to-transparent p-4 text-left shadow-glow-green"
          >
            <div className="font-display text-2xl tracking-wider text-emerald-200">🎟️ {w.movie?.title ?? w.requestedTitle}: tickets are live</div>
            <div className="text-sm text-emerald-100/80">
              {w.job.bookableCount} bookable show(s)
              {w.nextBookable && ` · next: ${w.nextBookable.venueName}, ${fmtDate(w.nextBookable.date)} ${fmtTime(w.nextBookable.time)}`} · tap for details
            </div>
          </motion.button>
        ))}
      </AnimatePresence>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Movies monitored" value={s.watched} sub={`of ${state.settings.maxWatchlist} max`} onClick={() => ctx.go("watchlist")} />
        <Stat label="Tickets available" value={s.withTickets} tone={s.withTickets ? "text-emerald-300" : ""} sub="watched films bookable now" />
        <Stat label="Waiting / upcoming" value={s.upcoming} tone="text-yellow-300" sub={s.errors ? `${s.errors} with failing checks` : "no failing checks"} />
        <Stat label="On Star Cineplex" value={s.listedMovies} sub={`${s.nowShowing} now showing`} onClick={() => ctx.go("discover")} />
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Info
          label="Monitoring"
          value={`${STATUS_META[state.status].emoji} ${STATUS_META[state.status].label}`}
          sub={state.runtime.running ? "Checking now…" : STATUS_META[state.status].hint}
        />
        <Info label="Last successful check" value={timeAgo(state.lastSuccessfulCheck?.finished_at, now)} sub={state.lastSuccessfulCheck?.summary ?? "—"} />
        <Info
          label="Next check"
          value={!state.monitoringEnabled ? "Paused" : state.runtime.running ? "Running…" : nextIn === null ? "—" : nextIn === 0 ? "Any second" : `in ${Math.floor(nextIn / 60)}:${String(nextIn % 60).padStart(2, "0")}`}
          sub={`Every ${Math.round(state.runtime.intervalSeconds / 60)} min`}
        />
      </div>

      {state.status === "error" && state.lastCheck?.error && (
        <div className="rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-sm">
          <div className="font-semibold text-red-300">🔴 The last {state.runtime.consecutiveFailures} check(s) failed</div>
          <div className="mt-1 text-red-200/80">{state.lastCheck.error}</div>
          <div className="mt-1 text-zinc-400">Availability is unknown. It is not assumed unavailable. Watchlist data is from the last successful check.</div>
        </div>
      )}

      <section className="card p-5">
        <div className="mb-3 flex items-end justify-between">
          <div>
            <div className="label">Your movies</div>
            <h2 className="card-title">Watchlist</h2>
          </div>
          <button className="btn-ghost text-xs" onClick={() => ctx.go("discover")}>
            + Add movies
          </button>
        </div>
        {state.watchlist.length === 0 ? (
          <p className="text-sm text-zinc-400">Nothing on your watchlist yet. Find a film in Discover.</p>
        ) : (
          <div className="scrollbar-thin -mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
            {state.watchlist.map((w) => (
              <button key={w.id} onClick={() => ctx.openWatch(w.id)} className="w-32 shrink-0 text-left">
                <Poster title={w.movie?.title ?? w.requestedTitle} posterUrl={w.movie?.posterUrl} />
                <div className="mt-2 line-clamp-2 text-sm font-semibold leading-tight">{w.movie?.title ?? w.requestedTitle}</div>
                <div className="mt-1">
                  <JobBadge status={w.job.status} />
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card p-5">
          <div className="label">Detected on Star Cineplex</div>
          <h2 className="card-title mb-3">Recent changes</h2>
          <ul className="space-y-2">
            {events.length === 0 && <li className="text-sm text-zinc-500">No changes detected yet.</li>}
            {events.map((e) => (
              <li key={e.id} className="rounded-lg border border-line bg-black/20 px-3 py-2 text-sm">
                <div className="flex justify-between gap-3 text-xs text-zinc-500">
                  <span className="truncate font-semibold text-zinc-300">{e.movie_title ?? "Catalogue"}</span>
                  <span className="shrink-0" title={fmtDateTime(e.created_at)}>{timeAgo(e.created_at, now)}</span>
                </div>
                <div className="mt-0.5 text-zinc-200">{e.message}</div>
              </li>
            ))}
          </ul>
        </section>
        <section className="card p-5">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <div className="label">Telegram</div>
              <h2 className="card-title">Latest notifications</h2>
            </div>
            <button className="btn-ghost text-xs" onClick={() => ctx.go("notifications")}>
              View all
            </button>
          </div>
          <ul className="space-y-2">
            {notifs.length === 0 && <li className="text-sm text-zinc-500">No notifications yet.</li>}
            {notifs.map((n) => (
              <li key={n.id} className="rounded-lg border border-line bg-black/20 px-3 py-2 text-sm">
                <div className="flex justify-between gap-3 text-xs text-zinc-500">
                  <span className="truncate font-semibold text-zinc-300">{n.movie_title ?? n.type}</span>
                  <span className="shrink-0">{n.status} · {timeAgo(n.sent_at ?? n.created_at, now)}</span>
                </div>
                <div className="mt-0.5 line-clamp-2 text-zinc-300">{stripHtml(n.text)}</div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function Stat({ label, value, sub, tone = "", onClick }: { label: string; value: number; sub?: string; tone?: string; onClick?: () => void }) {
  const C = onClick ? "button" : "div";
  return (
    <C onClick={onClick} className={`card p-4 text-left ${onClick ? "transition hover:border-white/20" : ""}`}>
      <div className="label">{label}</div>
      <div className={`mt-1 font-display text-5xl leading-none tracking-wide ${tone}`}>{value}</div>
      {sub && <div className="mt-1 text-xs text-zinc-500">{sub}</div>}
    </C>
  );
}
function Info({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card p-4">
      <div className="label">{label}</div>
      <div className="mt-1.5 text-lg font-semibold">{value}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-zinc-500" title={sub}>{sub}</div>}
    </div>
  );
}

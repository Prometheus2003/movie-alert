"use client";
import { useEffect, useState } from "react";
import { apiGet, fmtDateTime, stripHtml, type NotificationRow } from "@/lib/api";
import type { Ctx } from "@/lib/ctx";

const STATUS_STYLE: Record<string, string> = {
  sent: "bg-emerald-500/15 text-emerald-300",
  failed: "bg-red-500/15 text-red-300",
  pending: "bg-yellow-500/15 text-yellow-300",
  suppressed: "bg-zinc-500/20 text-zinc-300",
  filtered: "bg-sky-500/15 text-sky-300",
};
const TYPE_LABEL: Record<string, string> = {
  BOOKING_OPEN: "Booking open",
  NEW_SHOWTIMES: "New showtimes",
  NEW_DATES: "New dates",
  NEW_BRANCHES: "New branches",
  MOVIE_LISTED: "Movie listed",
  NEW_MOVIE_ADDED: "New movie on Star Cineplex",
  WATCH_ADDED: "Added to watchlist",
  RELEASE_DATE_ANNOUNCED: "Release date",
  BOOKING_CLOSED: "Booking closed",
  SHOWS_SOLD_OUT: "Sold out",
  SHOWS_CANCELLED: "Cancelled",
  SHOWS_AVAILABLE_AGAIN: "Available again",
  MONITOR_ERROR: "Monitor error",
  MONITOR_RECOVERED: "Monitor recovered",
};

export function NotificationsView({ ctx }: { ctx: Ctx }) {
  const [rows, setRows] = useState<NotificationRow[] | null>(null);
  const [types, setTypes] = useState<string[]>([]);
  const [movieId, setMovieId] = useState("");
  const [type, setType] = useState("");
  const [err, setErr] = useState<string | null>(null);

  // Films to filter by: everything on the watchlist (linked to a listing).
  const films = ctx.state.watchlist.filter((w) => w.movie).map((w) => ({ id: w.movie!.rowId, title: w.movie!.title }));

  useEffect(() => {
    apiGet<string[]>("/api/notifications/types").then(setTypes).catch(() => {});
  }, [ctx.refreshKey]);
  useEffect(() => {
    const load = () =>
      apiGet<NotificationRow[]>(`/api/notifications?limit=200${movieId ? `&movieId=${movieId}` : ""}${type ? `&type=${type}` : ""}`)
        .then((r) => {
          setRows(r);
          setErr(null);
        })
        .catch((e) => setErr((e as Error).message));
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [movieId, type, ctx.refreshKey]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select value={movieId} onChange={(e) => setMovieId(e.target.value)} className="rounded-xl border border-line bg-black/40 px-3 py-2 text-sm" aria-label="Filter by movie">
          <option value="">All movies</option>
          {films.map((f) => (
            <option key={f.id} value={f.id}>
              {f.title}
            </option>
          ))}
        </select>
        <select value={type} onChange={(e) => setType(e.target.value)} className="rounded-xl border border-line bg-black/40 px-3 py-2 text-sm" aria-label="Filter by type">
          <option value="">All alert types</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t] ?? t}
            </option>
          ))}
        </select>
        {(movieId || type) && (
          <button className="btn-ghost py-2 text-xs" onClick={() => { setMovieId(""); setType(""); }}>
            Clear filters
          </button>
        )}
        <span className="ml-auto text-xs text-zinc-500">{rows ? `${rows.length} notification(s)` : ""}</span>
      </div>
      {err && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</div>}
      {rows === null ? (
        <div className="animate-pulse text-sm text-zinc-500">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="card p-8 text-center text-sm text-zinc-400">No notifications match.</div>
      ) : (
        <ul className="space-y-2">
          {rows.map((n) => (
            <li key={n.id} className="card p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {n.watch_id ? (
                  <button className="font-semibold text-zinc-200 hover:text-gold-soft" onClick={() => ctx.openWatch(n.watch_id!)}>
                    {n.movie_title ?? "Movie"}
                  </button>
                ) : (
                  <span className="font-semibold text-zinc-200">{n.movie_title ?? "System"}</span>
                )}
                <span className="rounded bg-white/10 px-2 py-0.5 text-zinc-300">{TYPE_LABEL[n.type] ?? n.type}</span>
                <span className={`rounded px-2 py-0.5 ${STATUS_STYLE[n.status] ?? ""}`}>{n.status}</span>
                <span className="ml-auto text-zinc-500">{fmtDateTime(n.sent_at ?? n.created_at)}</span>
              </div>
              <pre className="mt-2 whitespace-pre-wrap font-sans text-[13px] leading-relaxed text-zinc-300">{stripHtml(n.text)}</pre>
              {n.button_url && (
                <a href={n.button_url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs text-gold-soft hover:underline">
                  {n.button_url} ↗
                </a>
              )}
              {n.last_error && <div className="mt-1 text-xs text-red-400/80">{n.last_error}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

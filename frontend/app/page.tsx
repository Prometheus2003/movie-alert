"use client";
import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { Controls } from "@/components/Controls";
import { History } from "@/components/History";
import { Poster } from "@/components/Poster";
import { PreferencesPanel } from "@/components/PreferencesPanel";
import { Showtimes } from "@/components/Showtimes";
import { STATUS_META, StatusBadge } from "@/components/StatusBadge";
import { API_URL, apiGet, fmtDate, fmtDateTime, timeAgo, type State } from "@/lib/api";

const TOKEN_KEY = "movie-alert-admin-token";

export default function Dashboard() {
  const [state, setState] = useState<State | null>(null);
  const [connErr, setConnErr] = useState<string | null>(null);
  const [token, setTokenState] = useState("");
  const [now, setNow] = useState(Date.now());
  const [refreshKey, setRefreshKey] = useState(0);
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: "ok" | "err" }[]>([]);

  useEffect(() => setTokenState(localStorage.getItem(TOKEN_KEY) ?? ""), []);
  const setToken = (t: string) => {
    setTokenState(t);
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  };
  const toast = useCallback((msg: string, kind: "ok" | "err" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  const load = useCallback(async () => {
    try {
      setState(await apiGet<State>("/api/state"));
      setConnErr(null);
    } catch (e) {
      setConnErr((e as Error).message);
    }
  }, []);
  const refresh = useCallback(() => {
    load();
    setRefreshKey((k) => k + 1);
  }, [load]);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    const c = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(t);
      clearInterval(c);
    };
  }, [load]);

  if (!state) {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center gap-4 p-6 text-center">
        <div className="font-display text-5xl tracking-wider">Doomsday Watch</div>
        {connErr ? (
          <div className="card p-5 text-sm text-red-300">
            Can&apos;t reach the monitoring backend at <code className="text-zinc-300">{API_URL}</code>
            <div className="mt-1 text-zinc-500">{connErr}</div>
            <div className="mt-3 text-zinc-400">Start it with <code>npm run dev</code> in /backend, or set NEXT_PUBLIC_API_URL.</div>
          </div>
        ) : (
          <div className="animate-pulse text-zinc-500">Connecting to monitor…</div>
        )}
      </main>
    );
  }

  const snap = state.snapshot;
  const movie = snap?.movie ?? null;
  const shows = snap?.shows ?? [];
  const bookable = shows.filter((s) => s.bookable);
  const nextIn = state.runtime.nextCheckAt ? Math.max(0, Math.round((Date.parse(state.runtime.nextCheckAt) - now) / 1000)) : null;
  const page = state.runtime.lastPage ?? snap?.page ?? null;

  const availability = (() => {
    if (state.status === "error") return { text: "Unknown (check failing)", tone: "text-red-300" };
    if (!snap) return { text: "Waiting for first check", tone: "text-zinc-400" };
    if (!movie) return { text: "Film not listed yet", tone: "text-yellow-300" };
    if (bookable.length) return { text: `Booking open · ${bookable.length} show(s)`, tone: "text-emerald-300" };
    if (shows.length) return { text: "Showtimes published, not bookable yet", tone: "text-sky-300" };
    return { text: "Not on sale yet", tone: "text-yellow-300" };
  })();

  return (
    <main className="mx-auto max-w-7xl px-4 pb-16 pt-6 sm:px-6 lg:px-8">
      {/* Top bar */}
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-crimson font-display text-xl shadow-glow">A</div>
          <div>
            <div className="font-display text-2xl leading-none tracking-wider">Doomsday Watch</div>
            <div className="text-xs text-zinc-500">Star Cineplex ticket monitor · Bangladesh</div>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          {connErr && <span className="rounded bg-red-500/15 px-2 py-1 text-red-300">Backend unreachable: showing last data</span>}
          <span className={`h-2 w-2 rounded-full ${connErr ? "bg-red-500" : "bg-emerald-400"}`} />
          Live
        </div>
      </header>

      {/* Big booking banner */}
      <AnimatePresence>
        {bookable.length > 0 && (
          <motion.a
            href={bookable.length === 1 ? bookable[0].bookingUrl : state.site.movieUrl}
            target="_blank"
            rel="noreferrer"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="mb-6 block rounded-2xl border border-emerald-400/50 bg-gradient-to-r from-emerald-500/25 via-emerald-400/10 to-transparent p-5 shadow-glow-green"
          >
            <div className="font-display text-3xl tracking-wider text-emerald-200">🎟️ Tickets are live. Book now ↗</div>
            <div className="text-sm text-emerald-100/80">
              {bookable.length} bookable show(s) at {new Set(bookable.map((s) => s.venueId)).size} branch(es) on starcineplex.com
            </div>
          </motion.a>
        )}
      </AnimatePresence>

      {/* Hero */}
      <section className="card relative mb-6 overflow-hidden p-5 sm:p-8">
        <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-crimson/20 blur-3xl" />
        <div className="grid items-center gap-8 md:grid-cols-[260px_1fr]">
          <div className="mx-auto w-full max-w-[260px]">
            <Poster title={movie?.title ?? state.movieTitle} subtitle="Marvel Studios" />
          </div>
          <div>
            <div className="label mb-2">Now tracking</div>
            <motion.h1
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              className="font-display text-5xl leading-[0.9] tracking-wide sm:text-7xl"
            >
              {movie?.title ?? state.movieTitle}
            </motion.h1>
            <div className="mt-4">
              <StatusBadge status={state.status} large />
            </div>
            <dl className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Stat label="Listing" value={movie ? (movie.isNowShowing ? "Now Showing" : /coming/i.test(movie.classification) ? "Coming Soon" : movie.classification) : snap ? "Not listed" : "—"} />
              <Stat label="BD release (site)" value={movie?.localReleaseDate ? fmtDate(movie.localReleaseDate) : "—"} />
              <Stat label="Formats" value={movie?.formats.join(" / ") || "—"} />
              <Stat label="Runtime" value={movie?.durationMinutes ? `${movie.durationMinutes} min` : "—"} />
            </dl>
            <div className="mt-6 flex flex-wrap gap-2">
              <a className="btn-primary" href={state.site.movieUrl} target="_blank" rel="noreferrer">
                Official Star Cineplex page ↗
              </a>
              <a className="btn-ghost" href={`${state.site.url}/showtimes`} target="_blank" rel="noreferrer">
                All showtimes ↗
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Status cards */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <InfoCard label="Monitoring status" value={`${STATUS_META[state.status].emoji} ${STATUS_META[state.status].label}`} sub={state.runtime.running ? "Checking now…" : STATUS_META[state.status].hint} />
        <InfoCard
          label="Last successful check"
          value={timeAgo(state.lastSuccessfulCheck?.finished_at, now)}
          sub={fmtDateTime(state.lastSuccessfulCheck?.finished_at)}
        />
        <InfoCard
          label="Next scheduled check"
          value={!state.monitoringEnabled ? "Paused" : state.runtime.running ? "Running…" : nextIn === null ? "—" : nextIn === 0 ? "Any second" : `in ${Math.floor(nextIn / 60)}:${String(nextIn % 60).padStart(2, "0")}`}
          sub={`Every ${Math.round(state.runtime.intervalSeconds / 60)} min · ${fmtDateTime(state.runtime.nextCheckAt)}`}
        />
        <InfoCard label="Ticket availability" value={availability.text} valueClass={availability.tone} sub={page ? `Page check: ${page.structureOk ? "layout OK" : page.blocked ? "blocked by site's bot protection (data checks OK)" : page.error ?? "issue"}` : "Page check pending"} />
      </div>

      {state.status === "error" && state.lastCheck?.error && (
        <div className="mb-6 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-sm">
          <div className="font-semibold text-red-300">🔴 The last {state.runtime.consecutiveFailures} check(s) failed</div>
          <div className="mt-1 text-red-200/80">{state.lastCheck.error}</div>
          <div className="mt-1 text-zinc-400">Ticket availability is unknown. It is not assumed unavailable. The data below is from the last successful check.</div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Showtimes shows={shows} branches={state.branches} prefs={state.preferences} movieUrl={state.site.movieUrl} hasData={!!snap} />
          <History token={token} authRequired={state.authRequired} refreshKey={refreshKey} />
        </div>
        <div className="space-y-6">
          <Controls state={state} token={token} setToken={setToken} onChanged={refresh} toast={toast} />
          <PreferencesPanel state={state} token={token} onChanged={refresh} toast={toast} />
          <p className="px-1 text-xs leading-relaxed text-zinc-600">
            Data comes only from Star Cineplex&apos;s public website. This tool never buys tickets and never handles payment details. Not
            affiliated with Star Cineplex or Marvel Studios.
          </p>
        </div>
      </div>

      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, x: 30 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 30 }}
              className={`max-w-sm rounded-xl border px-4 py-3 text-sm shadow-xl backdrop-blur ${t.kind === "ok" ? "border-emerald-400/40 bg-emerald-950/80 text-emerald-100" : "border-red-400/40 bg-red-950/80 text-red-100"}`}
            >
              {t.msg}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="label">{label}</dt>
      <dd className="mt-1 font-medium text-zinc-200">{value}</dd>
    </div>
  );
}

function InfoCard({ label, value, sub, valueClass = "" }: { label: string; value: string; sub?: string; valueClass?: string }) {
  return (
    <motion.div layout className="card p-4">
      <div className="label">{label}</div>
      <div className={`mt-2 text-lg font-semibold ${valueClass}`}>{value}</div>
      {sub && <div className="mt-1 truncate text-xs text-zinc-500" title={sub}>{sub}</div>}
    </motion.div>
  );
}

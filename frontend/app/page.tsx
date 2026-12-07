"use client";
import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useState } from "react";
import { DiscoverView } from "@/components/DiscoverView";
import { HomeView } from "@/components/HomeView";
import { MovieModal } from "@/components/MovieModal";
import { NotificationsView } from "@/components/NotificationsView";
import { SettingsView } from "@/components/SettingsView";
import { STATUS_META } from "@/components/StatusBadge";
import { WatchlistView } from "@/components/WatchlistView";
import { API_URL, apiGet, type State } from "@/lib/api";
import type { Ctx, TabId } from "@/lib/ctx";

const TOKEN_KEY = "movie-alert-admin-token";
const TABS: { id: TabId; label: string; icon: string }[] = [
  { id: "home", label: "Home", icon: "🏠" },
  { id: "discover", label: "Discover", icon: "🔎" },
  { id: "watchlist", label: "My Watchlist", icon: "⭐" },
  { id: "notifications", label: "Notifications", icon: "🔔" },
  { id: "settings", label: "Settings", icon: "⚙️" },
];

export default function Dashboard() {
  const [state, setState] = useState<State | null>(null);
  const [connErr, setConnErr] = useState<string | null>(null);
  const [token, setTokenState] = useState("");
  const [now, setNow] = useState(Date.now());
  const [refreshKey, setRefreshKey] = useState(0);
  const [tab, setTab] = useState<TabId>("home");
  const [modal, setModal] = useState<{ watchId?: number; movieId?: number } | null>(null);
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: "ok" | "err" }[]>([]);

  useEffect(() => {
    setTokenState(localStorage.getItem(TOKEN_KEY) ?? "");
    const fromHash = () => {
      const h = window.location.hash.slice(1) as TabId;
      if (TABS.some((t) => t.id === h)) setTab(h);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);
  const go = useCallback((t: TabId) => {
    setTab(t);
    history.pushState(null, "", `#${t}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);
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
      const next = await apiGet<State>("/api/state");
      // During a redeploy the previous backend version can briefly answer with an older shape.
      if (!next?.stats || !Array.isArray(next.watchlist) || !next.settings) throw new Error("Backend is updating. Retrying…");
      setState(next);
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
        <div className="font-display text-5xl tracking-wider">Movie Alert</div>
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

  const ctx: Ctx = {
    state,
    token,
    setToken,
    locked: state.authRequired && !token,
    now,
    refreshKey,
    refresh,
    toast,
    go,
    openWatch: (watchId) => setModal({ watchId }),
    openMovie: (movieId) => {
      const w = state.watchlist.find((i) => i.movie?.rowId === movieId);
      setModal(w ? { watchId: w.id } : { movieId });
    },
  };
  const meta = STATUS_META[state.status];

  return (
    <main className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:px-8">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <button className="flex items-center gap-3 text-left" onClick={() => go("home")}>
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-crimson font-display text-xl shadow-glow">M</div>
          <div>
            <div className="font-display text-2xl leading-none tracking-wider">Movie Alert</div>
            <div className="text-xs text-zinc-500">Star Cineplex ticket monitor · Bangladesh</div>
          </div>
        </button>
        <div className="flex items-center gap-3 text-xs text-zinc-400">
          {connErr && <span className="rounded bg-red-500/15 px-2 py-1 text-red-300">Backend unreachable: showing last data</span>}
          <span className={`rounded-lg border px-2 py-1 ${meta.ring} ${meta.text}`} title={meta.hint}>
            {meta.emoji} {state.runtime.running ? "Checking…" : meta.label}
          </span>
          <span className={`h-2 w-2 rounded-full ${connErr ? "bg-red-500" : "bg-emerald-400"}`} />
        </div>
      </header>

      <nav className="scrollbar-thin -mx-1 mb-6 flex gap-1 overflow-x-auto px-1 pb-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => go(t.id)}
            className={`relative shrink-0 rounded-xl px-4 py-2 text-sm font-semibold transition ${tab === t.id ? "text-white" : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"}`}
          >
            {tab === t.id && <motion.span layoutId="tab-bg" className="absolute inset-0 rounded-xl border border-crimson/50 bg-crimson/20" />}
            <span className="relative">
              {t.icon} {t.label}
              {t.id === "watchlist" && <span className="ml-1.5 rounded bg-white/10 px-1.5 text-xs">{state.stats.watched}</span>}
            </span>
          </button>
        ))}
      </nav>

      <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
          {tab === "home" && <HomeView ctx={ctx} />}
          {tab === "discover" && <DiscoverView ctx={ctx} />}
          {tab === "watchlist" && <WatchlistView ctx={ctx} />}
          {tab === "notifications" && <NotificationsView ctx={ctx} />}
        {tab === "settings" && <SettingsView ctx={ctx} />}
      </motion.div>

      <p className="mt-10 px-1 text-center text-xs leading-relaxed text-zinc-600">
        Data comes only from Star Cineplex&apos;s public website. This tool never buys tickets and never handles payment details. Not affiliated
        with Star Cineplex or any studio.
      </p>

      {ctx.locked && tab !== "settings" && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex flex-wrap items-center justify-center gap-3 border-t border-gold/40 bg-[#1a1408]/95 px-4 py-3 text-sm text-gold-soft backdrop-blur">
          🔒 View-only: unlock with your admin token to add movies and change settings.
          <button className="btn-primary py-1.5" onClick={() => go("settings")}>
            Unlock
          </button>
        </div>
      )}

      <AnimatePresence>{modal && <MovieModal ctx={ctx} {...modal} onClose={() => setModal(null)} />}</AnimatePresence>

      <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2">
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

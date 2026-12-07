"use client";
import { useEffect, useState } from "react";
import { apiPost, type NotificationPrefs } from "@/lib/api";
import type { Ctx } from "@/lib/ctx";
import { Controls } from "./Controls";
import { History } from "./History";
import { PreferencesPanel } from "./PreferencesPanel";
import { PrefToggles, Switch } from "./PrefToggles";

const INTERVALS = [60, 120, 180, 300, 600, 900, 1800, 3600];
const fmtInterval = (s: number) => (s < 3600 ? `${s / 60} min` : "1 hour");

export function SettingsView({ ctx }: { ctx: Ctx }) {
  const { state, token, locked, toast, refresh } = ctx;
  const [defaults, setDefaults] = useState<NotificationPrefs>(state.settings.defaultPrefs);
  const [busy, setBusy] = useState(false);
  const serverDefaults = JSON.stringify(state.settings.defaultPrefs);
  useEffect(() => setDefaults(JSON.parse(serverDefaults)), [serverDefaults]);

  async function save(body: unknown, msg: string) {
    setBusy(true);
    try {
      await apiPost("/api/settings", token, body);
      toast(msg, "ok");
      refresh();
    } catch (e) {
      toast((e as Error).message, "err");
    } finally {
      setBusy(false);
    }
  }
  const interval = state.settings.checkIntervalSeconds;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="space-y-6">
        <section className="card p-5 sm:p-6">
          <div className="label">Engine</div>
          <h2 className="card-title mb-4">Monitoring frequency</h2>
          <div className="flex flex-wrap gap-2">
            {(INTERVALS.includes(interval) ? INTERVALS : [...INTERVALS, interval].sort((a, b) => a - b)).map((s) => (
              <button
                key={s}
                disabled={locked || busy}
                onClick={() => save({ checkIntervalSeconds: s }, `Checking every ${fmtInterval(s)}`)}
                className={`chip ${s === interval ? "border-gold bg-gold/15 text-gold-soft" : "border-line bg-white/5 text-zinc-300 hover:bg-white/10"}`}
              >
                {fmtInterval(s)}
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-zinc-500">
            One round reads the Star Cineplex listing once, then each watched film&apos;s showtimes, spaced out a little. It never goes below 1 minute, to
            stay polite to the site.
          </p>
          <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-line bg-black/20 p-4">
            <div>
              <div className="font-medium">🚨 New movie alerts</div>
              <div className="text-xs text-zinc-500">Telegram me when Star Cineplex adds any film that isn&apos;t on my watchlist</div>
            </div>
            <Switch
              on={state.settings.notifyNewMovies}
              label="New movie alerts"
              disabled={locked || busy}
              onChange={(v) => save({ notifyNewMovies: v }, v ? "New-movie alerts on" : "New-movie alerts off")}
            />
          </div>
        </section>

        <section className="card p-5 sm:p-6">
          <div className="label">For movies you add from now on</div>
          <h2 className="card-title">Default notification preferences</h2>
          <p className="mb-3 mt-1 text-xs text-zinc-500">Each movie can override these in its details panel.</p>
          <PrefToggles prefs={defaults} onChange={setDefaults} disabled={locked || busy} showMaster={false} />
          <button
            className="btn-primary mt-3 w-full"
            disabled={locked || busy || JSON.stringify(defaults) === serverDefaults}
            onClick={() => save({ defaultPrefs: defaults }, "Default preferences saved")}
          >
            {JSON.stringify(defaults) === serverDefaults ? "Saved" : "Save defaults"}
          </button>
        </section>

        <History token={token} authRequired={state.authRequired} refreshKey={ctx.refreshKey} />
      </div>
      <div className="space-y-6">
        <Controls state={state} token={token} setToken={ctx.setToken} onChanged={refresh} toast={toast} />
        <PreferencesPanel state={state} token={token} onChanged={refresh} toast={toast} />
      </div>
    </div>
  );
}

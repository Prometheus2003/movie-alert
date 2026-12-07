"use client";
import { useState } from "react";
import { apiPost, type State } from "@/lib/api";

export function Controls({
  state,
  token,
  setToken,
  onChanged,
  toast,
}: {
  state: State;
  token: string;
  setToken: (t: string) => void;
  onChanged: () => void;
  toast: (msg: string, kind?: "ok" | "err") => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState(token);
  const locked = state.authRequired && !token;

  async function act(name: string, path: string, body?: unknown, okMsg?: (r: any) => string) {
    setBusy(name);
    try {
      const r = await apiPost<any>(path, token, body);
      toast(okMsg ? okMsg(r) : "Done", "ok");
      onChanged();
    } catch (e) {
      toast((e as Error).message, "err");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card p-5 sm:p-6">
      <div className="label">Controls</div>
      <h2 className="card-title mb-4">Monitoring</h2>

      {state.authRequired && (
        <form
          className="mb-4 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiPost("/api/auth/check", draft);
              setToken(draft);
              toast("Unlocked", "ok");
            } catch {
              toast("Wrong admin token", "err");
            }
          }}
        >
          <input
            type="password"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Admin token (ADMIN_TOKEN)"
            autoFocus={!token}
            className="min-w-0 flex-1 rounded-xl border border-line bg-black/30 px-3 py-2 text-sm outline-none focus:border-gold/60"
            autoComplete="current-password"
          />
          {token ? (
            <button type="button" className="btn-ghost" onClick={() => { setToken(""); setDraft(""); }}>
              Lock
            </button>
          ) : (
            <button className="btn-ghost">Unlock</button>
          )}
        </form>
      )}

      <div className="grid grid-cols-2 gap-2">
        {state.monitoringEnabled ? (
          <button className="btn-ghost" disabled={locked || !!busy} onClick={() => act("stop", "/api/monitor/stop", undefined, () => "Monitoring stopped")}>
            ⏹ Stop Monitoring
          </button>
        ) : (
          <button className="btn-primary" disabled={locked || !!busy} onClick={() => act("start", "/api/monitor/start", undefined, () => "Monitoring started")}>
            ▶ Start Monitoring
          </button>
        )}
        <button
          className="btn-ghost"
          disabled={locked || !!busy || state.runtime.running}
          onClick={() =>
            act("check", "/api/monitor/check", undefined, (r) =>
              r.ok ? `Checked: ${r.summary}${r.changes?.length ? ` · ${r.changes.length} change(s)` : ""}` : `Check failed: ${r.error}`,
            )
          }
        >
          {busy === "check" || state.runtime.running ? "⏳ Checking…" : "⚡ Check Now"}
        </button>
      </div>

      <div className="mt-4 rounded-xl border border-line bg-black/20 p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-medium">Telegram notifications</div>
            <div className="text-xs text-zinc-500">
              {state.telegram.configured ? "Bot connected" : "⚠️ Bot token / chat id not set on the server"}
            </div>
          </div>
          <button
            role="switch"
            aria-checked={state.telegram.enabled}
            disabled={locked || !!busy}
            onClick={() =>
              act("tg", "/api/settings", { telegramEnabled: !state.telegram.enabled }, (r) =>
                r.telegramEnabled ? "Telegram alerts enabled" : "Telegram alerts disabled",
              )
            }
            className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-40 ${state.telegram.enabled ? "bg-emerald-500" : "bg-zinc-700"}`}
          >
            <span className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-all ${state.telegram.enabled ? "left-6" : "left-1"}`} />
          </button>
        </div>
        <button
          className="btn-ghost mt-3 w-full text-xs"
          disabled={locked || !!busy || !state.telegram.configured}
          onClick={() => act("test", "/api/telegram/test", undefined, () => "Test message sent. Check Telegram")}
        >
          Send test message
        </button>
      </div>
      {locked && <p className="mt-3 text-xs text-zinc-500">Enter the admin token to use the controls.</p>}
    </section>
  );
}

"use client";
import { useEffect, useState } from "react";
import { apiPost, type Preferences, type State } from "@/lib/api";

export function PreferencesPanel({
  state,
  token,
  onChanged,
  toast,
}: {
  state: State;
  token: string;
  onChanged: () => void;
  toast: (msg: string, kind?: "ok" | "err") => void;
}) {
  const [prefs, setPrefs] = useState<Preferences>(state.preferences);
  const [saving, setSaving] = useState(false);
  const locked = state.authRequired && !token;
  const serverKey = JSON.stringify(state.preferences);
  useEffect(() => setPrefs(JSON.parse(serverKey)), [serverKey]);
  const dirty = JSON.stringify(prefs) !== serverKey;

  const toggle = (key: keyof Preferences, id: string) =>
    setPrefs((p) => ({ ...p, [key]: p[key].includes(id) ? p[key].filter((x) => x !== id) : [...p[key], id] }));

  return (
    <section className="card p-5 sm:p-6">
      <div className="label">Alert filters</div>
      <h2 className="card-title">Preferences</h2>
      <p className="mb-4 mt-1 text-xs text-zinc-500">
        Filters new-showtime alerts. The first “tickets are live” alert is always sent, with your picks listed first. Leave everything
        unchecked for all.
      </p>

      <div className="label mb-2">Preferred branches</div>
      <div className="mb-4 grid gap-1.5">
        {state.branches.map((b) => (
          <label key={b.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-white/5">
            <input
              type="checkbox"
              className="accent-crimson"
              checked={prefs.branches.includes(b.id)}
              onChange={() => toggle("branches", b.id)}
              disabled={locked}
            />
            {b.name}
          </label>
        ))}
        {state.branches.length === 0 && <div className="text-xs text-zinc-500">Branch list loads after the first check.</div>}
      </div>

      <div className="label mb-2">Preferred showtimes</div>
      <div className="mb-4 flex flex-wrap gap-2">
        {state.timeWindows.map((w) => {
          const on = prefs.timeWindows.includes(w.id);
          return (
            <button
              key={w.id}
              disabled={locked}
              onClick={() => toggle("timeWindows", w.id)}
              className={`chip ${on ? "border-gold bg-gold/15 text-gold-soft" : "border-line bg-white/5 text-zinc-300 hover:bg-white/10"}`}
            >
              {w.label}
            </button>
          );
        })}
      </div>

      <button
        className="btn-primary w-full"
        disabled={locked || !dirty || saving}
        onClick={async () => {
          setSaving(true);
          try {
            await apiPost("/api/settings", token, { preferences: prefs });
            toast("Preferences saved", "ok");
            onChanged();
          } catch (e) {
            toast((e as Error).message, "err");
          } finally {
            setSaving(false);
          }
        }}
      >
        {saving ? "Saving…" : dirty ? "Save preferences" : "Saved"}
      </button>
    </section>
  );
}

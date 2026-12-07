"use client";
import { PREF_LABELS, type NotificationPrefs } from "@/lib/api";

export function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-40 ${on ? "bg-emerald-500" : "bg-zinc-700"}`}
    >
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

/** The per-movie notification switches (also used for the defaults in Settings). */
export function PrefToggles({
  prefs,
  onChange,
  disabled,
  showMaster = true,
}: {
  prefs: NotificationPrefs;
  onChange: (p: NotificationPrefs) => void;
  disabled?: boolean;
  showMaster?: boolean;
}) {
  return (
    <div className="space-y-1">
      {showMaster && (
        <div className="mb-2 flex items-center justify-between gap-3 rounded-lg border border-line bg-black/20 px-3 py-2">
          <div>
            <div className="text-sm font-semibold">Notifications for this movie</div>
            <div className="text-xs text-zinc-500">Off = keep monitoring silently</div>
          </div>
          <Switch on={prefs.enabled} label="Notifications enabled" disabled={disabled} onChange={(v) => onChange({ ...prefs, enabled: v })} />
        </div>
      )}
      {PREF_LABELS.map((p) => (
        <div key={p.key} className={`flex items-center justify-between gap-3 rounded-lg px-3 py-1.5 hover:bg-white/5 ${showMaster && !prefs.enabled ? "opacity-50" : ""}`}>
          <div>
            <div className="text-sm text-zinc-200">{p.label}</div>
            <div className="text-[11px] text-zinc-500">{p.hint}</div>
          </div>
          <Switch on={prefs[p.key]} label={p.label} disabled={disabled} onChange={(v) => onChange({ ...prefs, [p.key]: v })} />
        </div>
      ))}
    </div>
  );
}

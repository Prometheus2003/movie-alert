"use client";
import { useCallback, useEffect, useState } from "react";
import { apiGet, fmtDateTime, type CheckRow, type EventRow, type LogRow, type NotificationRow } from "@/lib/api";

type Tab = "checks" | "changes" | "notifications" | "logs";

const NOTIF_STYLE: Record<string, string> = {
  sent: "bg-emerald-500/15 text-emerald-300",
  failed: "bg-red-500/15 text-red-300",
  pending: "bg-yellow-500/15 text-yellow-300",
  suppressed: "bg-zinc-500/20 text-zinc-300",
  filtered: "bg-sky-500/15 text-sky-300",
};

export function History({ token, authRequired, refreshKey }: { token: string; authRequired: boolean; refreshKey: number }) {
  const [tab, setTab] = useState<Tab>("checks");
  const [checks, setChecks] = useState<CheckRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [notifs, setNotifs] = useState<NotificationRow[]>([]);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [logLevel, setLogLevel] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setErr(null);
      if (tab === "checks") setChecks(await apiGet<CheckRow[]>("/api/checks?limit=60"));
      if (tab === "changes") setEvents(await apiGet<EventRow[]>("/api/events?limit=100"));
      if (tab === "notifications") setNotifs(await apiGet<NotificationRow[]>("/api/notifications?limit=100"));
      if (tab === "logs") {
        if (authRequired && !token) return setErr("Unlock with the admin token to view logs.");
        setLogs(await apiGet<LogRow[]>(`/api/logs?limit=300${logLevel ? `&level=${logLevel}` : ""}`, token));
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [tab, token, authRequired, logLevel]);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load, refreshKey]);

  const tabs: { id: Tab; label: string }[] = [
    { id: "checks", label: "Monitoring history" },
    { id: "changes", label: "Detected changes" },
    { id: "notifications", label: "Notifications" },
    { id: "logs", label: "Logs" },
  ];

  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`chip ${tab === t.id ? "border-crimson bg-crimson/20 text-white" : "border-line bg-white/5 text-zinc-400 hover:bg-white/10"}`}
          >
            {t.label}
          </button>
        ))}
        {tab === "logs" && (
          <select
            value={logLevel}
            onChange={(e) => setLogLevel(e.target.value)}
            className="ml-auto rounded-lg border border-line bg-black/40 px-2 text-sm"
          >
            <option value="">All levels</option>
            <option value="info">Info</option>
            <option value="warn">Warnings</option>
            <option value="error">Errors</option>
          </select>
        )}
      </div>
      {err && <div className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</div>}

      <div className="scrollbar-thin max-h-[420px] overflow-auto">
        {tab === "checks" && (
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-panel text-xs text-zinc-500">
              <tr>
                <th className="py-2 pr-3">Time</th>
                <th className="pr-3">Result</th>
                <th className="pr-3">Summary</th>
                <th className="pr-3">Page</th>
                <th className="pr-3 text-right">ms</th>
              </tr>
            </thead>
            <tbody>
              {checks.map((c) => (
                <tr key={c.id} className="border-t border-line align-top">
                  <td className="whitespace-nowrap py-2 pr-3 text-zinc-400">
                    {fmtDateTime(c.started_at)}
                    <div className="text-[10px] uppercase text-zinc-600">{c.trigger}</div>
                  </td>
                  <td className="pr-3">{c.finished_at ? (c.ok ? "✅" : "❌") : "⏳"}</td>
                  <td className="pr-3">
                    <div className={c.ok ? "text-zinc-200" : "text-red-300"}>{c.summary ?? "…"}</div>
                    {c.error && <div className="text-xs text-red-400/80">{c.error}</div>}
                  </td>
                  <td className="pr-3 text-xs text-zinc-500">{c.page_verified === null ? "—" : c.page_verified ? "✓ ok" : "⚠ changed"}</td>
                  <td className="pr-3 text-right text-xs text-zinc-500">{c.duration_ms ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === "changes" && (
          <ul className="space-y-2">
            {events.length === 0 && <li className="text-sm text-zinc-500">No changes detected yet.</li>}
            {events.map((e) => (
              <li key={e.id} className="rounded-lg border border-line bg-black/20 px-3 py-2 text-sm">
                <div className="flex justify-between gap-3 text-xs text-zinc-500">
                  <span className="font-mono">{e.type}</span>
                  <span>{fmtDateTime(e.created_at)}</span>
                </div>
                <div className="mt-1 text-zinc-200">{e.message}</div>
              </li>
            ))}
          </ul>
        )}
        {tab === "notifications" && (
          <ul className="space-y-2">
            {notifs.length === 0 && <li className="text-sm text-zinc-500">No notifications yet.</li>}
            {notifs.map((n) => (
              <li key={n.id} className="rounded-lg border border-line bg-black/20 px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-zinc-400">{n.type}</span>
                  <span className={`rounded px-2 py-0.5 ${NOTIF_STYLE[n.status] ?? ""}`}>{n.status}</span>
                  <span className="ml-auto text-zinc-500">{fmtDateTime(n.sent_at ?? n.created_at)}</span>
                </div>
                <pre className="mt-2 whitespace-pre-wrap font-sans text-[13px] leading-relaxed text-zinc-300">
                  {n.text.replace(/<[^>]+>/g, "")}
                </pre>
                {n.last_error && <div className="mt-1 text-xs text-red-400/80">{n.last_error}</div>}
              </li>
            ))}
          </ul>
        )}
        {tab === "logs" && (
          <div className="font-mono text-xs">
            {logs.map((l) => (
              <div key={l.id} className="border-t border-line py-1">
                <span className="text-zinc-600">{fmtDateTime(l.ts)} </span>
                <span className={l.level === "error" ? "text-red-400" : l.level === "warn" ? "text-yellow-300" : "text-sky-300"}>
                  {l.level.toUpperCase()}
                </span>{" "}
                <span className="text-zinc-200">{l.msg}</span>
                {l.ctx && <span className="text-zinc-500"> {l.ctx}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

"use client";
import { motion } from "framer-motion";
import type { JobStatus, MonitorStatus } from "@/lib/api";

export const STATUS_META: Record<MonitorStatus, { emoji: string; label: string; hint: string; ring: string; text: string }> = {
  monitoring: {
    emoji: "🟡",
    label: "Monitoring",
    hint: "Tickets not available yet",
    ring: "border-yellow-400/40 bg-yellow-400/10",
    text: "text-yellow-300",
  },
  tickets_available: {
    emoji: "🟢",
    label: "Tickets Available",
    hint: "Booking is open",
    ring: "border-emerald-400/50 bg-emerald-400/10 shadow-glow-green",
    text: "text-emerald-300",
  },
  error: {
    emoji: "🔴",
    label: "Monitoring Error",
    hint: "Website cannot be checked; availability unknown",
    ring: "border-red-500/50 bg-red-500/10",
    text: "text-red-300",
  },
  showtimes_announced: {
    emoji: "🔵",
    label: "Showtimes Announced",
    hint: "Showtimes are published",
    ring: "border-sky-400/50 bg-sky-400/10",
    text: "text-sky-300",
  },
  stopped: {
    emoji: "⚪",
    label: "Monitoring Stopped",
    hint: "Press Start Monitoring to resume",
    ring: "border-zinc-500/40 bg-zinc-500/10",
    text: "text-zinc-300",
  },
};

export function StatusBadge({ status, large = false }: { status: MonitorStatus; large?: boolean }) {
  const m = STATUS_META[status];
  return (
    <motion.div
      key={status}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className={`inline-flex items-center gap-3 rounded-2xl border ${m.ring} ${large ? "px-5 py-3" : "px-3 py-1.5"}`}
      role="status"
      aria-live="polite"
    >
      <span className="relative flex">
        <span className={large ? "text-2xl" : "text-base"}>{m.emoji}</span>
        {status !== "stopped" && (
          <span className="absolute inset-0 animate-ping rounded-full opacity-20" style={{ background: "currentColor" }} />
        )}
      </span>
      <span className="flex flex-col leading-tight">
        <span className={`font-semibold ${m.text} ${large ? "text-lg" : "text-sm"}`}>{m.label}</span>
        {large && <span className="text-sm text-zinc-400">{m.hint}</span>}
      </span>
    </motion.div>
  );
}


/** Per-movie monitoring status. */
export const JOB_META: Record<JobStatus, { emoji: string; label: string; ring: string; text: string }> = {
  pending: { emoji: "⏳", label: "First check pending", ring: "border-zinc-500/40 bg-zinc-500/10", text: "text-zinc-300" },
  not_listed: { emoji: "🟡", label: "Not listed yet", ring: "border-yellow-400/40 bg-yellow-400/10", text: "text-yellow-300" },
  monitoring: { emoji: "🟡", label: "Monitoring", ring: "border-yellow-400/40 bg-yellow-400/10", text: "text-yellow-300" },
  showtimes_announced: { emoji: "🔵", label: "Showtimes announced", ring: "border-sky-400/50 bg-sky-400/10", text: "text-sky-300" },
  tickets_available: { emoji: "🟢", label: "Tickets available", ring: "border-emerald-400/50 bg-emerald-400/10", text: "text-emerald-300" },
  error: { emoji: "🔴", label: "Check failing", ring: "border-red-500/50 bg-red-500/10", text: "text-red-300" },
  paused: { emoji: "⏸️", label: "Paused", ring: "border-zinc-500/40 bg-zinc-500/10", text: "text-zinc-400" },
};

export function JobBadge({ status }: { status: JobStatus }) {
  const m = JOB_META[status] ?? JOB_META.pending;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-xs font-semibold ${m.ring} ${m.text}`}>
      <span>{m.emoji}</span>
      {m.label}
    </span>
  );
}

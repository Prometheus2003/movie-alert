"use client";
import { motion } from "framer-motion";

/**
 * Original typographic placeholder poster (no studio artwork is used).
 */
export function Poster({ title, subtitle }: { title: string; subtitle?: string }) {
  const [a, b] = title.includes(":") ? title.split(":").map((s) => s.trim()) : [title, ""];
  return (
    <motion.div
      initial={{ opacity: 0, rotateY: -12, scale: 0.96 }}
      animate={{ opacity: 1, rotateY: 0, scale: 1 }}
      transition={{ duration: 0.8, ease: "easeOut" }}
      className="relative aspect-[2/3] w-full max-w-[260px] overflow-hidden rounded-2xl border border-white/10 shadow-glow"
      aria-label={`${title} placeholder poster`}
    >
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_30%,#1f8a5b_0%,#0b2a1e_35%,#07070b_75%)]" />
      <div className="absolute inset-0 opacity-30 [background:repeating-linear-gradient(115deg,transparent_0_14px,rgba(255,255,255,0.04)_14px_15px)]" />
      <motion.div
        className="absolute left-1/2 top-[30%] h-40 w-40 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-400/30 blur-3xl"
        animate={{ opacity: [0.4, 0.9, 0.4], scale: [0.9, 1.1, 0.9] }}
        transition={{ duration: 5, repeat: Infinity }}
      />
      <svg viewBox="0 0 100 100" className="absolute left-1/2 top-[30%] h-28 w-28 -translate-x-1/2 -translate-y-1/2 opacity-80">
        <defs>
          <linearGradient id="mask" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#d4d4d8" />
            <stop offset="1" stopColor="#52525b" />
          </linearGradient>
        </defs>
        <path d="M50 6 L84 22 L84 58 Q84 84 50 96 Q16 84 16 58 L16 22 Z" fill="url(#mask)" stroke="#3ddc97" strokeWidth="1.2" />
        <path d="M30 44 L44 48 L30 52 Z M70 44 L56 48 L70 52 Z" fill="#07070b" />
        <path d="M50 30 L50 86" stroke="#07070b" strokeWidth="2" opacity="0.5" />
      </svg>
      <div className="absolute inset-x-0 bottom-0 p-5 text-center">
        <div className="font-display text-4xl leading-none tracking-wider text-zinc-100 drop-shadow">{a}</div>
        {b && <div className="font-display text-3xl leading-none tracking-[0.2em] text-emerald-300">{b}</div>}
        {subtitle && <div className="mt-3 text-[10px] uppercase tracking-[0.3em] text-zinc-400">{subtitle}</div>}
      </div>
    </motion.div>
  );
}

"use client";
import { motion } from "framer-motion";
import { useState } from "react";

/**
 * The film's poster as published by Star Cineplex, or (if there is none / it fails to load) an
 * original typographic placeholder.
 */
export function Poster({ title, posterUrl, className = "" }: { title: string; posterUrl?: string | null; className?: string }) {
  const [failed, setFailed] = useState(false);
  const [a, b] = title.includes(":") ? title.split(":").map((s) => s.trim()) : [title, ""];
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
      className={`relative aspect-[2/3] w-full overflow-hidden rounded-xl border border-white/10 bg-panel ${className}`}
    >
      {posterUrl && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={posterUrl} alt={`${title} poster`} loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      ) : (
        <>
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_30%,#3a1020_0%,#16080d_45%,#07070b_80%)]" />
          <div className="absolute inset-0 opacity-30 [background:repeating-linear-gradient(115deg,transparent_0_14px,rgba(255,255,255,0.04)_14px_15px)]" />
          <div className="absolute left-1/2 top-[32%] -translate-x-1/2 -translate-y-1/2 text-4xl opacity-70">🎬</div>
          <div className="absolute inset-x-0 bottom-0 p-3 text-center">
            <div className="font-display text-2xl leading-none tracking-wider text-zinc-100">{a}</div>
            {b && <div className="mt-1 font-display text-lg leading-none tracking-[0.15em] text-gold-soft">{b}</div>}
          </div>
        </>
      )}
    </motion.div>
  );
}

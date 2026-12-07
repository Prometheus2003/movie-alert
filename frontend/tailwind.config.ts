import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        void: "#07070b",
        panel: "#101018",
        line: "rgba(255,255,255,0.08)",
        doom: { DEFAULT: "#1f8a5b", glow: "#3ddc97" },
        crimson: { DEFAULT: "#c8102e", soft: "#ff4d5e" },
        gold: { DEFAULT: "#e6b450", soft: "#ffd98a" },
      },
      fontFamily: {
        display: ["var(--font-display)", "system-ui", "sans-serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
      },
      boxShadow: {
        glow: "0 0 40px -10px rgba(200,16,46,0.55)",
        "glow-green": "0 0 40px -8px rgba(61,220,151,0.6)",
      },
    },
  },
  plugins: [],
} satisfies Config;

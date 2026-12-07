import { getDb, nowIso } from "./db.js";

type Level = "debug" | "info" | "warn" | "error";

function write(level: Level, msg: string, ctx?: Record<string, unknown>) {
  const ts = nowIso();
  const line = `${ts} ${level.toUpperCase().padEnd(5)} ${msg}${ctx ? " " + safeJson(ctx) : ""}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
  if (level === "debug") return;
  try {
    getDb()
      .prepare("INSERT INTO logs (ts, level, msg, ctx) VALUES (?, ?, ?, ?)")
      .run(ts, level, msg, ctx ? safeJson(ctx) : null);
  } catch {
    // DB not ready / disk issue: console output above is still there.
  }
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v, (_k, val) => (val instanceof Error ? { message: val.message, name: val.name } : val));
  } catch {
    return String(v);
  }
}

export const log = {
  debug: (m: string, c?: Record<string, unknown>) => write("debug", m, c),
  info: (m: string, c?: Record<string, unknown>) => write("info", m, c),
  warn: (m: string, c?: Record<string, unknown>) => write("warn", m, c),
  error: (m: string, c?: Record<string, unknown>) => write("error", m, c),
};

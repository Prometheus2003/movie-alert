import { config } from "../config.js";
import { log } from "../logger.js";

export type ErrorKind = "network" | "http" | "structure" | "page" | "unknown";

export class MonitorError extends Error {
  constructor(
    message: string,
    public kind: ErrorKind,
    public detail?: Record<string, unknown>,
    /** Retrying will not help (4xx, bad JSON, changed structure). */
    public fatal = false,
  ) {
    super(message);
    this.name = "MonitorError";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt: number) => Math.min(15000, 1000 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 500);

/**
 * GET a JSON document with a timeout and retries (exponential backoff + jitter).
 * Retries network errors, timeouts, 429 and 5xx. Returns `null` for 404 when allow404 is set.
 */
export async function getJson<T = unknown>(url: string, opts: { allow404?: boolean } = {}): Promise<T | null> {
  let lastErr: MonitorError | null = null;
  for (let attempt = 1; attempt <= config.requestRetries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), config.requestTimeoutMs);
    let retryAfterMs = 0;
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: {
          Accept: "application/json",
          "User-Agent": config.userAgent,
          Referer: `${config.siteUrl}/`,
          Origin: config.siteUrl,
        },
      });
      if (res.status === 404 && opts.allow404) return null;
      if (res.status === 429 || res.status >= 500) {
        retryAfterMs = (Number(res.headers.get("retry-after")) || 0) * 1000;
        throw new MonitorError(`HTTP ${res.status} from ${url}`, "http", { status: res.status });
      }
      if (!res.ok) throw new MonitorError(`HTTP ${res.status} from ${url}`, "http", { status: res.status }, true);
      const text = await res.text();
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new MonitorError(
          `Response from ${url} is not JSON (site structure may have changed)`,
          "structure",
          { sample: text.slice(0, 200) },
          true,
        );
      }
    } catch (err) {
      if (err instanceof MonitorError) {
        if (err.fatal) throw err;
        lastErr = err;
      } else {
        const msg = (err as Error).name === "AbortError" ? `timed out after ${config.requestTimeoutMs}ms` : (err as Error).message;
        lastErr = new MonitorError(`Network error for ${url}: ${msg}`, "network");
      }
      if (attempt < config.requestRetries) {
        log.debug("request retry", { url, attempt, error: lastErr.message });
        await sleep(Math.max(retryAfterMs, backoff(attempt)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr ?? new MonitorError(`Request failed: ${url}`, "unknown");
}

/**
 * Loads the official public movie page in headless Chromium (Playwright) and reads what a
 * visitor actually sees: the status badge, the booking call-to-action and the showtime
 * buttons in "Showtimes by branch". Used to (1) confirm API findings before alerting,
 * (2) detect website structure changes, and (3) act as a fallback if the JSON API fails.
 *
 * Plain page loads only: no login, no clicking through to seat selection, no CAPTCHA handling.
 */
import { config } from "../config.js";
import { log } from "../logger.js";
import type { PageVerification } from "../types.js";

type Browser = import("playwright").Browser;
let browserPromise: Promise<Browser> | null = null;
let running = false;

async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = (async () => {
      const { chromium } = await import("playwright");
      return chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    })();
    browserPromise.catch(() => {
      browserPromise = null;
    });
  }
  const b = await browserPromise;
  if (!b.isConnected()) {
    browserPromise = null;
    return getBrowser();
  }
  return b;
}

export async function closeBrowser() {
  if (browserPromise) {
    try {
      (await browserPromise).close();
    } catch {
      /* ignore */
    }
    browserPromise = null;
  }
}

export async function verifyMoviePage(slug: string, title?: string): Promise<PageVerification> {
  const url = `${config.siteUrl}/movies/${slug}`;
  const base: PageVerification = {
    checkedAt: new Date().toISOString(),
    url,
    ok: false,
    structureOk: false,
    httpStatus: null,
    titleFound: false,
    badge: null,
    bookingsClosedNotice: false,
    pickShowtimeCta: false,
    showtimeButtons: [],
    branchesOnPage: [],
    error: null,
  };
  if (!config.playwrightEnabled) return { ...base, error: "Playwright disabled (PLAYWRIGHT_ENABLED=false)" };
  if (running) return { ...base, error: "Page check already in progress" };
  running = true;
  let context: import("playwright").BrowserContext | null = null;
  try {
    const browser = await getBrowser();
    context = await browser.newContext({
      userAgent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 ${config.userAgent}`,
      locale: "en-US",
      timezoneId: "Asia/Dhaka",
    });
    const page = await context.newPage();
    // Skip heavy assets; we only need the DOM text.
    await page.route("**/*", (route) => {
      const t = route.request().resourceType();
      return ["image", "media", "font"].includes(t) ? route.abort() : route.continue();
    });
    const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
    base.httpStatus = resp?.status() ?? null;
    if (base.httpStatus === 404) {
      return { ...base, ok: true, structureOk: true, error: "Movie page returns 404 (not on the website)" };
    }
    // Wait for the client-rendered booking area to settle.
    await page
      .waitForFunction(
        () => {
          const t = document.querySelector("main")?.textContent ?? "";
          return /bookings open closer to release|no shows on this date|pick a showtime|showtimes by branch/i.test(t) &&
            !/loading/i.test(document.querySelector("main [aria-busy='true']")?.textContent ?? "");
        },
        undefined,
        { timeout: 25000 },
      )
      .catch(() => undefined);
    await page.waitForTimeout(2500); // let the shows request finish rendering

    const data = await page.evaluate(() => {
      const main = document.querySelector("main");
      const text = (main as HTMLElement | null)?.innerText ?? "";
      const h1 = main?.querySelector("h1")?.textContent ?? "";
      const timeRe = /\b\d{1,2}:\d{2}\s?(AM|PM)\b/i;
      const buttons = Array.from(main?.querySelectorAll("button[aria-label]") ?? [])
        .map((b) => b.getAttribute("aria-label") ?? "")
        .filter((l) => timeRe.test(l) && !/\(started\)/i.test(l));
      const branches = Array.from(main?.querySelectorAll("h2,h3,h4") ?? [])
        .map((h) => (h.textContent ?? "").trim())
        .filter((t) => /,|cineplex|mall|tower|square|arcade|museum|centrepoint/i.test(t) && t.length < 90);
      const badge = /\b(Coming Soon|Now Showing)\b/i.exec(text.slice(0, 400))?.[1] ?? null;
      return {
        docTitle: document.title,
        finalUrl: location.href,
        snippet: (text || document.body?.innerText || "").replace(/\s+/g, " ").slice(0, 240),
        h1,
        badge,
        closed: /bookings open closer to release/i.test(text),
        pick: /pick a showtime/i.test(text),
        section: /showtimes by branch/i.test(text),
        buttons,
        branches,
      };
    });
    if (/attention required|just a moment|cloudflare/i.test(data.docTitle) || /you have been blocked|verify you are human/i.test(data.snippet)) {
      // The site's bot protection refused this server. We do NOT try to get around it.
      return {
        ...base,
        blocked: true,
        error: "Blocked by Star Cineplex's Cloudflare protection from this server's network; page check skipped (not bypassed). JSON data checks are unaffected.",
      };
    }
    const want = title ? title.toLowerCase().replace(/[^a-z0-9]+/g, "") : "";
    const got = data.h1.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const titleFound = want ? got.length > 0 && (got.includes(want) || want.includes(got)) : new RegExp(config.movieMatch, "i").test(data.h1);
    const structureOk = titleFound && data.section && (data.closed || data.pick || data.buttons.length > 0);
    const result: PageVerification = {
      ...base,
      ok: true,
      structureOk,
      titleFound,
      badge: data.badge,
      bookingsClosedNotice: data.closed,
      pickShowtimeCta: data.pick,
      showtimeButtons: data.buttons.slice(0, 200),
      branchesOnPage: Array.from(new Set(data.branches)).slice(0, 20),
      error: structureOk
        ? null
        : `Movie page did not contain the expected title/booking section (title=${titleFound}, section=${data.section}, ` +
          `bookingText=${data.closed || data.pick}, times=${data.buttons.length}). Page: "${data.docTitle}" ${data.finalUrl} | ${data.snippet}`,
    };
    if (!result.structureOk) log.warn("Page check: unexpected content", { h1: data.h1, error: result.error });
    return result;
  } catch (err) {
    const msg = (err as Error).message ?? String(err);
    log.warn("Page verification failed", { error: msg.slice(0, 300) });
    if (/Executable doesn't exist|browserType.launch/i.test(msg)) {
      return { ...base, error: "Chromium not installed. Run `npx playwright install chromium` (see README)." };
    }
    return { ...base, error: msg.slice(0, 300) };
  } finally {
    running = false;
    if (context) await context.close().catch(() => undefined);
  }
}

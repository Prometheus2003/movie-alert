# 🎬 Doomsday Watch: Star Cineplex ticket alerts for *Avengers: Doomsday*

A personal monitor that watches **Star Cineplex Bangladesh** (https://starcineplex.com) every 2 minutes and sends you a **Telegram message the moment Avengers: Doomsday tickets can be booked**. It also alerts you when new showtimes, dates or branches appear. A live dashboard shows what the official site currently publishes.

- **Real data only.** Everything comes from Star Cineplex's own public website data. Showtimes and booking links are never invented. Each booking link is the official seat page for that show (`https://starcineplex.com/shows/<showId>/seats`).
- **Never buys tickets** and never sees payment details. It only tells you when to go and book.
- **Fails loudly.** If the site can't be reached or its structure changes, you get a 🔴 error alert. It never quietly reports "no tickets".

---

## How it works (what was found when inspecting the site)

`starcineplex.com` is a Next.js app. Its pages load data in the browser from Star Cineplex's public JSON API (`api.kichole.com`, the ticketing platform behind the site). The monitor reads the same public, anonymous endpoints the movie page uses:

| Data | Endpoint (public GET, no login) |
|---|---|
| Film details / status | `/catalog/api/movies/avengers-doomsday` (falls back to searching `/catalog/api/movies` for "Avengers Doomsday" variations) |
| Showtimes, seat counts, sale status | `/inventory/api/shows?movieId=<id>` |
| Branches & halls | `/catalog/api/venues`, `/catalog/api/halls` |

**Playwright** (headless Chromium) also opens the real movie page, `https://starcineplex.com/movies/avengers-doomsday`, and reads what a visitor sees: the *Coming Soon / Now Showing* badge, the *"Bookings open closer to release"* notice, and the showtime buttons under *Showtimes by branch*. It's used to:
1. **verify** the page before a "tickets are live" alert (the alert says whether the page confirmed it),
2. **detect layout changes** (every 15 min), and
3. act as a **fallback** if the JSON API goes down (it alerts you if showtimes appear on the page).

> **Cloud hosts:** Star Cineplex's Cloudflare protection blocks headless browsers coming from datacenter networks such as Railway's. When that happens the monitor marks the page check as *blocked*, does **not** try to get around it, retries it every 6 hours, and keeps working from the JSON data, which isn't blocked. The page check works from home/residential connections.

A show counts as **bookable** only when the site marks it `Selling`, it hasn't started, online sales haven't closed, seats are left, and it isn't counter-only.

> At the time of writing (7 Dec 2026) the site lists Avengers: Doomsday as **Coming Soon**, Bangladesh release **18 Dec 2026**, with "Bookings open closer to release". No sellable shows yet.

### What triggers a Telegram alert

| Event | Message |
|---|---|
| Film appears on Star Cineplex | 👀 *…is on Star Cineplex* |
| **Booking opens** (first bookable show) | 🎬 **AVENGERS: DOOMSDAY TICKETS ARE LIVE!** with cinema, date, time, seats, the booking link, and every bookable show grouped by branch |
| New showtimes added | 🆕 separate *New showtimes* message |
| A date becomes bookable | 📅 *New dates are bookable* |
| Another branch starts showing it | 🏢 *More branches are showing…* |
| Sold-out/closed shows become bookable again | 🟢 *Seats available* |
| Listing status / BD release date changes | 🔔 |
| 3 failed checks in a row, or data/page structure changed | 🔴 / 🛠️ error alert, then ✅ when it recovers |

**No duplicates:** each fact has a stable key in the database (for example `booking_open:<movie>:<shows>` or `new_branches:<movie>:<venue>`), so an alert is sent once, even after restarts. Sold-out shows and cancellations are kept in the history but don't ping you.

**Preferences:** in the dashboard you can pick preferred branches and time windows (morning/afternoon/evening/night). These filter *new showtime / date / branch* alerts. The main **"tickets are live"** alert is always sent, with your preferred shows listed first.

---

## Project layout

```
backend/     Node.js + Express + TypeScript monitor (Playwright, SQLite via node:sqlite, Telegram)
  src/sources/starApi.ts      reads official public JSON + validates its structure
  src/sources/pageVerifier.ts Playwright check of the real movie page
  src/diff.ts                 compares snapshots → change events (pure, unit-tested)
  src/notifier.ts             de-duplication, preferences, Telegram delivery + retries
  src/monitor.ts              scheduler, retries, error streaks, restart recovery
  src/server.ts               REST API for the dashboard + /health
frontend/    Next.js 15 + TypeScript + Tailwind + Framer Motion dashboard
```

---

## 1. Run it locally

Requirements: **Node.js 22.13+** (uses the built-in `node:sqlite`; no native modules to compile).

```powershell
cd backend
npm install
npx playwright install chromium
copy .env.example .env
```
Edit `backend/.env`: set `ADMIN_TOKEN` (any long random string) plus the Telegram values (next section). Then:

```powershell
npm run dev
```

In a second terminal:

```powershell
cd frontend
npm install
copy .env.example .env.local
npm run dev
```

Open http://localhost:3000, paste your `ADMIN_TOKEN` into the **Admin token** box to unlock the controls, and press **Check Now**.

Handy commands (in `backend/`):

| Command | What it does |
|---|---|
| `npm run check:once` | One check, printed to the terminal (`-- --page` adds the Playwright page check) |
| `npm test` | Unit tests for change detection, de-duplication, preferences and message format |
| `npm run telegram:chat-id` | Shows your Telegram chat id |
| `npm run telegram:test` | Sends a test Telegram message |

---

## 2. Create and connect your Telegram bot

1. In Telegram, open **@BotFather** → send `/newbot` → choose a name and a username ending in `bot`.
2. BotFather replies with a **token** like `123456789:AA…`. Put it in `backend/.env` as `TELEGRAM_BOT_TOKEN=`.
3. Open your new bot in Telegram and press **Start** (or send "hi"). Bots can't message you until you do this.
4. In `backend/`, run:

   ```powershell
   npm run telegram:chat-id
   ```

   It prints `TELEGRAM_CHAT_ID=…`. Copy that line into `.env`.
   *(Alternative: open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser and read `message.chat.id`.)*
   *For a group: add the bot to the group, send a message there, and use the negative id that's printed.*
5. Test it:

   ```powershell
   npm run telegram:test
   ```

   You can also use **Send test message** in the dashboard.

Telegram alerts can be switched on/off from the dashboard without restarting. While they're off, alerts are still recorded (status `suppressed`) and not sent later. If Telegram itself is down, failed alerts are retried automatically for up to 6 hours.

---

## 3. Deploy so it runs 24/7

The **backend must run on an always-on host** with a persistent disk (it holds the scheduler and the SQLite history). The dashboard is a static Next.js app, so Vercel is a good fit. Monitoring keeps running when your browser is closed.

> **Auto-deploy:** once the repo is connected to Railway (Root Directory `backend`) and to Vercel (Root Directory `frontend`), every push to `main` redeploys both automatically.

### Backend on Railway (recommended)
1. Push this repo to GitHub.
2. Railway → **New Project → Deploy from GitHub repo** → in the service **Settings** set **Root Directory** to `backend`. Railway picks up `backend/railway.json` + `Dockerfile` (Node 22 + Chromium).
3. **Add a Volume** to the service, mounted at `/data`.
4. **Variables:** `ADMIN_TOKEN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `CORS_ORIGINS=https://<your-dashboard>.vercel.app`, `DATABASE_PATH=/data/movie-alert.db`. Everything else has sensible defaults (see `.env.example`).
5. **Networking → Generate Domain.** Check that `https://<backend>.up.railway.app/health` returns `{"ok":true,…}`.

Keep it to **one replica**, because two instances would both send alerts.

### Backend on Render
`render.yaml` is a ready Blueprint (Docker, `/data` disk, health check). Use at least the **Starter** plan; free instances sleep and can't keep a disk. Set `TELEGRAM_*` and `CORS_ORIGINS` when prompted.

### Backend on any VPS / home server
```powershell
docker compose up -d --build
```
This uses `docker-compose.yml`: restarts automatically, with data in a named volume. Without Docker, run `npm ci && npm run build && npx playwright install --with-deps chromium && npm start` under a process manager such as pm2 or systemd.

### Dashboard on Vercel
1. Vercel → **Add New Project** → import the repo → **Root Directory: `frontend`** (Next.js is auto-detected).
2. Environment variable: `NEXT_PUBLIC_API_URL=https://<your-backend-domain>`.
3. Deploy, then put the Vercel URL into the backend's `CORS_ORIGINS`.

---

## Reliability features

- **Persistent monitoring:** the on/off state lives in the database, so after a crash, redeploy or reboot the server resumes checking by itself. A watchdog restarts the scheduler if it ever stalls, and checks interrupted by a restart are marked as such.
- **Retries & rate limiting:** each request has a 20 s timeout and 3 attempts with exponential backoff, and it honours `Retry-After`/429. Checks run every 120 s ± 10 s jitter (minimum 60 s). "Check Now" is limited to once per 20 s. Playwright loads one page every 15 min and blocks images/fonts.
- **Structure-change detection:** every response is validated (required fields, types, date/time formats). Anything unexpected fails the check as a *structure* error and alerts you immediately. An empty catalogue is treated as an error, never as "film not listed". The Playwright check also alerts if the page no longer has the expected title or booking section.
- **Never assumes "no tickets" on failure:** a failed check doesn't overwrite the last good data. The dashboard turns 🔴 and says availability is *unknown*.
- **Health checks:** `GET /health` returns status, last successful check, failure streak and next check time (used by Docker/Railway/Render). You can also point an external uptime monitor (e.g. UptimeRobot) at it.
- **Logging:** structured logs go to stdout and to the database (last 5,000 entries), viewable under **Logs** in the dashboard (requires the admin token).

## Dashboard

Status indicators: 🟡 Monitoring (tickets not available yet) · 🟢 Tickets Available · 🔴 Monitoring Error · 🔵 Showtimes Announced · ⚪ Stopped.

The dashboard shows: movie info from the site, last successful check, a countdown to the next check, ticket availability, every branch, dates and showtimes (bookable times link straight to the official seat page), monitoring history, detected changes, notification history and logs. Controls: Start/Stop, Check Now, Telegram on/off and test, preferred branches and showtimes.

## API

| Method | Path | Auth |
|---|---|---|
| GET | `/health` | none |
| GET | `/api/state`, `/api/checks`, `/api/events`, `/api/notifications` | none (read-only, no secrets) |
| GET | `/api/logs?level=error` | admin |
| POST | `/api/monitor/start`, `/api/monitor/stop`, `/api/monitor/check` | admin |
| POST | `/api/settings` `{ telegramEnabled?, preferences?: { branches: [venueId], timeWindows: ["evening"] } }` | admin |
| POST | `/api/telegram/test` | admin |

Admin = header `Authorization: Bearer <ADMIN_TOKEN>`.

## Responsible use

- Only public, anonymous GET requests: the same ones the website makes for any visitor. No login, cookies, CAPTCHA solving or anti-bot workarounds. If the site starts blocking requests, the monitor reports an error; it doesn't try to get around the block.
- About 1 request burst per 2 minutes, plus one page load per 15 minutes. Please don't lower the interval aggressively.
- Not affiliated with Star Cineplex, Marvel Studios or Disney. The dashboard poster is an original typographic placeholder, not studio artwork.
- If the site's terms change to prohibit automated access, stop the monitor.

## Watching a different film

Set `MOVIE_SLUG` (from the film's URL on starcineplex.com), `MOVIE_TITLE` and `MOVIE_MATCH_REGEX` in `backend/.env`, then restart the backend.

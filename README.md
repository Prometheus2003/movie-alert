# 🎬 Movie Alert: Star Cineplex ticket monitor for any film

A personal monitor for **Star Cineplex Bangladesh** (https://starcineplex.com). Browse everything Star Cineplex lists or has coming up, add any films to **your watchlist** (even ones that aren't listed yet), and get a **Telegram message the moment tickets can be booked**. You also hear about new showtimes, dates and branches, and about new films Star Cineplex adds. A live dashboard shows what the official site currently publishes for every film you watch.

It started as a single-film monitor for *Avengers: Doomsday*. That film is migrated into the watchlist automatically and keeps all its history.

- **Real data only.** Everything comes from Star Cineplex's own public website data. Showtimes and booking links are never invented. Each booking link is the official seat page for that show (`https://starcineplex.com/shows/<showId>/seats`).
- **Never buys tickets** and never sees payment details. It only tells you when to go and book.
- **Fails loudly.** If the site can't be reached or its structure changes, you get a 🔴 error alert. It never quietly reports "no tickets".

---

## How it works (what was found when inspecting the site)

`starcineplex.com` is a Next.js app. Its pages load data in the browser from Star Cineplex's public JSON API (`api.kichole.com`, the ticketing platform behind the site). The monitor reads the same public, anonymous endpoints the movie page uses:

| Data | Endpoint (public GET, no login) |
|---|---|
| Full catalogue (Now Showing + Coming Soon, exactly what the site lists) | `/catalog/api/movies?listing=active&orgId=<Star Cineplex org id>` |
| Film details | `/catalog/api/movies/<slug>` |
| Showtimes, seat counts, sale status | `/inventory/api/shows?movieId=<id>` |
| Branches & halls | `/catalog/api/venues`, `/catalog/api/halls` |

**Playwright** (headless Chromium) also opens the real movie page (e.g. `https://starcineplex.com/movies/avengers-doomsday`) and reads what a visitor sees: the *Coming Soon / Now Showing* badge, the *"Bookings open closer to release"* notice, and the showtime buttons under *Showtimes by branch*. It's used to:
1. **verify** the page before a "tickets are live" alert (the alert says whether the page confirmed it),
2. **detect layout changes** (every 15 min), and
3. act as a **fallback** if the JSON API goes down (it alerts you if showtimes appear on the page).

> **Cloud hosts:** Star Cineplex's Cloudflare protection blocks headless browsers coming from datacenter networks such as Railway's. When that happens the monitor marks the page check as *blocked*, does **not** try to get around it, retries it every 6 hours, and keeps working from the JSON data, which isn't blocked. The page check works from home/residential connections.

A show counts as **bookable** only when the site marks it `Selling`, it hasn't started, online sales haven't closed, seats are left, and it isn't counter-only.

**One monitoring round** (every 2 minutes by default, configurable in Settings) reads the catalogue **once**, matches it against your watchlist, then fetches showtimes for each watched film in turn, with a short pause between films. Ten watched films cost about 11 small requests per round. Films you paused or removed cost nothing.

> At the time of writing (7 Dec 2026) the site lists 16 films (9 Now Showing, 7 Coming Soon). Avengers: Doomsday is **Coming Soon**, BD release **18 Dec 2026**, with no sellable shows yet.

### What triggers a Telegram alert

Every message names the film. Each watched film has its own switches (Watchlist → *Details & settings*), and new films start from the defaults in **Settings**.

| Event | Per-movie switch | Message |
|---|---|---|
| You add a film | (always) | 🎬 *MOVIE ALERT: TITLE · Now monitoring this film* with its current status |
| A watched title appears on Star Cineplex | Movie listed | 👀 *…is on Star Cineplex* |
| BD release date announced / changed | Release date | 📅 |
| **Booking opens** | Booking opens | 🎬 **MOVIE ALERT: TITLE · Booking is now OPEN!** with cinema, date, showtime, seats, a 🎟️ BOOK NOW button and every bookable show by branch |
| A date becomes bookable, seats come back | Tickets available | 📅 / 🟢 |
| New showtimes added | New showtimes | 🆕 |
| Another branch starts showing it | New branches | 🏢 |
| Sold out / booking closed / cancelled | Availability changes (off by default) | ⚪ |
| Star Cineplex adds a film you **don't** watch | Settings → *New movie alerts* | 🚨 **NEW MOVIE ADDED!** with status, release date and booking state |
| 3 failed rounds in a row, or the data structure changed | (always) | 🔴 / 🛠️, then ✅ when it recovers |

A per-film master switch mutes a film while still monitoring it. **Pause** stops checking it. **Remove** stops monitoring it, but its history is kept.

**No duplicates:** each fact has a stable key in the database (for example `booking_open:<movie>:<shows>`, `new_movie:<movie>`, `watch_added:<entry>`), so an alert is sent once, even after restarts or redeploys. Adding a film sends one "now monitoring" summary and never replays its past history. The first time the catalogue is read, its existing films are recorded silently, so you don't get 16 "new movie" alerts.

**Branch and time filters** (Settings) apply to every film. They filter *new showtime / date / branch* alerts. The main **booking-open** alert is always sent, with your preferred shows listed first.

---

## Project layout

```
backend/     Node.js + Express + TypeScript monitor (Playwright, SQLite via node:sqlite, Telegram)
  src/sources/starApi.ts      reads official public JSON (catalogue, shows, venues) + validates its structure
  src/sources/pageVerifier.ts Playwright check of the real movie page
  src/db.ts                   SQLite schema + versioned migrations (v1 original, v2 multi-movie)
  src/store.ts                catalogue, watchlist, per-movie preferences, jobs, showtime history
  src/diff.ts                 compares snapshots → change events (pure, unit-tested)
  src/notifier.ts             de-duplication, preferences, Telegram delivery + retries
  src/monitor.ts              multi-movie engine: scheduler, retries, error streaks, restart recovery
  src/server.ts               REST API for the dashboard + /health
  test/                       unit tests (diff/format) + end-to-end scenario tests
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

Open http://localhost:3000, go to **Settings**, paste your `ADMIN_TOKEN` into the **Admin token** box to unlock the controls, then add films from **Discover**.

Handy commands (in `backend/`):

| Command | What it does |
|---|---|
| `npm run check:once` | One single-film check of `MOVIE_SLUG`, printed to the terminal (`-- --page` adds the Playwright page check) |
| `npm test` | Unit + end-to-end scenario tests (see *Tests*) |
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

Five sections, also reachable as `#home`, `#discover`, `#watchlist`, `#notifications`, `#settings`:

- **Home:** films monitored, films with tickets, upcoming/waiting, catalogue size, a big banner for every watched film whose tickets are live, a watchlist strip, recent changes and the latest notifications.
- **Discover:** the whole Star Cineplex catalogue with real posters (All / Now showing / Upcoming), search with autocomplete, one-click *Add to watchlist*, and **Monitor a title before it's listed** for films that aren't on the site yet.
- **My Watchlist:** each film's status (🟡 Monitoring / Not listed yet · 🔵 Showtimes announced · 🟢 Tickets available · 🔴 Check failing · ⏸️ Paused), release date, booking state, last check, the next bookable show (links straight to the official seat page), an alerts switch, pause/resume and remove. **Details** opens a panel with dates and showtimes by branch, the per-movie notification switches, and history (changes, alerts sent, showtime history, checks).
- **Notifications:** every alert, filterable by film and by type, with delivery status.
- **Settings:** Start/Stop, Check Now, admin unlock, Telegram on/off and test, monitoring frequency (1 min to 1 h), new-movie alerts on/off, default notification preferences, preferred branches and time windows, plus monitoring history, detected changes and logs.

## API

| Method | Path | Auth |
|---|---|---|
| GET | `/health` | none |
| GET | `/api/state` (status, stats, watchlist, settings) | none |
| GET | `/api/movies?filter=all\|now\|upcoming&q=`, `/api/movies/search?q=` (autocomplete), `/api/movies/:id` (details + showtimes) | none |
| GET | `/api/watchlist`, `/api/watchlist/:id` (+ shows, checks, events, notifications, showtime history) | none |
| POST | `/api/watchlist` `{ movieId }` or `{ title }` (+ optional `prefs`) | admin |
| PATCH | `/api/watchlist/:id` `{ prefs?: {enabled, onListed, onReleaseDate, onBookingOpen, onTicketsAvailable, onNewShowtimes, onNewBranches, onAvailabilityChange}, paused? }` | admin |
| DELETE | `/api/watchlist/:id` | admin |
| GET | `/api/checks`, `/api/events?movieId=`, `/api/notifications?movieId=&type=`, `/api/notifications/types` | none (read-only, no secrets) |
| GET | `/api/logs?level=error` | admin |
| POST | `/api/monitor/start`, `/api/monitor/stop`, `/api/monitor/check` | admin |
| POST | `/api/settings` `{ telegramEnabled?, checkIntervalSeconds? (60–3600), notifyNewMovies?, defaultPrefs?, preferences?: { branches, timeWindows } }` | admin |
| POST | `/api/telegram/test` | admin |

Admin = header `Authorization: Bearer <ADMIN_TOKEN>`. Read-only endpoints expose only public cinema data and your watchlist.

## Database

SQLite (`node:sqlite`, WAL mode). The schema is versioned in `schema_migrations`, and migrations run automatically on start. Nothing is dropped.

| Table | Purpose |
|---|---|
| `movies` | Every film ever seen in the Star Cineplex catalogue (unique on Star's id): title, poster, synopsis, genres, formats, release dates, listing state, first/last seen |
| `watchlist` | Your watched films (UserWatchlist). Linked to `movies` once listed, or a free-text title waiting for a match. Partial unique indexes stop duplicate active entries, and removal is a soft delete. |
| `notification_preferences` | Per-film switches (FK → watchlist, cascade) |
| `monitoring_jobs` | Per-film monitoring state: status, last check/success, failure streak, counts, last good snapshot |
| `booking_availability` | Latest known state of every show (seats, bookable, price) per film |
| `showtime_history` | Append-only log of show changes (added, became bookable/unbookable, status changed, removed) |
| `movie_checks` | Per-film result of each monitoring round |
| `notifications` | Notification history (now with `movie_id`/`watch_id`), deduplicated by `dedupe_key` |
| `checks`, `events`, `snapshots`, `settings`, `logs` | From v1, unchanged (`events` gained `movie_id`/`watch_id`) |

**Upgrading from the single-film version:** just deploy. Migration v2 creates the new tables, takes the film from the last saved snapshot, puts it on the watchlist with its last known state (so nothing is re-announced), and links its existing alerts and change history to it. Existing env vars still work. `MOVIE_SLUG`/`MOVIE_TITLE` now only seed the watchlist of a **brand-new** database (turn off with `SEED_LEGACY_MOVIE=false`).

## Tests

```
cd backend && npm test
```

`test/diff.test.ts` covers change detection and message formatting. `test/scenarios.test.ts` runs the whole engine and REST API against an in-memory catalogue with a fake Telegram sender, covering: adding a film, adding several, no duplicate entries, search and filters, adding an unlisted title, detecting it appearing (plus *new movie* alerts), booking opening, new showtimes (and respecting per-film switches), correct per-film messages, no duplicate alerts, a failed check never being reported as "no tickets", removing a film stopping its requests, and a restart resuming with no repeated alerts. The fake data exists only in the tests. Production always reads the live site.

## Responsible use

- Only public, anonymous GET requests: the same ones the website makes for any visitor. No login, cookies, CAPTCHA solving or anti-bot workarounds. If the site starts blocking requests, the monitor reports an error; it doesn't try to get around the block.
- One catalogue request plus one request per watched film per round (2 minutes by default, never under 1 minute), spaced out, plus at most one page load per 15 minutes. The watchlist is capped (`MAX_WATCHLIST`, default 25).
- Not affiliated with Star Cineplex or any studio. Posters are loaded from Star Cineplex's own CDN for display only.
- If the site's terms change to prohibit automated access, stop the monitor.

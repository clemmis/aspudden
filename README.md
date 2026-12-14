# Hemma: home dashboard for the Denver frame

A static, low-power dashboard for a Denver PFF-1042LWMK3 (10.1", 1280×800) running Fully Kiosk Browser. It shows the clock, the weather, city-bound line 13 departures from Aspudden with disruption status, and a Spotify remote. It has four time-of-day modes. The UI is in Swedish.

| Morgon | Dag | Kväll |
|---|---|---|
| ![](docs/screenshots/01-morgon.png) | ![](docs/screenshots/02-dag.png) | ![](docs/screenshots/03-kvall.png) |
| **Natt (vila)** | **Natt (expanderad)** | **Störning** |
| ![](docs/screenshots/04-natt-vila.png) | ![](docs/screenshots/05-natt-expanderad.png) | ![](docs/screenshots/06-storning.png) |

All screenshots are in `docs/screenshots/`. The reference mockups are in `docs/reference/` (they show the oak frame, which the app does not render).

## Quick start

```bash
npm ci
npm run dev                                  # http://localhost:5173/home-dashboard/?demo=true&mode=day
npm test                                     # unit tests (Vitest)
npm run build && npx playwright test         # browser tests + screenshots against the built subpath
```

### Demo mode

Demo mode uses deterministic, clearly marked fictional data and freezes the clock. It never activates without `?demo=true`, and production never falls back to it.

```
?demo=true&mode=morning|day|evening|night
&scenario=normal|minor|major|suspended|cancelled|nodepartures|stalemetro|weatherfail|
          playing|paused|disconnected|nodevice|offline|nightexpanded|walk     (comma-separate to combine)
&manual=true        show the mode selector in manual state instead of "Auto · X"
&idle=3             (test hook) night inactivity timeout in seconds
```

## Architecture

```
src/
  services/   weather.ts transport.ts deviations.ts spotify.ts   provider calls + strict normalisers → typed models
              poller.ts      one loop per source: timeout, no overlap, exponential backoff, Retry-After, online/visibility recovery
              brightness.ts  software dim overlay + optional Fully Kiosk JS interface
  state/      prefs.ts (versioned, validated localStorage)  modes.ts (schedule/override logic)  app.ts (wiring)
  components/ Dashboard Clock Weather Metro Spotify ModeSelector NightScreen Views(expanded) Settings
  mock/       demo.ts (demo only; raw payloads go through the real normalisers)
  styles/     tokens.css themes.css layout.css
worker/       optional Cloudflare Worker SL proxy (not deployed)
```

- Preact and TypeScript. The only runtime dependency besides Preact is the handful of tree-shaken Lucide icons. The JS bundle is about 30 KB gzipped and the CSS about 5 KB.
- The 1280×800 design is expressed in `rem`, and `html { font-size: min(1.25vw, 2vh) }` scales it to whatever CSS viewport the frame reports. Tests cover 1024×600, 962×601 and 1280×752.
- Polling intervals are 60 s for departures, 60 s for line 13 deviations (station and planned queries every 5th cycle), 15 min for weather, and 12 s, 45 s or 90 s for Spotify (playing, paused or idle). Departures, deviations and Spotify pause while night mode is idle. Countdowns are recomputed locally at each minute boundary. The Spotify progress bar is a CSS transform transition, so nothing ticks every second on the dashboard.
- Deploy safety: the service worker revalidates `index.html` on every load, the dark background is inlined in the HTML, and `public/boot-guard.js` reloads with a cache-buster if the app hasn't started within 10 s (at most 3 tries per 10 min). A cached page from an older deploy therefore can't leave the frame white.
- Stale data: after 2 min (departures), 3 min (deviations) or 60 min (weather) the card shows "Ej uppdaterad". "Normal trafik" is shown only after a successful deviations check less than 3 minutes old with no relevant active disruption. Otherwise the card shows "Trafikstatus ej tillgänglig".

## Data sources and what is verified

| Item | Status |
|---|---|
| SL Transport `/v1/sites`, `/v1/sites/{id}/departures` | Written against Trafiklab docs. **Not called live from the build environment** (its network policy blocks SL). |
| Stations | Fixed, verified profiles in `src/config/defaults.ts`, chosen under Settings → Tunnelbana. **Aspudden**: site 9293 (ASU), line 13, Ropsten-bound = `direction_code` 1. **Blackeberg**: site 9105 (BLB), lines 17/18/19, city-bound (Skarpnäck/Hagsätra/Farsta strand) = `direction_code` 2, Hässelby strand/Vällingby = 1. Both verified live on 2026-12-14 with the *SL API probe* workflow. No runtime site-list lookup, so the frame never downloads the 1.3–1.6 MB `/v1/sites`. To add a station, verify its site ID with the probe first, then add a profile. |
| Direction | The app learns the city-bound code from departures whose destination is known to pass T-Centralen (the profile's `serves` list). A departure is shown only if its destination proves that. Short-turners are excluded and counted in the expanded view. A manual override is available in Settings. |
| SL Deviations `/v1/messages` | Queried by `transport_mode=METRO` every cycle, plus `site=` and `future=true` every fifth. Results are deduplicated on `deviation_case_id`, keeping the highest `version`. Relevance: messages on the profile's lines that are line-wide or touch the stretch from the station to T-Centralen, plus station-level notices at the home station. Severity is read from the Swedish text. Lift and escalator notices are info and don't affect the status. |
| CORS for SL | Verified on 2026-12-14: Transport and Deviations both send `Access-Control-Allow-Origin: *`, so no proxy is needed. Rapid repeat calls can get HTTP 429, which the app honours with backoff. `scripts/api-probe.mjs` (manual workflow *SL API probe*) re-checks this from GitHub's runners. |
| Open-Meteo | Sends `Access-Control-Allow-Origin: *`. Uses `timeformat=unixtime` and `timezone=Europe/Stockholm`. Attribution (CC BY 4.0) is shown in the weather view and in Settings. |
| Spotify | PKCE. The player endpoints are still available to development-mode apps after the February 2026 changes. |

## Spotify setup

1. You need **Spotify Premium** on the account that owns the developer app. Since 11 Feb / 9 Mar 2026, development-mode apps require it, each developer gets **one** development-mode client ID, and each app allows **at most 5 allowlisted users**.
2. On developer.spotify.com, create an app with the Web API enabled. Add the redirect URI **exactly** as Settings → Spotify shows it, for example `https://USERNAME.github.io/home-dashboard/`. For local development, add `http://127.0.0.1:5173/home-dashboard/`. Spotify does not accept `localhost`.
3. Add your Spotify account under *User Management*.
4. Give the app the Client ID, which is a public identifier and not a secret. There are three ways:
   - Open `https://clemmis.github.io/aspudden/?sp_client=YOUR_CLIENT_ID` once on the frame, for example via Fully's Remote Admin → *Load URL* from a laptop. The app stores the ID and removes the parameter from the URL.
   - Set the `SPOTIFY_CLIENT_ID` repository variable and redeploy. The ID is then built in.
   - Type it into Settings → Spotify. The field commits on Enter or when you leave it.
5. On the frame, go to Settings → Spotify → *Anslut Spotify*. You log in once and the app refreshes tokens on its own after that.

The requested scopes are `user-read-playback-state`, `user-read-currently-playing`, `user-modify-playback-state`, `playlist-read-private` and `playlist-read-collaborative`, and nothing else. The app is a remote control for Connect devices and never plays audio on the frame. If you connected before the playlist scopes were added, press *Anslut igen* once.

### Playlist categories and volume

The Spotify card has ten category icons (Mysigt, Middag, Taylor Swift, Svenskt, Emo, Dans (EDM), Folk, Rock, Country, Jobb). Tapping one starts a random playlist from it; tapping the card opens the Spotify view, which also has *Favoriter* (starred) and *Liked Songs*. Each category is a list of searches in `src/config/defaults.ts` → `MUSIC_CATEGORIES` (playlist searches, plus album searches for specific albums such as folklore). Personal-tier apps get at most 10 results per search, so each query runs once and the results are interleaved, then cached on the frame for 24 hours. The browse-categories endpoints were removed for these apps. Tapping a playlist plays it on the device that's already playing. If nothing is playing, it uses the speaker named below.

Volume comes from the active device's `volume_percent`. The card shows it, and the Spotify view has −/+ buttons and a slider (`PUT /me/player/volume`). Devices that don't support remote volume show a note instead.

### Playlist quick buttons

When nothing is playing, the Spotify card shows up to four playlists. Tapping one starts it on the speaker named in Settings → Spotify → *Högtalare för snabbknappar* (default `Living Room speaker`, matched case-insensitively against `/me/player/devices`). Pin favourites in Settings; with none pinned, the first four of `/me/playlists` are used.

Google Cast speakers often drop out of Spotify's device list when they've been idle, and Spotify has an open, intermittent bug where Cast devices don't show in Connect at all. The app therefore tries the speaker's last known device ID once. If that fails too, it says so and asks you to pick the speaker once in the Spotify app on your phone. It never starts playback on a different device instead.

**Token storage risk.** The refresh token is stored in `localStorage` so the kiosk survives reloads unattended. Anyone with ADB or physical access to the WebView's storage can read it and control playback on your account with those three scopes. It cannot read your email, your library or your payment details. Tokens never appear in URLs, logs or the service-worker cache, and OAuth parameters are stripped from the URL after the callback. If that risk is unacceptable, the alternative is a small backend, for example a Worker with KV, that holds the refresh token and returns only short-lived access tokens to an origin-locked page. That isn't built, because it adds hosting and secrets for limited gain on a home device.

## Deploy to GitHub Pages

1. Create the repository (for example `home-dashboard`) and push.
2. Go to Settings → Pages → Source and choose **GitHub Actions**.
3. Optionally set the repository variables `SPOTIFY_CLIENT_ID` and `PROXY_ORIGIN`.
4. The workflow `.github/workflows/deploy.yml` runs lint, typecheck, unit tests, build, Playwright tests against the subpath, and then deploys. `VITE_BASE` is set from the repository name.

## Optional SL proxy (Cloudflare Worker)

Use this only if SL blocks CORS. In `worker/`, set `ALLOWED_ORIGINS` in `wrangler.toml` to your Pages origin, then run `npx wrangler deploy`. The worker allows only three SL paths with validated parameters, caches at the edge, rate-limits per IP, and needs no secrets. Then set the proxy URL in Settings → Tunnelbana, and set `PROXY_ORIGIN` as a repository variable so the CSP allows it.

## Configuration

Settings is reached from the mode selector (tap the pill, then the gear). Preferences are stored in `localStorage` under `hemma.prefs`, using schema v1 and validated field by field. The defaults are:

- Schedule: Morgon 06:00, Dag 09:30, Kväll 17:00, Natt 22:30 (Europe/Stockholm, DST-safe), with an optional sunset-based evening.
- Night: back to idle after 60 s of inactivity. With a details view open, it waits 5 min.
- A manual mode stays on until you choose Auto. You can also set it to expire after 30 min, after 60 min, or at the next scheduled change.
- Transport: Aspudden, line 13, 3 departures (2 in Kväll/Natt), walking time off, 2 min margin.
- Weather: label "Stockholm", 59.3064 N, 18.0015 E (near Aspudden T-bana), Celsius, refresh every 15 min.
- Brightness targets: Morgon 70, Dag 60, Kväll 35, Natt 12 %. These apply only if Fully's JS interface is enabled.

## Device setup

See [docs/fully-kiosk.md](docs/fully-kiosk.md).

## Known limitations

- The SL integration hasn't been exercised against live responses yet (see the verification table). The field names follow Trafiklab's documentation. The first live run should be checked in Settings → System.
- Deviation severity comes from Swedish keywords, because SL exposes no structured severity field. A wording SL hasn't used before falls back to "Mindre förseningar" when it is scoped to line 13.
- "Active" means currently published. SL sometimes publishes planned works days ahead, so those can show as active.
- The deviations API exposes no per-direction information, so a disruption on the line affects the city-bound status even if it concerns the other direction.
- The Spotify logo is the simple-icons glyph in white, which the brand guidelines allow. Swap it for the official asset from Spotify's design guidelines if you prefer.
- The build target is `es2018`/`chrome64` until the frame's WebView version is known.
- Software dimming does not lower the backlight. Hardware brightness needs Fully PLUS with the JS interface enabled.
- The 24–72 h soak test and the performance check on the RK3126C are pending until the app runs on the device.

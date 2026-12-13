# Now Playing for X (Beta)

![Now Playing for X (Beta)](assets/banner.jpg)

Show what you're listening to on **X** (x.com / twitter.com): a compact music note beside the profile picture, a music note badge on
avatars in your timeline, and a Discord-style "Listening to ..." card. It works with **Spotify, Apple Music, SoundCloud, YouTube Music, and Windows desktop players** (via the optional Windows SMTC helper), plus an optional Last.fm profile link.

```
shared/     TypeScript types, parsers, bio formatter, time helpers, Spotify & local media parsers
server/     Lightweight Node.js sync backend (presence heartbeats, batch lookups, saved Last.fm username)
worker/     The same backend for Cloudflare Workers + KV (free tier, always on, HTTPS)
extension/  Manifest V3 browser extension (Vite build → extension/dist)
companion/  Optional Windows 10/11 system tray helper (reads Windows SMTC media controls)
```

## Install from GitHub Release (for friends)

The extension talks to a free hosted sync server (`https://x-music-activity.johnremover.workers.dev`), so you don't need to run anything yourself.

1. Download **now-playing-for-x-v0.1.3.zip** from the [latest release](https://github.com/johnremover/now-playing-for-x/releases/latest) and unzip it somewhere permanent (Chrome loads it from that folder).
2. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the unzipped folder (the one that contains `manifest.json`).
4. Open `x.com` while logged in (or click **Detect from x.com** in Settings) so the extension links your `@handle` — switching between main and alt accounts on X is supported automatically.
5. Play music on Spotify, Apple Music, SoundCloud, or YouTube Music in a browser tab — or link your own free Spotify Client ID in Settings / run the optional Windows helper for desktop players.

To update, download the newer zip, replace the folder contents, and click the reload icon on the extension card.

## Quick start

```powershell
cd C:\Dev\XMusicActivity
npm install
npm test          # unit + API tests (vitest)
npm run build     # typecheck everything, build server/dist and extension/dist
```

### Load the extension (Chrome / Brave / Edge)

1. Open the extensions page: `chrome://extensions`, `brave://extensions` or `edge://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick `C:\Dev\XMusicActivity\extension\dist`.
4. The settings page opens. Enter your X handle (and a Last.fm username if you want a profile link on your card).
5. To preview right away, turn on **Demo / self-preview mode** (popup or settings). Then open x.com: profiles get a
   music note beside the profile picture, and about half the avatars in your timeline get a music note badge. You don't need a server for this.

After running `npm run build` again, click the reload icon on the extension card.

### Start the backend

```powershell
cd C:\Dev\XMusicActivity\server
copy .env.example .env      # optional: change PORT / DATA_DIR / HOST
npm start                   # http://localhost:8787
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | Listen port (set the extension backend URL to `http://localhost:8787` to use a local server) |
| `HOST` | `127.0.0.1` | Use `0.0.0.0` when you deploy it for other people |
| `DATA_DIR` | `./data` | Where `settings.json` (handles and linked Last.fm usernames) is stored |
| `PRESENCE_TTL_SECONDS` | `90` | A presence expires this long after its last heartbeat |
| `ALLOWED_ORIGINS` | `*` | Optional comma-separated CORS allow-list |

Other people only see your activity if they run the extension pointed at the **same backend**. For friends to see you, deploy
`server/` somewhere public (any Node 20+ host) and set its URL in settings. A custom backend URL asks for host permission when you save it.

### Deploy the backend on Cloudflare Workers (free)

`worker/` implements the exact same API as `server/` on Cloudflare Workers, storing data in one KV namespace (`PRESENCE_KV`):
`presence:<handle>` (expires with the track TTL) and `profile:<handle>` (linked Last.fm username and the hashed write token).

```bash
cd worker
npx wrangler login
npx wrangler kv namespace create PRESENCE_KV    # prints an id: paste it into wrangler.toml
npx wrangler deploy                             # prints https://x-music-activity.<your-subdomain>.workers.dev
```

The extension already defaults to the hosted instance above; to use your own, set your URL as the backend URL in the extension settings. Check it with `GET <url>/health`.
Notes: KV's free tier allows 1,000 writes per day, so the worker skips writes for an unchanged track that still has more than half its TTL left.
KV is eventually consistent, so a new track can take up to about a minute to appear for other people. Run `npx wrangler dev` for a local copy.

## Integrations

| Source | How it's detected |
| --- | --- |
| Spotify (tab) | `open.spotify.com` now-playing bar plus `navigator.mediaSession` |
| Spotify Web API | OAuth 2.0 PKCE through `chrome.identity`. Polls `/v1/me/player/currently-playing`, so desktop, mobile and console listening counts |
| Windows Local Media (PC App) | Optional Windows tray app (`companion/windows`) reading Windows SMTC (`127.0.0.1:47321`) for Spotify Desktop, Apple Music app, Tidal, VLC, etc., with per-app toggles in Settings |
| Apple Music | `music.apple.com` through MusicKit's `nowPlayingItem` and mediaSession (MAIN-world script). An optional MusicKit developer token fills in missing links and artwork from the catalog API |
| SoundCloud | `soundcloud.com` playback badge (title, artist, artwork, timeline) |
| YouTube Music | `music.youtube.com` player bar (title, "Artist • Album • Year" byline, time). Strips "(Official Video)" noise |
| Last.fm | Not a playback source. You can only add a username so people can open your `last.fm/user/<name>` profile page. The extension and server never call the Last.fm API |

You can switch each source on or off. **Source priority** (settings) decides which one wins when several are playing. A playing
track always beats a paused one.

### Spotify setup
Follow the built-in 2-minute guide inside the extension's **Settings → Spotify** section (no client secret needed — PKCE):
1. Go to https://developer.spotify.com/dashboard and create an app. Choose the **Web API** option.
2. Click **Copy** next to **Your Redirect URI** in Settings and add it to your Spotify app's Redirect URIs.
3. Copy your app's **Client ID**, paste it into **Spotify Client ID** in Settings (or click **Paste**), and click **Connect Spotify**.
   Note: Spotify apps in development mode only work for up to 25 accounts added under *User Management*.

### Last.fm (profile link only)
Put your Last.fm username in the popup or settings. The "•••" menu on your card then shows a **Last.fm profile** link. Last.fm's API terms restrict
listening data to paid accounts, so this project only stores the username and never fetches scrobbles, recent tracks or "now playing" from Last.fm.

## On X

![Now Playing for X Features](assets/features.jpg)

- **Profile header**: a compact blue music note (X verified-badge blue) with `track · artist` sits in the gap between the profile picture and the action buttons
  (Edit profile / Follow / tip). Hover or click it to open the Now Playing card.
- **Now Playing card** (Discord style): "Listening to Spotify" (or Apple Music, SoundCloud, YouTube Music) with a small service icon and a `•••` menu, the real album art (64x64, rounded),
  a bold title (click it or the art to open the track), the artist, and a live `MM:SS` progress bar. The `•••` menu holds "Open track" and
  "Last.fm profile". It follows X's Light, Dim and Dark themes.
- **Album art on x.com**: x.com's Content Security Policy blocks remote images, so the background service worker downloads the cover
  (CDN hosts are listed in `host_permissions`), converts it to a `data:` URL, keeps it in an LRU cache, and hands that to the page.
- **Timeline avatar badge**: the same blue double-beamed note on a dark circle over avatars (Home, Following, replies, search, people lists)
  of anyone listening right now; hover or click for the card. A `MutationObserver` (batched per animation frame) finds avatars, and lookups are
  batched (up to 100 handles per request) and cached for 30s in both the content script and the service worker, so scrolling stays smooth.
- **Bio sync** (off by default): writes a template such as `🎵 {track} — {artist}` into your bio. Placeholders are `{track} {artist} {album} {source} {lastfm}`.
  You can append your Last.fm link, and a cooldown (default 5 minutes) limits writes. Your **original bio is saved and restored** when playback
  stops, when you pause, or when you turn sync off. If you edit your bio by hand while sync is on, that edit becomes the new original.
  It runs inside an open x.com tab using your logged-in web session, the same way X's own "Edit profile" does.
- **Pause / incognito**: one click in the popup stops all detection and publishing. Your presence is removed from the server.

## Backend API

| Method & path | Description |
| --- | --- |
| `GET /health` | Status |
| `PUT /api/presence` | `{ handle, track, lastfmUsername?, ttlSeconds? }` heartbeat (TTL 90s, clamped between 5s and 10min) |
| `DELETE /api/presence` | `{ handle }` clears presence |
| `POST /api/presence/batch` | `{ handles: string[] }` (max 100), returns `{ presence, profiles }` |
| `GET /api/presence/:handle` | One presence plus public profile |
| `GET/PUT /api/users/:handle` | Stored settings (linked Last.fm username) |

Writes need an `X-XMA-Token` header. The extension generates a random token on install, and the first client to write a handle
claims it, so other clients can't overwrite your presence. This is lightweight protection, not proof that you own the X account.
Track URLs that aren't https are removed.

## Development

- `worker/test` runs the whole Worker API against an in-memory KV mock. Content scripts shut down quietly (timers, observers, listeners and injected UI) when
  the extension is reloaded (`extension/src/lib/lifecycle.ts`).

- `npm test` runs vitest on track parsers, bio formatting and throttling, the Last.fm profile-link helpers, source priority, settings
  migration, time/progress helpers, the artwork cache, presence TTL, and the full HTTP API (batch, auth, validation).
- `npm run build` runs `tsc --noEmit` for all three packages, then esbuild for the server and Vite for the extension.
  `extension/build.mjs` builds each entry as an IIFE (MV3 content scripts can't be ES modules), generates the icons, and checks that
  every file the manifest references exists.
- DOM selectors for the music sites and X live in `extension/src/content/extractors.ts` and `extension/src/content/x.ts`.
  These sites change their markup often, so check there first when detection breaks.

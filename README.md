# X Music Activity

Show what you're listening to on **X** (x.com / twitter.com): a rich "Now playing" card on profiles, a music badge on
avatars in your timeline, and optional bio sync. It works with **Spotify, Apple Music, SoundCloud, YouTube Music and Last.fm**.

```
shared/     TypeScript types, parsers, bio formatter, Last.fm/Spotify parsers (used by both sides)
server/     Lightweight Node.js sync backend (presence heartbeats, batch lookups, Last.fm proxy)
extension/  Manifest V3 browser extension (Vite build → extension/dist)
```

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
4. The settings page opens. Enter your X handle (and Last.fm username if you have one).
5. To preview right away, turn on **Demo / self-preview mode** (popup or settings). Then open x.com: profiles get a
   "Now playing" card and about half the avatars in your timeline get a pulsing music badge. You don't need a server for this.

After running `npm run build` again, click the reload icon on the extension card.

### Start the backend

```powershell
cd C:\Dev\XMusicActivity\server
copy .env.example .env      # then edit .env (add LASTFM_API_KEY)
npm start                   # http://localhost:8787
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | Listen port (the extension defaults to `http://localhost:8787`) |
| `HOST` | `127.0.0.1` | Use `0.0.0.0` when you deploy it for other people |
| `DATA_DIR` | `./data` | Where `settings.json` (handles and linked Last.fm usernames) is stored |
| `LASTFM_API_KEY` | — | Turns on the Last.fm proxy ([get a key](https://www.last.fm/api/account/create)) |
| `PRESENCE_TTL_SECONDS` | `90` | A presence expires this long after its last heartbeat |
| `ALLOWED_ORIGINS` | `*` | Optional comma-separated CORS allow-list |

Other people only see your activity if they run the extension pointed at the **same backend**. For friends to see you, deploy
`server/` somewhere public (any Node 20+ host) and set its URL in settings. A custom backend URL asks for host permission when you save it.

## Integrations

| Source | How it's detected |
| --- | --- |
| Spotify (tab) | `open.spotify.com` now-playing bar plus `navigator.mediaSession` |
| Spotify Web API | OAuth 2.0 PKCE through `chrome.identity`. Polls `/v1/me/player/currently-playing`, so desktop, mobile and console listening counts |
| Apple Music | `music.apple.com` through MusicKit's `nowPlayingItem` and mediaSession (MAIN-world script). An optional MusicKit developer token fills in missing links and artwork from the catalog API |
| SoundCloud | `soundcloud.com` playback badge (title, artist, artwork, timeline) |
| YouTube Music | `music.youtube.com` player bar (title, "Artist • Album • Year" byline, time). Strips "(Official Video)" noise |
| Last.fm | `user.getRecentTracks` "now playing" through the backend proxy (covers anything you scrobble), plus a history preview and profile link |

You can switch each source on or off. **Source priority** (settings) decides which one wins when several are playing. A playing
track always beats a paused one.

### Spotify setup
1. Go to https://developer.spotify.com/dashboard and create an app. Choose the **Web API** option.
2. Add the Redirect URI shown in the extension settings. It looks like `https://<extension-id>.chromiumapp.org/spotify`.
3. Paste the **Client ID** into settings and click **Connect Spotify**. No client secret is needed (PKCE).
   Note: Spotify apps in development mode only work for users you add under *User Management*.

### Last.fm setup
- Put your Last.fm username in settings. Your profile card then shows "Recently played on Last.fm" and a profile link.
- Put `LASTFM_API_KEY` in `server/.env`. The key stays on the server; the extension never sees it.

## On X

- **Profile card**: injected under the bio on profile pages. It follows X's Light, Dim and Dark themes and shows album art, title,
  artist, a source badge, an animated equalizer, progress, the track link, and the last 5 Last.fm scrobbles with a profile link.
- **Timeline avatar badge**: a pulsing music badge on avatars (Home, Following, replies, search, people lists) of anyone listening right now.
  Hover or click it for a popover with the track, artwork, service, track link and Last.fm history link. A `MutationObserver`
  (batched per animation frame) finds avatars, and lookups are batched (up to 100 handles per request) and cached for 30s in both the
  content script and the service worker, so scrolling stays smooth.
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
| `GET /api/lastfm/:username/recent?limit=` | Last.fm proxy with a 20s cache. Returns `{ nowPlaying, recent, totalScrobbles }` |

Writes need an `X-XMA-Token` header. The extension generates a random token on install, and the first client to write a handle
claims it, so other clients can't overwrite your presence. This is lightweight protection, not proof that you own the X account.
Track URLs that aren't https are removed.

## Development

- `npm test` runs vitest on track parsers, bio formatting and throttling, Last.fm parsing and errors, source priority, settings
  migration, presence TTL, and the full HTTP API (batch, auth, validation, Last.fm proxy caching).
- `npm run build` runs `tsc --noEmit` for all three packages, then esbuild for the server and Vite for the extension.
  `extension/build.mjs` builds each entry as an IIFE (MV3 content scripts can't be ES modules), generates the icons, and checks that
  every file the manifest references exists.
- DOM selectors for the music sites and X live in `extension/src/content/extractors.ts` and `extension/src/content/x.ts`.
  These sites change their markup often, so check there first when detection breaks.

# Now Playing for X (Beta)

![Now Playing for X (Beta)](assets/banner.png)

Show what you're listening to on **X** — a subtle music note on your profile, avatar badges in the timeline, and a Discord-style live track card.

![Now Playing for X Features](assets/features.png)

## Install

1. Install **Now Playing for X** from the [Chrome Web Store](https://chromewebstore.google.com/detail/hpobkllagcpplbaphkafhmhdpddppmcb) (works on Chrome, Brave, and Edge).
2. Open **x.com** while signed in so the extension links your `@handle`, then play music!

<details>
<summary>Manual / Unpacked Install (zip)</summary>

1. Download **now-playing-for-x-v0.1.4.zip** from the [latest release](https://github.com/johnremover/now-playing-for-x/releases/latest) and unzip it.
2. Open `chrome://extensions` (Chrome, Brave, or Edge) and enable **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder.
4. Open **x.com** while signed in so the extension links your `@handle`, then play music!

> To update later, download the newest zip, replace the folder contents, and click **Reload** in `chrome://extensions`.

</details>

## Supported Music Sources

- **Browser tabs (works automatically):** Spotify, Apple Music, SoundCloud, and YouTube Music.
- **Spotify on any device (desktop, phone, console):** Follow the 2-minute guide in **Settings → Spotify** to connect your own free Spotify Client ID.
- **Windows desktop apps (optional):** Download **NowPlayingForXHelper.exe** from [Releases](https://github.com/johnremover/now-playing-for-x/releases/latest) to read Spotify Desktop, Apple Music, Tidal, VLC, and other Windows players directly.
- **Extras:** Optional Last.fm profile link in the `•••` menu, multi-account X switching, and opt-in X bio sync.

<details>
<summary>Developer &amp; Self-Hosting Docs</summary>

### Repo Layout

```text
shared/             TypeScript types, parsers, priority engine, settings
extension/          Manifest V3 browser extension (Vite build → extension/dist)
worker/             Cloudflare Workers + KV sync backend
server/             Lightweight Node.js sync backend
companion/windows/  Windows SMTC system tray helper (NowPlayingForXHelper.exe)
```

### Build & Test

```powershell
npm install
npm test          # unit + API tests (vitest)
npm run build     # typecheck + build server, worker, and extension/dist
```

Build the Windows tray helper:

```powershell
powershell -ExecutionPolicy Bypass -File .\companion\windows\build.ps1
```

### Backend (Optional Self-Hosting)

The extension defaults to the hosted Cloudflare Worker (`https://x-music-activity.johnremover.workers.dev`). To host your own:

**Cloudflare Worker (`worker/`):**

```bash
cd worker
npx wrangler login
npx wrangler kv namespace create PRESENCE_KV
npx wrangler deploy
npx wrangler secret put ADMIN_TOKEN   # optional: enables /api/admin/handles
```

**Node.js server (`server/`):**

```powershell
cd server
copy .env.example .env
npm start   # http://localhost:8787
```

### Privacy & Security Notes

- Cover art is fetched as `data:` URLs in the extension background worker so `x.com`'s CSP is respected.
- Bio sync runs opt-in inside your active `x.com` session and restores your original bio when playback stops.
- Last.fm integration stores a username link only (no Last.fm API calls).
- Inactive handle claims expire after 30 days on the Worker.

</details>

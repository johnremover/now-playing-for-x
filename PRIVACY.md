# Privacy Policy — Now Playing for X (Beta)

_Last updated: December 13, 2026_

Now Playing for X (Beta) is an open-source Chrome extension that displays live music playback on X (`x.com` / `twitter.com`).

## What Data Is Collected & Stored

1. **Public X Handle & Optional Last.fm Username:**
   - Stored in the extension's local Chrome storage (`chrome.storage.local`) and sent to the sync backend (`https://x-music-activity.johnremover.workers.dev`) so other users running the extension can look up what you are listening to on X.
   - Claimed handle records expire automatically after 30 days of inactivity.
2. **Currently Playing Track Metadata:**
   - When playback is active (and not paused via Pause / incognito mode), the extension reads the current track title, artist, album, playback progress, artwork URL, and track link from supported music web tabs, optional Spotify Web API, or the optional local Windows SMTC helper.
   - Track presence expires automatically after 90 seconds (configurable up to 10 minutes) once playback stops or pauses.
   - Cover art is converted to `data:` URLs locally inside your browser and is never uploaded to the sync backend.
3. **Random Client Token:**
   - A randomly generated install token is stored locally and sent as a header (`X-XMA-Token`) when updating your presence. Only a SHA-256 hash of that token is stored on the backend to prevent others from overwriting your active handle.
4. **Optional Spotify & Apple Music Credentials:**
   - If you choose to enter your own Spotify Client ID and connect Spotify, or enter an Apple MusicKit token, those credentials and OAuth tokens remain strictly in your browser's `chrome.storage.local` and are only sent directly to Spotify or Apple Music APIs — never to our sync backend.
5. **Optional Bio Sync:**
   - Bio sync is off by default. When enabled, it reads and updates your X bio strictly inside your active `x.com` browser session and restores your original bio when playback stops.

## What Is NOT Collected

- We do **not** sell, rent, or transfer user data to third parties or advertisers.
- We do **not** collect browsing history, keystrokes, passwords, emails, or financial/health information.
- We do **not** call the Last.fm API or collect Last.fm listening history (the Last.fm username is used only as a profile link).

## Deleting Your Data

- Turn on **Pause / incognito** in the extension popup to immediately remove your active presence from the sync backend.
- To release your claimed handle and profile record from the backend, use the extension's `DELETE /api/users/:handle` endpoint or open an issue at [github.com/johnremover/now-playing-for-x/issues](https://github.com/johnremover/now-playing-for-x/issues).

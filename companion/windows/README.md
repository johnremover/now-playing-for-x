# Windows Local Media (SMTC) Companion Helper

Lightweight Windows 10/11 system tray helper that reads the currently playing track from **Windows System Media Transport Controls (SMTC)** (`GlobalSystemMediaTransportControlsSessionManager`) and exposes it locally for the **Now Playing for X (Beta)** browser extension.

Works with Spotify Desktop, Apple Music, Tidal, VLC, foobar2000, browsers, and any Windows player that integrates with SMTC — with no Spotify OAuth or API keys required.

## Endpoints

- `GET http://127.0.0.1:47321/health` → `{"ok":true}`
- `GET http://127.0.0.1:47321/now-playing` → live track metadata, extrapolated `positionMs`, and base64 `artworkDataUrl`, or `{"playing":false}` when idle.

## Build

```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

Outputs `companion\windows\dist\NowPlayingForXHelper.exe`.

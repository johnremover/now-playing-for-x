import type { Presence, RecentTrack, Track } from "./types.js";

export const DEMO_TRACKS: Track[] = [
  { title: "Midnight City", artist: "M83", album: "Hurry Up, We're Dreaming", source: "spotify", isPlaying: true, url: "https://open.spotify.com/search/Midnight%20City%20M83", durationMs: 243000 },
  { title: "Blinding Lights", artist: "The Weeknd", album: "After Hours", source: "appleMusic", isPlaying: true, url: "https://music.apple.com/us/search?term=Blinding%20Lights", durationMs: 200000 },
  { title: "Strobe", artist: "deadmau5", album: "For Lack of a Better Name", source: "soundcloud", isPlaying: true, url: "https://soundcloud.com/search?q=deadmau5%20strobe", durationMs: 637000 },
  { title: "Redbone", artist: "Childish Gambino", album: "Awaken, My Love!", source: "youtubeMusic", isPlaying: true, url: "https://music.youtube.com/search?q=redbone", durationMs: 327000 },
  { title: "Everything In Its Right Place", artist: "Radiohead", album: "Kid A", source: "lastfm", isPlaying: true, url: "https://www.last.fm/music/Radiohead/_/Everything+in+Its+Right+Place", durationMs: 251000 },
  { title: "Get Lucky", artist: "Daft Punk", album: "Random Access Memories", source: "spotify", isPlaying: true, url: "https://open.spotify.com/search/Get%20Lucky", durationMs: 369000 },
];

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic fake presence so Demo Mode looks the same while scrolling. ~45% of handles are "listening". */
export function demoPresenceFor(handle: string, now = Date.now(), force = false): Presence | null {
  const h = hashString(handle.toLowerCase());
  if (!force && h % 100 >= 45) return null;
  const base = DEMO_TRACKS[h % DEMO_TRACKS.length]!;
  const dur = base.durationMs ?? 200000;
  const track: Track = { ...base, detectedVia: "demo", observedAt: now, progressMs: (now / 1 + h) % dur };
  const presence: Presence = { handle, track, updatedAt: now, expiresAt: now + 60_000 };
  if (h % 3 !== 0) presence.lastfmUsername = "rj";
  return presence;
}

export function demoRecentTracks(handle: string, now = Date.now()): RecentTrack[] {
  const h = hashString(handle.toLowerCase());
  return Array.from({ length: 5 }, (_, i) => {
    const t = DEMO_TRACKS[(h + i + 1) % DEMO_TRACKS.length]!;
    const r: RecentTrack = { title: t.title, artist: t.artist, nowPlaying: false, playedAt: now - (i + 1) * 4 * 60_000 };
    if (t.album) r.album = t.album;
    return r;
  });
}

import type { RecentTrack, Track } from "./types.js";

export const LASTFM_API_ROOT = "https://ws.audioscrobbler.com/2.0/";

export function lastfmProfileUrl(username: string): string {
  return "https://www.last.fm/user/" + encodeURIComponent(username.trim());
}

export function lastfmLibraryUrl(username: string): string {
  return lastfmProfileUrl(username) + "/library";
}

export function isValidLastfmUsername(u: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_-]{1,14}$/.test(u.trim());
}

export function buildRecentTracksUrl(username: string, apiKey: string, limit = 10): string {
  const p = new URLSearchParams({
    method: "user.getrecenttracks",
    user: username,
    api_key: apiKey,
    format: "json",
    limit: String(Math.max(1, Math.min(50, limit))),
    extended: "0",
  });
  return LASTFM_API_ROOT + "?" + p.toString();
}

export class LastfmError extends Error {
  constructor(message: string, public code?: number) {
    super(message);
    this.name = "LastfmError";
  }
}

interface LfmImage { "#text"?: string; size?: string }
interface LfmTrack {
  name?: string;
  artist?: { "#text"?: string; name?: string } | string;
  album?: { "#text"?: string } | string;
  image?: LfmImage[];
  url?: string;
  date?: { uts?: string };
  "@attr"?: { nowplaying?: string };
}

function text(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return String(o["#text"] ?? o["name"] ?? "").trim();
  }
  return "";
}

// Last.fm's placeholder "star" image when there is no artwork.
const PLACEHOLDER = "2a96cbd8b46e442fc41c2b86b821562f";

function pickImage(images: LfmImage[] | undefined): string | undefined {
  if (!Array.isArray(images)) return undefined;
  const order = ["extralarge", "large", "medium", "small"];
  for (const size of order) {
    const img = images.find((i) => i.size === size && i["#text"]);
    if (img && img["#text"] && !img["#text"].includes(PLACEHOLDER)) return img["#text"];
  }
  return undefined;
}

export interface ParsedRecentTracks {
  username: string;
  nowPlaying: RecentTrack | null;
  recent: RecentTrack[];
  totalScrobbles?: number;
}

/** Parse a user.getRecentTracks JSON response. Throws LastfmError for API errors / bad shapes. */
export function parseRecentTracks(json: unknown): ParsedRecentTracks {
  if (!json || typeof json !== "object") throw new LastfmError("Empty Last.fm response");
  const j = json as Record<string, any>;
  if (typeof j.error === "number") throw new LastfmError(String(j.message ?? "Last.fm error"), j.error);
  const rt = j.recenttracks;
  if (!rt || typeof rt !== "object") throw new LastfmError("Malformed Last.fm response");
  const raw: LfmTrack[] = Array.isArray(rt.track) ? rt.track : rt.track ? [rt.track] : [];
  const tracks: RecentTrack[] = raw
    .map((t): RecentTrack | null => {
      const title = text(t.name);
      if (!title) return null;
      const nowPlaying = t["@attr"]?.nowplaying === "true";
      const out: RecentTrack = { title, artist: text(t.artist) || "Unknown artist", nowPlaying };
      const album = text(t.album);
      if (album) out.album = album;
      const art = pickImage(t.image);
      if (art) out.artworkUrl = art;
      if (t.url) out.url = t.url;
      const uts = Number(t.date?.uts);
      if (!nowPlaying && Number.isFinite(uts) && uts > 0) out.playedAt = uts * 1000;
      return out;
    })
    .filter((t): t is RecentTrack => t !== null);
  const attr = rt["@attr"] ?? {};
  const total = Number(attr.total);
  return {
    username: String(attr.user ?? ""),
    nowPlaying: tracks.find((t) => t.nowPlaying) ?? null,
    recent: tracks.filter((t) => !t.nowPlaying),
    ...(Number.isFinite(total) ? { totalScrobbles: total } : {}),
  };
}

export function recentToTrack(r: RecentTrack, now = Date.now()): Track {
  const t: Track = {
    title: r.title,
    artist: r.artist,
    source: "lastfm",
    isPlaying: r.nowPlaying,
    detectedVia: "scrobble",
    observedAt: now,
  };
  if (r.album) t.album = r.album;
  if (r.artworkUrl) t.artworkUrl = r.artworkUrl;
  if (r.url) t.url = r.url;
  return t;
}

/** "3m ago" style relative time. */
export function relativeTime(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return m + "m ago";
  const h = Math.round(m / 60);
  if (h < 24) return h + "h ago";
  const d = Math.round(h / 24);
  return d + "d ago";
}

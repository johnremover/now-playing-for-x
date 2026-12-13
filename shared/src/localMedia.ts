import { clean } from "./parsers.js";
import type { LocalMediaAppKey, LocalMediaAppToggles } from "./settings.js";
import type { MusicSource, Track } from "./types.js";

export const LOCAL_MEDIA_URL = "http://127.0.0.1:47321/now-playing";

export interface LocalMediaPayload {
  playing?: boolean;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  appId?: string | null;
  positionMs?: number | null;
  durationMs?: number | null;
  artworkDataUrl?: string | null;
  updatedAt?: number | null;
  sessions?: LocalMediaPayload[] | null;
}

const DATA_IMAGE_RE = /^data:image\/[a-z0-9.+-]+(?:;[a-z0-9=.-]+)*;base64,[a-z0-9+/=]+$/i;

/** Classify a Windows SMTC SourceAppUserModelId into a user-toggleable app category. */
export function classifyLocalApp(appId: string | null | undefined): LocalMediaAppKey {
  const s = clean(appId).toLowerCase();
  if (!s) return "other";
  if (s.includes("spotify")) return "spotify";
  if (s.includes("applemusic") || s.includes("apple.music") || s.includes("apple music") || s === "itunes.exe") return "appleMusic";
  if (s.includes("tidal")) return "tidal";
  if (s.includes("vlc")) return "vlc";
  if (/youtube\s*music|youtube-music|ytmdesktop|music\.youtube/.test(s)) return "youtubeMusic";
  if (s.includes("soundcloud")) return "soundcloud";
  if (/(^|[\\/.])(chrome|msedge|firefox|brave|opera|vivaldi|arc)(\.exe)?$/.test(s) || /\b(chrome|msedge|firefox|brave|opera|vivaldi)\b/.test(s)) {
    return "browsers";
  }
  return "other";
}

export function isLocalAppEnabled(appId: string | null | undefined, apps?: Partial<LocalMediaAppToggles>): boolean {
  if (!apps) return true;
  const key = classifyLocalApp(appId);
  return apps[key] !== false;
}

/** Map a Windows SMTC SourceAppUserModelId (e.g. "Spotify.exe", "AppleInc.AppleMusicWin_...!App") to a MusicSource. */
export function mapLocalAppIdToSource(appId: string | null | undefined): MusicSource {
  const kind = classifyLocalApp(appId);
  switch (kind) {
    case "spotify":
    case "appleMusic":
    case "soundcloud":
    case "youtubeMusic":
      return kind;
    default:
      return "local";
  }
}

function parseSingleSession(j: LocalMediaPayload, now: number): Track | null {
  const title = clean(j.title);
  if (!title) return null;

  const artist = clean(j.artist) || "Unknown artist";
  const album = clean(j.album) || undefined;
  const source = mapLocalAppIdToSource(j.appId);
  const observedAt =
    typeof j.updatedAt === "number" && Number.isFinite(j.updatedAt) && j.updatedAt > 0
      ? Math.round(j.updatedAt)
      : now;

  const track: Track = {
    title,
    artist,
    source,
    isPlaying: Boolean(j.playing),
    detectedVia: "local",
    observedAt,
  };

  if (album) track.album = album;

  if (typeof j.durationMs === "number" && Number.isFinite(j.durationMs) && j.durationMs > 0) {
    track.durationMs = Math.round(j.durationMs);
  }
  if (typeof j.positionMs === "number" && Number.isFinite(j.positionMs)) {
    let pos = Math.max(0, Math.round(j.positionMs));
    if (track.durationMs !== undefined) pos = Math.min(track.durationMs, pos);
    track.progressMs = pos;
  }

  if (typeof j.artworkDataUrl === "string") {
    const art = j.artworkDataUrl.trim();
    if (DATA_IMAGE_RE.test(art)) track.artworkDataUrl = art;
  }

  return track;
}

/** Parse a JSON payload from the Windows SMTC helper into a normalised Track, respecting per-app toggles. */
export function parseLocalMediaResponse(
  json: unknown,
  now = Date.now(),
  opts: { enabledApps?: Partial<LocalMediaAppToggles> } = {},
): Track | null {
  if (!json || typeof json !== "object") return null;
  const payload = json as LocalMediaPayload;
  const list = Array.isArray(payload.sessions) && payload.sessions.length > 0 ? payload.sessions : [payload];
  const tracks: Track[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    if (!isLocalAppEnabled(item.appId, opts.enabledApps)) continue;
    const t = parseSingleSession(item, now);
    if (t) tracks.push(t);
  }
  return tracks.find((t) => t.isPlaying) ?? tracks[0] ?? null;
}

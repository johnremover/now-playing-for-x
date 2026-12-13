import type { Track } from "./types.js";

export const SPOTIFY_SCOPES = ["user-read-currently-playing", "user-read-playback-state"];

/** Parse GET /v1/me/player/currently-playing (or /v1/me/player). Returns null for no content / ads / episodes without data. */
export function parseSpotifyCurrentlyPlaying(json: unknown, now = Date.now()): Track | null {
  if (!json || typeof json !== "object") return null;
  const j = json as Record<string, any>;
  const item = j.item;
  if (!item || typeof item !== "object") return null;
  const isEpisode = item.type === "episode";
  const title = String(item.name ?? "").trim();
  if (!title) return null;
  const artist = isEpisode
    ? String(item.show?.name ?? item.show?.publisher ?? "Podcast")
    : (Array.isArray(item.artists) ? item.artists : []).map((a: any) => a?.name).filter(Boolean).join(", ");
  const images: any[] = (isEpisode ? item.images ?? item.show?.images : item.album?.images) ?? [];
  const art = [...images].sort((a, b) => (b?.width ?? 0) - (a?.width ?? 0))[0]?.url;
  const t: Track = {
    title,
    artist: artist || "Unknown artist",
    source: "spotify",
    isPlaying: Boolean(j.is_playing),
    detectedVia: "api",
    observedAt: now,
  };
  if (!isEpisode && item.album?.name) t.album = String(item.album.name);
  if (art) t.artworkUrl = String(art);
  const url = item.external_urls?.spotify;
  if (url) t.url = String(url);
  if (typeof j.progress_ms === "number") t.progressMs = j.progress_ms;
  if (typeof item.duration_ms === "number") t.durationMs = item.duration_ms;
  return t;
}

export function buildSpotifyAuthorizeUrl(p: { clientId: string; redirectUri: string; codeChallenge: string; state: string }): string {
  const q = new URLSearchParams({
    client_id: p.clientId,
    response_type: "code",
    redirect_uri: p.redirectUri,
    code_challenge_method: "S256",
    code_challenge: p.codeChallenge,
    state: p.state,
    scope: SPOTIFY_SCOPES.join(" "),
  });
  return "https://accounts.spotify.com/authorize?" + q.toString();
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

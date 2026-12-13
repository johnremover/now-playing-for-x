import type { Track } from "@xma/shared";

const cache = new Map<string, { url?: string; artworkUrl?: string } | null>();

/**
 * Optional MusicKit enrichment: with an Apple Music developer token, fill in a missing track link /
 * artwork via the Apple Music catalog search API.
 */
export async function enrichAppleMusicTrack(track: Track, developerToken: string, storefront: string): Promise<Track> {
  if (!developerToken || (track.url && track.artworkUrl)) return track;
  const key = (track.title + "|" + track.artist).toLowerCase();
  if (!cache.has(key)) {
    try {
      const q = new URLSearchParams({ term: track.title + " " + track.artist, types: "songs", limit: "1" });
      const res = await fetch("https://api.music.apple.com/v1/catalog/" + encodeURIComponent(storefront || "us") + "/search?" + q, {
        headers: { authorization: "Bearer " + developerToken },
      });
      const song = res.ok ? (await res.json())?.results?.songs?.data?.[0]?.attributes : null;
      cache.set(key, song ? { url: song.url, artworkUrl: song.artwork?.url?.replace("{w}x{h}", "600x600") } : null);
    } catch {
      cache.set(key, null);
    }
  }
  const hit = cache.get(key);
  if (!hit) return track;
  return { ...track, url: track.url || hit.url, artworkUrl: track.artworkUrl || hit.artworkUrl };
}

import type { DetectionMethod, MusicSource, Track } from "./types.js";
import type { Settings } from "./settings.js";

export function isSourceEnabled(source: MusicSource, s: Pick<Settings, "integrations">, detectedVia?: DetectionMethod): boolean {
  if (detectedVia === "local") return s.integrations.localMedia;
  switch (source) {
    case "local":
      return s.integrations.localMedia;
    case "spotify":
      return s.integrations.spotify || s.integrations.spotifyApi;
    default:
      return s.integrations[source];
  }
}

/**
 * Choose the track to publish from candidates. Playing beats paused; within that, source priority wins;
 * ties go to the freshest observation. Stale candidates (older than maxAgeMs) are ignored.
 */
export function pickActiveTrack(
  candidates: Track[],
  s: Pick<Settings, "integrations" | "sourcePriority">,
  opts: { now?: number; maxAgeMs?: number; includePaused?: boolean } = {},
): Track | null {
  const now = opts.now ?? Date.now();
  const maxAge = opts.maxAgeMs ?? 90_000;
  const rank = (src: MusicSource) => {
    const i = s.sourcePriority.indexOf(src);
    return i === -1 ? 99 : i;
  };
  const usable = candidates.filter(
    (t) => isSourceEnabled(t.source, s, t.detectedVia) && (t.observedAt === undefined || now - t.observedAt <= maxAge) && (opts.includePaused || t.isPlaying),
  );
  usable.sort((a, b) => {
    if (a.isPlaying !== b.isPlaying) return a.isPlaying ? -1 : 1;
    const r = rank(a.source) - rank(b.source);
    if (r !== 0) return r;
    return (b.observedAt ?? 0) - (a.observedAt ?? 0);
  });
  return usable[0] ?? null;
}

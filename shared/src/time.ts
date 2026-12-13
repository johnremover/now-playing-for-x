import type { Track } from "./types.js";

const pad = (n: number) => (n < 10 ? "0" + n : String(n));

/** 125000 -> "02:05", 3725000 -> "1:02:05". Invalid input -> "00:00". */
export function formatClock(ms: number | undefined | null): string {
  if (ms === undefined || ms === null || !Number.isFinite(ms) || ms < 0) return "00:00";
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? h + ":" + pad(m) + ":" + pad(s) : pad(m) + ":" + pad(s);
}

/**
 * Where playback is "now": the reported position plus the time since it was observed (only while playing),
 * clamped to the track length. Undefined when the position isn't known.
 */
export function estimateProgress(t: Pick<Track, "progressMs" | "durationMs" | "isPlaying" | "observedAt">, now = Date.now()): number | undefined {
  if (t.progressMs === undefined) return undefined;
  let p = t.progressMs;
  if (t.isPlaying && t.observedAt !== undefined) p += Math.max(0, now - t.observedAt);
  if (t.durationMs !== undefined && t.durationMs > 0) p = Math.min(p, t.durationMs);
  return Math.max(0, p);
}

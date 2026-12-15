import type { Track } from "@xma/shared";

/**
 * v0.1.3: presence is published once per track (or playback change) with a lease that lasts until the track ends,
 * instead of a 30s heartbeat with a 90s TTL. The server entry expires on its own, so no keep-alive writes are needed.
 */

/** Extra time after the track should end, so small timing differences do not drop the entry early. */
export const LEASE_BUFFER_MS = 60_000;
/** Longest lease. Longer tracks (or unknown durations) are renewed once per lease. KV free tier allows 1000 writes/day. */
export const MAX_LEASE_MS = 10 * 60_000;
/** Shortest lease (also KV's minimum expirationTtl). */
export const MIN_LEASE_MS = 60_000;
/** Renew this long before the lease runs out. Must exceed the 30s alarm period so a renewal is never missed. */
export const RENEW_BEFORE_MS = 45_000;
/** Progress that differs from the expected position by more than this is a seek. */
export const SEEK_DRIFT_MS = 5_000;
/** After a failed publish, wait this long before retrying (unless something changed). */
export const RETRY_AFTER_MS = 60_000;

/** What was last sent to the backend, kept in chrome.storage.session. */
export interface PublishedPresence {
  handle: string;
  /** trackKey + source */
  key: string;
  isPlaying: boolean;
  /** Progress at publishedAt (ms), if known. */
  progressMs?: number;
  publishedAt: number;
  leaseUntil: number;
}

/** Current playback position of a track snapshot, or undefined if unknown. */
export function progressNow(t: Track, now: number): number | undefined {
  if (t.progressMs === undefined) return undefined;
  let p = t.progressMs;
  if (t.isPlaying && t.observedAt !== undefined) p += Math.max(0, now - t.observedAt);
  if (t.durationMs !== undefined && t.durationMs > 0) p = Math.min(p, t.durationMs);
  return Math.max(0, p);
}

/** How long the presence should stay visible: until the track ends plus a buffer, clamped to [MIN_LEASE_MS, MAX_LEASE_MS]. */
export function leaseMs(t: Track, now: number): number {
  let lease = MAX_LEASE_MS;
  if (t.isPlaying && t.durationMs !== undefined && t.durationMs > 0) {
    const p = progressNow(t, now);
    if (p !== undefined) lease = t.durationMs - p + LEASE_BUFFER_MS;
  }
  return Math.round(Math.max(MIN_LEASE_MS, Math.min(MAX_LEASE_MS, lease)));
}

export function publishKey(t: Track, key: string): string {
  return key + "|" + t.source;
}

/** Why a publish is needed, or null when the stored presence is still accurate. */
export function publishReason(prev: PublishedPresence | null, handle: string, t: Track, key: string, now: number, force = false): string | null {
  if (force || !prev) return "forced";
  if (prev.handle !== handle) return "handle";
  if (prev.key !== key) return "track";
  if (prev.isPlaying !== t.isPlaying) return "playback";
  const p = progressNow(t, now);
  if (p !== undefined && prev.progressMs !== undefined) {
    const expected = prev.progressMs + (prev.isPlaying ? Math.max(0, now - prev.publishedAt) : 0);
    if (Math.abs(p - expected) > SEEK_DRIFT_MS) return "seek";
  }
  if (now >= prev.leaseUntil - RENEW_BEFORE_MS) return "renew";
  return null;
}

import { normalizeHandle, type Presence, type Track } from "@xma/shared";

export const DEFAULT_TTL_MS = 90_000;
export const MAX_TTL_MS = 10 * 60_000;

/** In-memory presence map with per-entry TTL expiry. Clock is injectable for tests. */
export class PresenceStore {
  private map = new Map<string, Presence>();

  constructor(private now: () => number = Date.now, private defaultTtlMs = DEFAULT_TTL_MS) {}

  set(handle: string, track: Track, opts: { ttlMs?: number; lastfmUsername?: string } = {}): Presence {
    const h = normalizeHandle(handle);
    if (!h) throw new Error("invalid handle");
    const t = this.now();
    const ttl = Math.max(5_000, Math.min(MAX_TTL_MS, opts.ttlMs ?? this.defaultTtlMs));
    const p: Presence = { handle: h, track: { ...track, observedAt: track.observedAt ?? t }, updatedAt: t, expiresAt: t + ttl };
    if (opts.lastfmUsername) p.lastfmUsername = opts.lastfmUsername;
    this.map.set(h, p);
    return p;
  }

  get(handle: string): Presence | null {
    const h = normalizeHandle(handle);
    const p = this.map.get(h);
    if (!p) return null;
    if (p.expiresAt <= this.now()) {
      this.map.delete(h);
      return null;
    }
    return p;
  }

  getMany(handles: string[]): Record<string, Presence | null> {
    const out: Record<string, Presence | null> = {};
    for (const raw of handles) {
      const h = normalizeHandle(raw);
      if (h) out[h] = this.get(h);
    }
    return out;
  }

  delete(handle: string): boolean {
    return this.map.delete(normalizeHandle(handle));
  }

  /** Remove expired entries; returns how many were removed. */
  sweep(): number {
    const t = this.now();
    let n = 0;
    for (const [h, p] of this.map) {
      if (p.expiresAt <= t) {
        this.map.delete(h);
        n++;
      }
    }
    return n;
  }

  get size(): number {
    return this.map.size;
  }
}

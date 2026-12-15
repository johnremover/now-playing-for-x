import type { KV, KVListResult } from "../src/kv.js";

/** In-memory stand-in for a KVNamespace: JSON values, expirationTtl (min 60s like the real thing), bulk get, and an op counter. */
export class MockKV implements KV {
  store = new Map<string, { value: string; expiresAtMs: number | null }>();
  puts = 0;
  gets = 0;
  deletes = 0;
  constructor(public now: () => number = Date.now) {}

  private read(key: string): unknown | null {
    const e = this.store.get(key);
    if (!e) return null;
    if (e.expiresAtMs !== null && e.expiresAtMs <= this.now()) {
      this.store.delete(key);
      return null;
    }
    return JSON.parse(e.value);
  }

  get<T = unknown>(key: string, type: "json"): Promise<T | null>;
  get<T = unknown>(keys: string[], type: "json"): Promise<Map<string, T | null>>;
  async get(key: string | string[], _type: "json"): Promise<unknown> {
    this.gets += Array.isArray(key) ? key.length : 1; // every key read counts as one KV read
    if (Array.isArray(key)) {
      if (key.length > 100) throw new Error("KV bulk get supports at most 100 keys");
      return new Map(key.map((k) => [k, this.read(k)]));
    }
    return this.read(key);
  }

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    const ttl = options?.expirationTtl;
    if (ttl !== undefined && ttl < 60) throw new Error("KV expirationTtl must be at least 60 seconds");
    this.puts++;
    this.store.set(key, { value, expiresAtMs: ttl === undefined ? null : this.now() + ttl * 1000 });
  }

  async delete(key: string): Promise<void> {
    this.deletes++;
    this.store.delete(key);
  }

  async list(options: { prefix?: string; limit?: number; cursor?: string } = {}): Promise<KVListResult> {
    const prefix = options.prefix ?? "";
    const limit = options.limit ?? 1000;
    const keys: { name: string; expiration?: number }[] = [];
    for (const [name, entry] of this.store.entries()) {
      if (entry.expiresAtMs !== null && entry.expiresAtMs <= this.now()) {
        this.store.delete(name);
        continue;
      }
      if (name.startsWith(prefix)) {
        keys.push({
          name,
          ...(entry.expiresAtMs !== null ? { expiration: Math.floor(entry.expiresAtMs / 1000) } : {}),
        });
      }
    }
    const start = options.cursor ? Number(options.cursor) || 0 : 0;
    const slice = keys.slice(start, start + limit);
    const next = start + slice.length;
    return {
      keys: slice,
      list_complete: next >= keys.length,
      ...(next < keys.length ? { cursor: String(next) } : {}),
    };
  }
}

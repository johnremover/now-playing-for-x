import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleRequest, LOOKUP_CACHE_SECONDS } from "../src/app.js";
import type { Env } from "../src/kv.js";
import { MockKV } from "./mockKv.js";

const track = { title: "Midnight City", artist: "M83", source: "spotify", isPlaying: true, progressMs: 0, durationMs: 240_000 };
const TOKEN = "a".repeat(32);
const OTHER = "b".repeat(32);
const ADMIN = "admin-secret-" + "x".repeat(24);

let kvNow = 1_000_000;
let kv: MockKV;
let env: Env;

/** Minimal Cache API stand-in (caches.default). */
class FakeCache {
  store = new Map<string, string>();
  async match(req: Request) {
    const v = this.store.get(req.url);
    return v === undefined ? undefined : new Response(v);
  }
  async put(req: Request, res: Response) {
    this.store.set(req.url, await res.text());
  }
  async delete(req: Request) {
    return this.store.delete(req.url);
  }
}
let cache: FakeCache;

beforeEach(() => {
  kvNow = 1_000_000;
  vi.useFakeTimers();
  vi.setSystemTime(kvNow);
  kv = new MockKV(() => kvNow);
  env = { PRESENCE_KV: kv, ADMIN_TOKEN: ADMIN };
  cache = new FakeCache();
  (globalThis as any).caches = { default: cache };
});
afterEach(() => {
  delete (globalThis as any).caches;
  vi.useRealTimers();
});

function advance(ms: number) {
  kvNow += ms;
  vi.setSystemTime(kvNow);
}

async function call(method: string, path: string, body?: unknown, token: string | null = TOKEN, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { "content-type": "application/json", ...headers };
  if (token) h["x-xma-token"] = token;
  const res = await handleRequest(new Request("https://xma.example" + path, { method, headers: h, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), env, kvNow);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}
const batch = (handles: string[]) => call("POST", "/api/presence/batch", { handles }, null);

describe("lease clients (v0.1.3): write only on change", () => {
  it("stores a lease until the track ends and sets KV expirationTtl to it", async () => {
    const r = await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 300, lease: true });
    expect(r.body.presence.expiresAt).toBe(kvNow + 300_000);
    expect(kv.store.get("presence:alice")!.expiresAtMs).toBe(kvNow + 300_000);
  });

  it("never expires below KV's 60s minimum", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 20, lease: true });
    expect(kv.store.get("presence:alice")!.expiresAtMs).toBe(kvNow + 60_000);
  });

  it("skips the write while the stored lease still covers the requested one, even late in the lease", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 300, lease: true });
    const puts = kv.puts;
    advance(200_000);
    const r = await call("PUT", "/api/presence", { handle: "alice", track: { ...track, progressMs: 200_000 }, ttlSeconds: 100, lease: true });
    expect(kv.puts).toBe(puts);
    expect(r.body.presence.expiresAt).toBe(1_000_000 + 300_000);
  });

  it("writes a renewal when the stored lease would end clearly before the requested one", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 600, lease: true });
    const puts = kv.puts;
    advance(560_000); // 40s left, client renews with a fresh 10 min lease
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, progressMs: 560_000 }, ttlSeconds: 600, lease: true });
    expect(kv.puts).toBe(puts + 1);
    expect(kv.store.get("presence:alice")!.expiresAtMs).toBe(kvNow + 600_000);
  });

  it("writes on track change, pause/resume and seek", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 300, lease: true });
    const puts = kv.puts;
    advance(10_000);
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, title: "Other" }, ttlSeconds: 300, lease: true });
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, title: "Other", isPlaying: false }, ttlSeconds: 600, lease: true });
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, title: "Other", isPlaying: false, progressMs: 90_000 }, ttlSeconds: 600, lease: true });
    expect(kv.puts).toBe(puts + 3);
  });

  it("legacy v0.1.2 heartbeats keep their old refresh behaviour", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 90 });
    const puts = kv.puts;
    advance(30_000);
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, progressMs: 30_000 }, ttlSeconds: 90 });
    expect(kv.puts).toBe(puts);
    advance(30_000); // 60s in, under half the TTL left: refresh
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, progressMs: 60_000 }, ttlSeconds: 90 });
    expect(kv.puts).toBe(puts + 1);
  });

  it("a lease entry stays visible without heartbeats until the track ends", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 300, lease: true });
    advance(290_000);
    expect((await batch(["alice"])).body.presence.alice).not.toBeNull();
    advance(10_000);
    expect((await batch(["alice"])).body.presence.alice).toBeNull();
  });

  it("DELETE of a presence that is already gone costs no KV delete", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 300, lease: true });
    await call("DELETE", "/api/presence", { handle: "alice" });
    expect(kv.deletes).toBe(1);
    await call("DELETE", "/api/presence", { handle: "alice" });
    expect(kv.deletes).toBe(1);
  });
});

describe("lookup cache", () => {
  it("serves repeated batch polls from the cache without KV reads", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, lastfmUsername: "alice_fm", ttlSeconds: 300, lease: true });
    kv.gets = 0;
    const first = await batch(["alice", "bob"]);
    expect(first.body.presence.alice.track.title).toBe("Midnight City");
    expect(first.body.profiles).toEqual({ alice: { lastfmUsername: "alice_fm" } });
    const afterFirst = kv.gets;
    expect(afterFirst).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) {
      const r = await batch(["alice", "bob"]);
      expect(r.body.presence.alice.track.title).toBe("Midnight City");
      expect(r.body.presence.bob).toBeNull();
      expect(r.body.profiles).toEqual({ alice: { lastfmUsername: "alice_fm" } });
    }
    expect(kv.gets).toBe(afterFirst);
  });

  it("goes back to KV once the cache entry is older than the cache TTL", async () => {
    await batch(["bob"]);
    const g = kv.gets;
    advance(LOOKUP_CACHE_SECONDS * 1000 + 1);
    await batch(["bob"]);
    expect(kv.gets).toBe(g + 1);
  });

  it("still hides a presence that expires while cached", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 20, lease: true });
    expect((await batch(["alice"])).body.presence.alice).not.toBeNull();
    advance(20_000);
    expect((await batch(["alice"])).body.presence.alice).toBeNull();
  });

  it("shows a new track right away after a publish, and removes it right away after a stop", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 300, lease: true });
    expect((await batch(["alice"])).body.presence.alice.track.title).toBe("Midnight City");
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, title: "Next" }, ttlSeconds: 300, lease: true });
    expect((await batch(["alice"])).body.presence.alice.track.title).toBe("Next");
    expect((await call("GET", "/api/presence/alice", undefined, null)).body.presence.track.title).toBe("Next");
    await call("DELETE", "/api/presence", { handle: "alice" });
    expect((await batch(["alice"])).body.presence.alice).toBeNull();
  });

  it("single-handle lookups are cached too, and a batch-cached entry without a profile is completed", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, lastfmUsername: "alice_fm", ttlSeconds: 300, lease: true });
    await batch(["bob"]);
    kv.gets = 0;
    expect((await call("GET", "/api/presence/bob", undefined, null)).body).toEqual({ presence: null, profile: null });
    expect(kv.gets).toBe(1); // presence came from the batch cache, only the profile was read
    const a = await call("GET", "/api/presence/alice", undefined, null);
    expect(a.body.profile).toEqual({ handle: "alice", lastfmUsername: "alice_fm" });
    const g = kv.gets;
    await call("GET", "/api/presence/alice", undefined, null);
    await call("GET", "/api/users/alice", undefined, null);
    expect(kv.gets).toBe(g);
  });

  it("works without the Cache API", async () => {
    delete (globalThis as any).caches;
    await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 300, lease: true });
    expect((await batch(["alice"])).body.presence.alice).not.toBeNull();
  });
});

describe("releasing a handle", () => {
  it("owner DELETE /api/users/:handle removes presence and the permanent claim", async () => {
    await call("PUT", "/api/presence", { handle: "oldname", track, lastfmUsername: "x_fm", ttlSeconds: 300, lease: true });
    expect(kv.store.has("profile:oldname")).toBe(true);
    const r = await call("DELETE", "/api/users/oldname");
    expect(r.status).toBe(200);
    expect(kv.store.has("profile:oldname")).toBe(false);
    expect(kv.store.has("presence:oldname")).toBe(false);
    // whoever takes the old handle later can claim it with their own token
    expect((await call("PUT", "/api/presence", { handle: "oldname", track }, OTHER)).status).toBe(200);
  });

  it("another client's token cannot release a handle, and releasing never creates a claim", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track });
    expect((await call("DELETE", "/api/users/alice", undefined, OTHER)).status).toBe(403);
    expect(kv.store.has("profile:alice")).toBe(true);
    expect((await call("DELETE", "/api/users/nobody", undefined, OTHER)).status).toBe(200);
    expect(kv.store.has("profile:nobody")).toBe(false);
    expect((await call("DELETE", "/api/users/alice", undefined, null)).status).toBe(403);
  });
});

describe("admin endpoints", () => {
  const admin = (method: string, h: string, token: string | null = ADMIN) => call(method, "/api/admin/users/" + h, undefined, null, token ? { authorization: "Bearer " + token } : {});

  it("deletes a username's claim and presence with the admin token", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 300, lease: true });
    await batch(["alice"]);
    const info = await admin("GET", "alice");
    expect(info.body).toMatchObject({ handle: "alice", claimed: true });
    const r = await admin("DELETE", "@Alice");
    expect(r.body).toEqual({ ok: true, freed: "alice" });
    expect(kv.store.has("profile:alice")).toBe(false);
    expect((await batch(["alice"])).body.presence.alice).toBeNull();
    expect((await admin("DELETE", "alice")).status).toBe(200);
  });

  it("rejects a missing or wrong admin token", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track });
    expect((await admin("DELETE", "alice", null)).status).toBe(403);
    expect((await admin("DELETE", "alice", "wrong-" + "y".repeat(30))).status).toBe(403);
    expect((await admin("DELETE", "alice", TOKEN)).status).toBe(403);
    expect(kv.store.has("profile:alice")).toBe(true);
  });

  it("is disabled when no ADMIN_TOKEN secret is configured", async () => {
    env = { PRESENCE_KV: kv };
    expect((await admin("DELETE", "alice", "")).status).toBe(503);
  });
});

describe("existing admin routes from v0.1.3", () => {
  it("accepts the x-admin-token header and lists claims", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, ttlSeconds: 300, lease: true });
    const list = await call("GET", "/api/admin/handles", undefined, null, { "x-admin-token": ADMIN });
    expect(list.status).toBe(200);
    expect(list.body.handles.map((h: any) => h.handle)).toEqual(["alice"]);
    const freed = await call("DELETE", "/api/admin/handles/alice", undefined, null, { "x-admin-token": ADMIN });
    expect(freed.body).toEqual({ ok: true, freed: "alice" });
    expect(kv.store.has("profile:alice")).toBe(false);
  });
});

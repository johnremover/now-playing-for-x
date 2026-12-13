import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index.js";
import { handleRequest, sanitizeTrack } from "../src/app.js";
import type { Env } from "../src/kv.js";
import { MockKV } from "./mockKv.js";

const track = { title: "Midnight City", artist: "M83", source: "spotify", isPlaying: true, url: "https://open.spotify.com/track/x" };
const TOKEN = "a".repeat(32);
const OTHER = "b".repeat(32);

let now = 1_000_000;
let kv: MockKV;
let env: Env;

beforeEach(() => {
  now = 1_000_000;
  kv = new MockKV(() => now);
  env = { PRESENCE_KV: kv };
});

async function call(method: string, path: string, body?: unknown, token: string | null = TOKEN, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { "content-type": "application/json", ...headers };
  if (token) h["x-xma-token"] = token;
  const res = await handleRequest(new Request("https://xma.example" + path, { method, headers: h, ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) }), env, now);
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : undefined };
}

describe("health and CORS", () => {
  it("GET /health and / report ok", async () => {
    for (const p of ["/health", "/", "/health/"]) {
      const r = await call("GET", p);
      expect(r.status).toBe(200);
      expect(r.body.ok).toBe(true);
      expect(r.body.name).toBe("x-music-activity");
    }
  });
  it("answers OPTIONS preflight with 204 and CORS headers", async () => {
    const r = await call("OPTIONS", "/api/presence", undefined, null, { origin: "https://x.com" });
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://x.com");
    expect(r.headers.get("access-control-allow-methods")).toBe("GET,POST,PUT,DELETE,OPTIONS");
    expect(r.headers.get("access-control-allow-headers")).toBe("content-type,x-xma-token,x-admin-token,authorization");
    expect(r.headers.get("access-control-max-age")).toBe("600");
  });
  it("uses * when there is no Origin and adds CORS headers to errors", async () => {
    const r = await call("GET", "/nope", undefined, null);
    expect(r.status).toBe(404);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
  it("honours ALLOWED_ORIGINS", async () => {
    env = { PRESENCE_KV: kv, ALLOWED_ORIGINS: "https://x.com, https://twitter.com" };
    expect((await call("GET", "/health", undefined, null, { origin: "https://twitter.com" })).headers.get("access-control-allow-origin")).toBe("https://twitter.com");
    expect((await call("GET", "/health", undefined, null, { origin: "https://evil.example" })).headers.get("access-control-allow-origin")).toBeNull();
  });
  it("the default export is a fetch handler", async () => {
    const res = await worker.fetch(new Request("https://xma.example/health"), env);
    expect(res.status).toBe(200);
  });
});

describe("PUT /api/presence", () => {
  it("stores presence under presence:<handle> and returns it", async () => {
    const r = await call("PUT", "/api/presence", { handle: "@Alice", track });
    expect(r.status).toBe(200);
    expect(r.body.presence).toMatchObject({ handle: "alice", updatedAt: now, expiresAt: now + 90_000, track: { title: "Midnight City", observedAt: now } });
    expect(kv.store.has("presence:alice")).toBe(true);
    expect(kv.store.has("profile:alice")).toBe(true);
  });
  it("sets KV expirationTtl to the track TTL (never below KV's 60s minimum)", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track });
    expect(kv.store.get("presence:alice")!.expiresAtMs).toBe(now + 90_000);
    await call("PUT", "/api/presence", { handle: "bob", track, ttlSeconds: 5 });
    expect(kv.store.get("presence:bob")!.expiresAtMs).toBe(now + 60_000);
    expect((await call("GET", "/api/presence/bob")).body.presence.expiresAt).toBe(now + 5_000);
  });
  it("clamps ttlSeconds to 5s..10min", async () => {
    expect((await call("PUT", "/api/presence", { handle: "a", track, ttlSeconds: 1 })).body.presence.expiresAt).toBe(now + 5_000);
    expect((await call("PUT", "/api/presence", { handle: "b", track, ttlSeconds: 99999 })).body.presence.expiresAt).toBe(now + 600_000);
  });
  it("hides expired presence even before KV evicts it", async () => {
    await call("PUT", "/api/presence", { handle: "bob", track, ttlSeconds: 5 });
    now += 5_000;
    expect((await call("GET", "/api/presence/bob")).body.presence).toBeNull();
    expect((await call("POST", "/api/presence/batch", { handles: ["bob"] })).body.presence).toEqual({ bob: null });
  });
  it("expires after the default TTL", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track });
    now += 89_999;
    expect((await call("GET", "/api/presence/alice")).body.presence).not.toBeNull();
    now += 1;
    expect((await call("GET", "/api/presence/alice")).body.presence).toBeNull();
  });
  it("honours the PRESENCE_TTL_SECONDS var", async () => {
    env = { PRESENCE_KV: kv, PRESENCE_TTL_SECONDS: "120" };
    expect((await call("PUT", "/api/presence", { handle: "alice", track })).body.presence.expiresAt).toBe(now + 120_000);
  });
  it("validates handle, track and body", async () => {
    expect((await call("PUT", "/api/presence", { handle: "bad handle", track })).status).toBe(400);
    expect((await call("PUT", "/api/presence", { handle: "alice" })).body.error).toBe("track required");
    expect((await call("PUT", "/api/presence", { handle: "alice", track: { ...track, title: "  " } })).body.error).toBe("track.title required");
    expect((await call("PUT", "/api/presence", { handle: "alice", track: { ...track, source: "napster" } })).body.error).toBe("track.source invalid");
    expect((await call("PUT", "/api/presence", "{not json")).body.error).toBe("invalid JSON");
    expect((await call("PUT", "/api/presence", { handle: "alice", track: { ...track, title: "x".repeat(40_000) } })).status).toBe(413);
  });
  it("sanitises tracks: https-only urls, trimming, defaults, numeric fields", () => {
    const t = sanitizeTrack({ title: " Hi ", source: "soundcloud", url: "http://insecure", artworkUrl: "https://img/x.png", progressMs: 1234.6, durationMs: -5, detectedVia: "api", isPlaying: false });
    expect(t).toEqual({ title: "Hi", artist: "Unknown artist", source: "soundcloud", isPlaying: false, artworkUrl: "https://img/x.png", progressMs: 1235, detectedVia: "api" });
  });
  it("does not store a presence for a rejected token", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track });
    const r = await call("PUT", "/api/presence", { handle: "alice", track: { ...track, title: "Hijack" } }, OTHER);
    expect(r.status).toBe(403);
    expect((await call("GET", "/api/presence/alice")).body.presence.track.title).toBe("Midnight City");
  });
  it("skips redundant KV writes for an unchanged track but refreshes near expiry and on change", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, progressMs: 0 } });
    const base = kv.puts;
    now += 30_000;
    const same = await call("PUT", "/api/presence", { handle: "alice", track: { ...track, progressMs: 30_000 } });
    expect(kv.puts).toBe(base);
    expect(same.body.presence.expiresAt).toBe(1_000_000 + 90_000);
    now += 20_000; // 50s in, under half the TTL left
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, progressMs: 50_000 } });
    expect(kv.puts).toBe(base + 1);
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, title: "Other", progressMs: 50_000 } });
    expect(kv.puts).toBe(base + 2);
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, title: "Other", progressMs: 50_000, isPlaying: false } });
    expect(kv.puts).toBe(base + 3);
  });
  it("writes again when the listener seeks", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, progressMs: 0 } });
    const base = kv.puts;
    now += 10_000;
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, progressMs: 120_000 } });
    expect(kv.puts).toBe(base + 1);
  });
});

describe("auth (X-XMA-Token, claim on first use)", () => {
  it("first writer claims a handle, others get 403", async () => {
    expect((await call("PUT", "/api/presence", { handle: "alice", track })).status).toBe(200);
    const bad = await call("PUT", "/api/presence", { handle: "alice", track }, OTHER);
    expect(bad.status).toBe(403);
    expect(bad.body.error).toMatch(/claimed by another client/);
    expect((await call("PUT", "/api/presence", { handle: "alice", track })).status).toBe(200);
  });
  it("rejects missing and too-short tokens", async () => {
    expect((await call("PUT", "/api/presence", { handle: "alice", track }, null)).status).toBe(403);
    expect((await call("PUT", "/api/presence", { handle: "alice", track }, "short")).status).toBe(403);
  });
  it("stores only a sha256 of the token", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track });
    const raw = kv.store.get("profile:alice")!.value;
    expect(raw).not.toContain(TOKEN);
    expect(JSON.parse(raw).tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
  it("sets a 30-day inactivity TTL on profile records and avoids redundant refreshes within 24h", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track });
    const firstExp = kv.store.get("profile:alice")!.expiresAtMs;
    expect(firstExp).toBe(now + 30 * 24 * 60 * 60 * 1000);
    now += 60 * 60 * 1000;
    await call("PUT", "/api/presence", { handle: "alice", track });
    expect(kv.store.get("profile:alice")!.expiresAtMs).toBe(firstExp);
    now += 25 * 60 * 60 * 1000;
    await call("PUT", "/api/presence", { handle: "alice", track });
    expect(kv.store.get("profile:alice")!.expiresAtMs).toBe(now + 30 * 24 * 60 * 60 * 1000);
  });
});

describe("DELETE /api/presence", () => {
  it("clears presence for the owner (handle in body or query)", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track });
    expect((await call("DELETE", "/api/presence", { handle: "alice" })).body).toEqual({ ok: true });
    expect((await call("GET", "/api/presence/alice")).body.presence).toBeNull();
    await call("PUT", "/api/presence", { handle: "alice", track });
    expect((await call("DELETE", "/api/presence?handle=alice", {})).status).toBe(200);
    expect(kv.store.has("presence:alice")).toBe(false);
  });
  it("rejects other tokens and invalid handles", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track });
    expect((await call("DELETE", "/api/presence", { handle: "alice" }, OTHER)).status).toBe(403);
    expect(kv.store.has("presence:alice")).toBe(true);
    expect((await call("DELETE", "/api/presence", { handle: "no way" })).status).toBe(400);
  });
});

describe("POST /api/presence/batch", () => {
  it("returns presence, public profiles, serverTime; normalises handles and drops invalid ones", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, lastfmUsername: "alice_fm" });
    await call("PUT", "/api/presence", { handle: "carol", track });
    const r = await call("POST", "/api/presence/batch", { handles: ["@ALICE", "bob", "not valid!", "carol", "alice"] });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.presence).sort()).toEqual(["alice", "bob", "carol"]);
    expect(r.body.presence.alice.track.title).toBe("Midnight City");
    expect(r.body.presence.bob).toBeNull();
    expect(r.body.profiles).toEqual({ alice: { lastfmUsername: "alice_fm" } });
    expect(r.body.serverTime).toBe(now);
  });
  it("handles an empty list, validates shape and enforces the 100 handle cap", async () => {
    expect((await call("POST", "/api/presence/batch", { handles: [] })).body.presence).toEqual({});
    expect((await call("POST", "/api/presence/batch", {})).body.error).toBe("handles[] required");
    const many = Array.from({ length: 101 }, (_, i) => "u" + i);
    expect((await call("POST", "/api/presence/batch", { handles: many })).status).toBe(400);
    expect((await call("POST", "/api/presence/batch", { handles: many.slice(0, 100) })).status).toBe(200);
  });
  it("needs no token", async () => {
    expect((await call("POST", "/api/presence/batch", { handles: ["alice"] }, null)).status).toBe(200);
  });
});

describe("GET /api/presence/:handle and /api/users/:handle", () => {
  it("returns presence plus profile for a handle", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, lastfmUsername: "alice_fm" });
    const r = await call("GET", "/api/presence/%40Alice");
    expect(r.body.presence.lastfmUsername).toBe("alice_fm");
    expect(r.body.profile).toEqual({ handle: "alice", lastfmUsername: "alice_fm" });
    expect(r.body.profile.tokenHash).toBeUndefined();
    const none = await call("GET", "/api/presence/nobody");
    expect(none.body).toEqual({ presence: null, profile: null });
    expect((await call("GET", "/api/presence/not%20valid")).status).toBe(400);
  });
  it("GET/PUT /api/users/:handle manages the Last.fm username", async () => {
    expect((await call("GET", "/api/users/alice")).status).toBe(404);
    expect((await call("PUT", "/api/users/alice", { lastfmUsername: "alice_fm" })).body).toEqual({ user: { handle: "alice", lastfmUsername: "alice_fm" } });
    expect((await call("GET", "/api/users/alice")).body).toEqual({ user: { handle: "alice", lastfmUsername: "alice_fm" } });
    expect((await call("PUT", "/api/users/alice", { lastfmUsername: "1bad name!" })).status).toBe(400);
    expect((await call("PUT", "/api/users/alice", { lastfmUsername: "x" })).status).toBe(400);
    expect((await call("PUT", "/api/users/alice", { lastfmUsername: "other_fm" }, OTHER)).status).toBe(403);
    expect((await call("PUT", "/api/users/alice", { lastfmUsername: null })).body).toEqual({ user: { handle: "alice" } });
    expect((await call("GET", "/api/users/bad%20handle")).status).toBe(400);
  });
  it("lastfmUsername on a heartbeat is validated, and an empty string clears it", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, lastfmUsername: "alice_fm" });
    expect((await call("GET", "/api/users/alice")).body.user.lastfmUsername).toBe("alice_fm");
    await call("PUT", "/api/presence", { handle: "alice", track: { ...track, title: "Two" }, lastfmUsername: "bad name!" });
    expect((await call("GET", "/api/users/alice")).body.user).toEqual({ handle: "alice" });
  });
  it("unsupported methods and unknown paths return 404", async () => {
    expect((await call("POST", "/api/users/alice", {})).status).toBe(404);
    expect((await call("GET", "/api/presence")).status).toBe(404);
    expect((await call("GET", "/")).status).toBe(200);
  });
  it("accepts local source and local detectedVia in sanitizeTrack", () => {
    expect(sanitizeTrack({ title: "champ", artist: "Jane Remover", source: "local", isPlaying: true, detectedVia: "local" })).toEqual({
      title: "champ",
      artist: "Jane Remover",
      source: "local",
      isPlaying: true,
      detectedVia: "local",
    });
  });
  it("allows owners to release their own handle and admins to list or free handles", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track, lastfmUsername: "alice_fm" });
    await call("PUT", "/api/presence", { handle: "bob", track }, OTHER);

    expect((await call("DELETE", "/api/users/alice", undefined, OTHER)).status).toBe(403);
    expect((await call("DELETE", "/api/users/alice", undefined, TOKEN)).status).toBe(200);
    expect((await call("PUT", "/api/presence", { handle: "alice", track }, OTHER)).status).toBe(200);

    // Admin endpoints require ADMIN_TOKEN
    expect((await call("GET", "/api/admin/handles", undefined, null)).status).toBe(503);
    env = { PRESENCE_KV: kv, ADMIN_TOKEN: "secret-admin-token" };
    expect((await call("GET", "/api/admin/handles", undefined, null, { "x-admin-token": "wrong" })).status).toBe(403);

    const list = await call("GET", "/api/admin/handles", undefined, null, { authorization: "Bearer secret-admin-token" });
    expect(list.status).toBe(200);
    expect(list.body.count).toBe(2);
    expect(list.body.handles.map((h: any) => h.handle).sort()).toEqual(["alice", "bob"]);
    expect(list.body.handles[0].tokenHash).toBeUndefined();

    const freed = await call("DELETE", "/api/admin/handles/bob", undefined, null, { "x-admin-token": "secret-admin-token" });
    expect(freed.status).toBe(200);
    expect(freed.body).toEqual({ ok: true, freed: "bob" });
    expect((await call("PUT", "/api/presence", { handle: "bob", track }, TOKEN)).status).toBe(200);
  });
  it("expires inactive profile claims after 30 days", async () => {
    await call("PUT", "/api/presence", { handle: "alice", track });
    expect((await call("PUT", "/api/presence", { handle: "alice", track }, OTHER)).status).toBe(403);
    now += 31 * 24 * 60 * 60 * 1000;
    expect((await call("PUT", "/api/presence", { handle: "alice", track }, OTHER)).status).toBe(200);
  });
});

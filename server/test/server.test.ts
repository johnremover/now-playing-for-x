import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { PresenceStore } from "../src/presenceStore.js";
import { UserStore } from "../src/userStore.js";
import { LastfmProxy, type FetchLike } from "../src/lastfmProxy.js";
import type { Track } from "@xma/shared";

const track: Track = { title: "Midnight City", artist: "M83", source: "spotify", isPlaying: true, url: "https://open.spotify.com/track/x" };

describe("PresenceStore TTL", () => {
  it("expires entries after their TTL", () => {
    let now = 0;
    const s = new PresenceStore(() => now, 90_000);
    s.set("@Alice", track);
    expect(s.get("alice")?.track.title).toBe("Midnight City");
    now = 89_999;
    expect(s.get("alice")).not.toBeNull();
    now = 90_000;
    expect(s.get("alice")).toBeNull();
  });
  it("clamps custom TTLs and sweeps", () => {
    let now = 0;
    const s = new PresenceStore(() => now);
    s.set("a", track, { ttlMs: 1 }); // clamped to 5s
    s.set("b", track, { ttlMs: 60 * 60_000 }); // clamped to 10min
    now = 6_000;
    expect(s.sweep()).toBe(1);
    expect(s.size).toBe(1);
    now = 10 * 60_000;
    expect(s.get("b")).toBeNull();
  });
  it("batch lookup normalises handles and drops invalid ones", () => {
    const s = new PresenceStore(() => 0);
    s.set("alice", track);
    expect(s.getMany(["@ALICE", "bob", "not valid!"])).toEqual({ alice: expect.objectContaining({ handle: "alice" }), bob: null });
  });
  it("rejects invalid handles", () => {
    expect(() => new PresenceStore().set("bad handle", track)).toThrow();
  });
});

describe("HTTP API", () => {
  let server: Server;
  let base: string;
  let lastfmCalls = 0;
  const fakeFetch: FetchLike = async (url) => {
    lastfmCalls++;
    const user = new URL(url).searchParams.get("user");
    if (user === "ghost") return { ok: false, status: 404, json: async () => ({ error: 6, message: "User not found" }) };
    return {
      ok: true, status: 200,
      json: async () => ({ recenttracks: { track: [{ name: "Strobe", artist: { "#text": "deadmau5" }, "@attr": { nowplaying: "true" } }, { name: "Ghosts", artist: { "#text": "deadmau5" }, date: { uts: "1700000000" } }], "@attr": { user } } }),
    };
  };
  const TOKEN = "a".repeat(32);
  const OTHER = "b".repeat(32);

  beforeAll(async () => {
    const app = createApp({ presence: new PresenceStore(), users: new UserStore(null), lastfm: new LastfmProxy("KEY", fakeFetch) });
    server = app.createServer();
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const call = async (method: string, path: string, body?: unknown, token = TOKEN) => {
    const res = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-xma-token": token }, body: body ? JSON.stringify(body) : null });
    return { status: res.status, body: (await res.json()) as any };
  };

  it("health", async () => {
    expect((await call("GET", "/health")).body).toMatchObject({ ok: true, lastfmConfigured: true });
  });

  it("PUT then GET + batch presence", async () => {
    const put = await call("PUT", "/api/presence", { handle: "@JohnRemover", track, lastfmUsername: "rj" });
    expect(put.status).toBe(200);
    expect(put.body.presence).toMatchObject({ handle: "johnremover", lastfmUsername: "rj", track: { title: "Midnight City" } });
    const get = await call("GET", "/api/presence/johnremover");
    expect(get.body.presence.track.artist).toBe("M83");
    expect(get.body.profile).toEqual({ handle: "johnremover", lastfmUsername: "rj" });
    const batch = await call("POST", "/api/presence/batch", { handles: ["johnremover", "nobody"] });
    expect(batch.body.presence.johnremover.track.title).toBe("Midnight City");
    expect(batch.body.presence.nobody).toBeNull();
    expect(batch.body.profiles.johnremover.lastfmUsername).toBe("rj");
  });

  it("protects a claimed handle from other clients", async () => {
    const r = await call("PUT", "/api/presence", { handle: "johnremover", track }, OTHER);
    expect(r.status).toBe(403);
    expect((await call("DELETE", "/api/presence", { handle: "johnremover" }, OTHER)).status).toBe(403);
  });

  it("validates input", async () => {
    expect((await call("PUT", "/api/presence", { handle: "x", track: { title: "" } })).status).toBe(400);
    expect((await call("PUT", "/api/presence", { handle: "x", track: { title: "a", source: "napster" } })).status).toBe(400);
    expect((await call("POST", "/api/presence/batch", { handles: Array.from({ length: 101 }, (_, i) => "u" + i) })).status).toBe(400);
    expect((await call("GET", "/api/nope")).status).toBe(404);
  });

  it("strips non-https URLs from tracks", async () => {
    const r = await call("PUT", "/api/presence", { handle: "sanitize", track: { ...track, url: "javascript:alert(1)", artworkUrl: "http://insecure/a.jpg" } });
    expect(r.body.presence.track.url).toBeUndefined();
    expect(r.body.presence.track.artworkUrl).toBeUndefined();
  });

  it("DELETE clears presence", async () => {
    expect((await call("DELETE", "/api/presence", { handle: "johnremover" })).status).toBe(200);
    expect((await call("GET", "/api/presence/johnremover")).body.presence).toBeNull();
  });

  it("users endpoint persists the Last.fm link", async () => {
    expect((await call("PUT", "/api/users/johnremover", { lastfmUsername: "someone" })).body.user.lastfmUsername).toBe("someone");
    expect((await call("GET", "/api/users/johnremover")).body.user.lastfmUsername).toBe("someone");
    expect((await call("PUT", "/api/users/johnremover", { lastfmUsername: "1bad" })).status).toBe(400);
  });

  it("Last.fm proxy parses, caches and maps errors", async () => {
    const before = lastfmCalls;
    const a = await call("GET", "/api/lastfm/rj/recent?limit=5");
    expect(a.status).toBe(200);
    expect(a.body.nowPlaying.title).toBe("Strobe");
    expect(a.body.recent[0].title).toBe("Ghosts");
    await call("GET", "/api/lastfm/rj/recent?limit=5");
    expect(lastfmCalls - before).toBe(1); // second call served from cache
    expect((await call("GET", "/api/lastfm/ghost/recent")).status).toBe(404);
    expect((await call("GET", "/api/lastfm/9bad!/recent")).status).toBe(400);
  });

  it("Last.fm proxy reports a missing API key", async () => {
    const p = new LastfmProxy(undefined);
    await expect(p.recent("rj")).rejects.toMatchObject({ code: 503 });
  });
});

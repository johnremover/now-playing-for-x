import { describe, expect, it } from "vitest";
import { DEFAULT_BACKEND_URL, DEFAULT_SETTINGS, migrateLegacyBackend, demoPresenceFor, handleFromHref, mergeSettings, normalizeHandle, parseSpotifyCurrentlyPlaying, pickActiveTrack, profileHandleFromPath, type Track } from "../src/index.js";

const t = (source: Track["source"], isPlaying = true, observedAt = 1000): Track => ({ title: source, artist: "a", source, isPlaying, observedAt });

describe("pickActiveTrack", () => {
  it("follows source priority", () => {
    expect(pickActiveTrack([t("youtubeMusic"), t("soundcloud"), t("spotify")], DEFAULT_SETTINGS, { now: 1000 })!.source).toBe("spotify");
  });
  it("prefers playing over paused and skips disabled/stale sources", () => {
    const s = mergeSettings({ integrations: { spotify: false } });
    expect(pickActiveTrack([t("spotify"), t("soundcloud")], s, { now: 1000 })!.source).toBe("soundcloud");
    expect(pickActiveTrack([t("spotify", false), t("soundcloud")], DEFAULT_SETTINGS, { now: 1000, includePaused: true })!.source).toBe("soundcloud");
    expect(pickActiveTrack([t("spotify", true, 0)], DEFAULT_SETTINGS, { now: 200_000 })).toBeNull();
  });
});

describe("mergeSettings", () => {
  it("repairs partial / invalid settings", () => {
    const s = mergeSettings({ sourcePriority: ["soundcloud", "bogus", "lastfm"], backendUrl: "https://example.com///", bioSync: { cooldownMinutes: 0 } });
    expect(s.sourcePriority[0]).toBe("soundcloud");
    expect(s.sourcePriority).toHaveLength(4);
    expect(s.sourcePriority).not.toContain("lastfm");
    expect(s.backendUrl).toBe("https://example.com");
    expect(s.bioSync.cooldownMinutes).toBeGreaterThanOrEqual(1);
    expect(s.bioSync.enabled).toBe(false);
  });
});

describe("handles", () => {
  it("normalizes and extracts handles", () => {
    expect(normalizeHandle("@JohnRemover")).toBe("johnremover");
    expect(normalizeHandle("bad handle!")).toBe("");
    expect(profileHandleFromPath("/JohnRemover")).toBe("johnremover");
    expect(profileHandleFromPath("/JohnRemover/with_replies")).toBe("johnremover");
    expect(profileHandleFromPath("/home")).toBe("");
    expect(profileHandleFromPath("/johnremover/status/123")).toBe("");
    expect(handleFromHref("https://x.com/jack")).toBe("jack");
    expect(handleFromHref("/explore")).toBe("");
  });
});

describe("Spotify Web API parser", () => {
  it("parses currently-playing", () => {
    const tr = parseSpotifyCurrentlyPlaying({
      is_playing: true, progress_ms: 1000,
      item: { type: "track", name: "Get Lucky", duration_ms: 369000, artists: [{ name: "Daft Punk" }, { name: "Pharrell Williams" }],
        album: { name: "RAM", images: [{ url: "s", width: 64 }, { url: "L", width: 640 }] }, external_urls: { spotify: "https://open.spotify.com/track/x" } },
    })!;
    expect(tr).toMatchObject({ title: "Get Lucky", artist: "Daft Punk, Pharrell Williams", album: "RAM", artworkUrl: "L", isPlaying: true, progressMs: 1000, durationMs: 369000, detectedVia: "api" });
  });
  it("returns null when nothing is playing", () => {
    expect(parseSpotifyCurrentlyPlaying(null)).toBeNull();
    expect(parseSpotifyCurrentlyPlaying({ is_playing: false, item: null })).toBeNull();
  });
});

describe("demo mode", () => {
  it("is deterministic per handle", () => {
    expect(demoPresenceFor("jack", 0)?.track.title).toBe(demoPresenceFor("jack", 0)?.track.title);
    expect(demoPresenceFor("anyone", 0, true)).not.toBeNull();
  });
});

describe("backend URL", () => {
  it("defaults to the hosted Worker over https", () => {
    expect(DEFAULT_SETTINGS.backendUrl).toBe(DEFAULT_BACKEND_URL);
    expect(DEFAULT_BACKEND_URL.startsWith("https://")).toBe(true);
  });
  it("moves the old localhost default to the hosted backend but keeps custom URLs", () => {
    expect((migrateLegacyBackend({ xHandle: "a", backendUrl: "http://localhost:8787/" }) as { backendUrl: string; xHandle: string })).toMatchObject({ backendUrl: DEFAULT_BACKEND_URL, xHandle: "a" });
    expect((migrateLegacyBackend({ backendUrl: "http://127.0.0.1:8787" }) as { backendUrl: string }).backendUrl).toBe(DEFAULT_BACKEND_URL);
    const custom = { backendUrl: "https://example.com" };
    expect(migrateLegacyBackend(custom)).toBe(custom);
    expect(migrateLegacyBackend(undefined)).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { DEFAULT_SPOTIFY_CLIENT_ID, DEFAULT_BACKEND_URL, DEFAULT_SETTINGS, migrateLegacyBackend, demoPresenceFor, handleFromHref, mergeSettings, normalizeHandle, parseSpotifyCurrentlyPlaying, pickActiveTrack, profileHandleFromPath, type Track } from "../src/index.js";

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
  it("handles localMedia tracks and localMedia toggle in priority selection", () => {
    expect(DEFAULT_SETTINGS.integrations.localMedia).toBe(true);
    const localVlc: Track = { title: "Local", artist: "A", source: "local", isPlaying: true, detectedVia: "local", observedAt: 1000 };
    const localSpotify: Track = { title: "Desktop", artist: "B", source: "spotify", isPlaying: true, detectedVia: "local", observedAt: 1000 };
    expect(pickActiveTrack([localVlc, t("soundcloud")], DEFAULT_SETTINGS, { now: 1000 })!.source).toBe("soundcloud");
    expect(pickActiveTrack([localVlc, t("soundcloud", false)], DEFAULT_SETTINGS, { now: 1000 })!.source).toBe("local");

    const onlyLocal = mergeSettings({ integrations: { spotify: false, spotifyApi: false, localMedia: true } });
    expect(pickActiveTrack([localSpotify], onlyLocal, { now: 1000 })?.title).toBe("Desktop");

    const localDisabled = mergeSettings({ integrations: { localMedia: false } });
    expect(pickActiveTrack([localVlc, localSpotify], localDisabled, { now: 1000 })).toBeNull();
  });
});

describe("mergeSettings", () => {
  it("repairs partial / invalid settings", () => {
    const s = mergeSettings({ sourcePriority: ["soundcloud", "bogus", "lastfm"], backendUrl: "https://example.com///", bioSync: { cooldownMinutes: 0 } });
    expect(s.sourcePriority[0]).toBe("soundcloud");
    expect(s.sourcePriority).toHaveLength(5);
    expect(s.sourcePriority).not.toContain("lastfm");
    expect(s.backendUrl).toBe("https://example.com");
    expect(s.bioSync.cooldownMinutes).toBeGreaterThanOrEqual(1);
    expect(s.bioSync.enabled).toBe(false);
  });
  it("normalizes verifiedXHandles and defaults xHandle to the first verified account", () => {
    const s = mergeSettings({ verifiedXHandles: ["@Alice", "alice", "bad handle!", "@Bob_Alt"], xHandle: "" });
    expect(s.verifiedXHandles).toEqual(["alice", "bob_alt"]);
    expect(s.xHandle).toBe("alice");
    expect(s.autoSwitchXHandle).toBe(true);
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

describe("Spotify Client ID", () => {
  it("defaults to empty so users enter their own Client ID", () => {
    expect(DEFAULT_SPOTIFY_CLIENT_ID).toBe("");
    expect(DEFAULT_SETTINGS.spotifyClientId).toBe("");
    expect(mergeSettings(undefined).spotifyClientId).toBe("");
    expect(mergeSettings({ xHandle: "a" }).spotifyClientId).toBe("");
  });
  it("normalizes blank or invalid values to empty", () => {
    expect(mergeSettings({ spotifyClientId: "" }).spotifyClientId).toBe("");
    expect(mergeSettings({ spotifyClientId: "   " }).spotifyClientId).toBe("");
    expect(mergeSettings({ spotifyClientId: null } as never).spotifyClientId).toBe("");
  });
  it("keeps and trims a custom Client ID", () => {
    expect(mergeSettings({ spotifyClientId: "0123456789abcdef0123456789abcdef" }).spotifyClientId).toBe("0123456789abcdef0123456789abcdef");
    expect(mergeSettings({ spotifyClientId: "  custom123  " }).spotifyClientId).toBe("custom123");
  });
});

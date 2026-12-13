import { describe, expect, it } from "vitest";
import { classifyLocalApp, mapLocalAppIdToSource, parseLocalMediaResponse } from "../src/index.js";

describe("classifyLocalApp", () => {
  it("classifies Windows appIds into toggleable app categories", () => {
    expect(classifyLocalApp("Spotify.exe")).toBe("spotify");
    expect(classifyLocalApp("AppleInc.AppleMusicWin_nzyj5cx40ttqa!App")).toBe("appleMusic");
    expect(classifyLocalApp("TIDAL.exe")).toBe("tidal");
    expect(classifyLocalApp("vlc.exe")).toBe("vlc");
    expect(classifyLocalApp("YouTube Music")).toBe("youtubeMusic");
    expect(classifyLocalApp("SoundCloud.exe")).toBe("soundcloud");
    expect(classifyLocalApp("chrome.exe")).toBe("browsers");
    expect(classifyLocalApp("msedge.exe")).toBe("browsers");
    expect(classifyLocalApp("foobar2000.exe")).toBe("other");
  });
});

describe("mapLocalAppIdToSource", () => {
  it("maps known desktop and UWP appIds to their music sources", () => {
    expect(mapLocalAppIdToSource("Spotify.exe")).toBe("spotify");
    expect(mapLocalAppIdToSource("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify")).toBe("spotify");
    expect(mapLocalAppIdToSource("AppleInc.AppleMusicWin_nzyj5cx40ttqa!App")).toBe("appleMusic");
    expect(mapLocalAppIdToSource("iTunes.exe")).toBe("appleMusic");
    expect(mapLocalAppIdToSource("SoundCloud.exe")).toBe("soundcloud");
    expect(mapLocalAppIdToSource("YouTube Music")).toBe("youtubeMusic");
    expect(mapLocalAppIdToSource("com.github.th-ch.youtube-music")).toBe("youtubeMusic");
    expect(mapLocalAppIdToSource("ytmdesktop")).toBe("youtubeMusic");
  });

  it("falls back to local for other players and blank appIds", () => {
    expect(mapLocalAppIdToSource("TIDAL.exe")).toBe("local");
    expect(mapLocalAppIdToSource("vlc.exe")).toBe("local");
    expect(mapLocalAppIdToSource("foobar2000.exe")).toBe("local");
    expect(mapLocalAppIdToSource("")).toBe("local");
    expect(mapLocalAppIdToSource(undefined)).toBe("local");
  });
});

describe("parseLocalMediaResponse", () => {
  it("parses a full playing SMTC payload", () => {
    const t = parseLocalMediaResponse({
      playing: true,
      title: "champ",
      artist: "Jane Remover",
      album: "Frailty",
      appId: "Spotify.exe",
      positionMs: 137000,
      durationMs: 376000,
      artworkDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      updatedAt: 1734100000000,
    });
    expect(t).toEqual({
      title: "champ",
      artist: "Jane Remover",
      album: "Frailty",
      source: "spotify",
      isPlaying: true,
      detectedVia: "local",
      progressMs: 137000,
      durationMs: 376000,
      artworkDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      observedAt: 1734100000000,
    });
  });

  it("distinguishes playing vs paused sessions", () => {
    const paused = parseLocalMediaResponse(
      {
        playing: false,
        title: "champ",
        artist: "Jane Remover",
        appId: "vlc.exe",
        positionMs: 5000,
        durationMs: 20000,
      },
      9999,
    );
    expect(paused).toMatchObject({
      title: "champ",
      artist: "Jane Remover",
      source: "local",
      isPlaying: false,
      detectedVia: "local",
      progressMs: 5000,
      durationMs: 20000,
      observedAt: 9999,
    });
  });

  it("rejects idle payloads and empty titles", () => {
    expect(parseLocalMediaResponse(null)).toBeNull();
    expect(parseLocalMediaResponse({})).toBeNull();
    expect(parseLocalMediaResponse({ playing: false })).toBeNull();
    expect(parseLocalMediaResponse({ playing: true, title: "   ", artist: "Jane Remover" })).toBeNull();
  });

  it("validates artwork data URLs and ignores unsafe or non-data URLs", () => {
    const valid = parseLocalMediaResponse({
      playing: true,
      title: "Song",
      artworkDataUrl: "data:image/jpeg;base64,/9j/4AAQ",
    });
    expect(valid?.artworkDataUrl).toBe("data:image/jpeg;base64,/9j/4AAQ");

    const badHtml = parseLocalMediaResponse({
      playing: true,
      title: "Song",
      artworkDataUrl: "data:text/html;base64,PHNjcmlwdD4=",
    });
    expect(badHtml?.artworkDataUrl).toBeUndefined();

    const remoteUrl = parseLocalMediaResponse({
      playing: true,
      title: "Song",
      artworkDataUrl: "https://example.com/art.png",
    });
    expect(remoteUrl?.artworkDataUrl).toBeUndefined();
  });

  it("clamps timeline positions to [0, durationMs] and handles missing durations", () => {
    const over = parseLocalMediaResponse({
      playing: true,
      title: "Over",
      positionMs: 500_000,
      durationMs: 120_000,
    });
    expect(over?.progressMs).toBe(120_000);
    expect(over?.durationMs).toBe(120_000);

    const negative = parseLocalMediaResponse({
      playing: true,
      title: "Neg",
      positionMs: -42,
      durationMs: 100_000,
    });
    expect(negative?.progressMs).toBe(0);

    const zeroDur = parseLocalMediaResponse({
      playing: true,
      title: "Stream",
      positionMs: 1234.6,
      durationMs: 0,
    });
    expect(zeroDur?.progressMs).toBe(1235);
    expect(zeroDur?.durationMs).toBeUndefined();
  });

  it("filters disabled apps and falls back to the next allowed session", () => {
    const payload = {
      playing: true,
      title: "Movie.mkv",
      appId: "vlc.exe",
      sessions: [
        { playing: true, title: "Movie.mkv", appId: "vlc.exe" },
        { playing: true, title: "champ", artist: "Jane Remover", appId: "Spotify.exe" },
      ],
    };
    expect(parseLocalMediaResponse(payload, 1000, { enabledApps: { vlc: false } })).toMatchObject({
      title: "champ",
      artist: "Jane Remover",
      source: "spotify",
    });
    expect(parseLocalMediaResponse(payload, 1000, { enabledApps: { vlc: false, spotify: false } })).toBeNull();
  });
});

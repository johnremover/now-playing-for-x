import { describe, expect, it } from "vitest";
import {
  cleanTrackTitle, normalizeSnapshot, parseSpotifyDocumentTitle, parseTimeToMs, parseYouTubeMusicByline,
  splitArtistTitle, trackKey, upscaleArtwork,
} from "../src/index.js";

describe("parseTimeToMs", () => {
  it("parses m:ss and h:mm:ss", () => {
    expect(parseTimeToMs("1:23")).toBe(83_000);
    expect(parseTimeToMs("01:02:03")).toBe(3_723_000);
    expect(parseTimeToMs("-0:15")).toBe(15_000);
    expect(parseTimeToMs(4200)).toBe(4200);
  });
  it("rejects garbage", () => {
    expect(parseTimeToMs("abc")).toBeUndefined();
    expect(parseTimeToMs("")).toBeUndefined();
    expect(parseTimeToMs(NaN)).toBeUndefined();
  });
});

describe("YouTube Music", () => {
  it("parses byline with album and year", () => {
    expect(parseYouTubeMusicByline("Daft Punk • Random Access Memories • 2013")).toEqual({ artist: "Daft Punk", album: "Random Access Memories" });
  });
  it("ignores views/likes for video tracks", () => {
    expect(parseYouTubeMusicByline("M83 • 120M views • 1.2M likes")).toEqual({ artist: "M83" });
  });
  it("cleans video noise from titles", () => {
    expect(cleanTrackTitle("Redbone (Official Video)")).toBe("Redbone");
    expect(cleanTrackTitle("Strobe [Official Audio]")).toBe("Strobe");
    expect(cleanTrackTitle("Song (Lyric Video)")).toBe("Song");
    expect(cleanTrackTitle("Song (Live)")).toBe("Song (Live)");
  });
  it("normalizes a full snapshot", () => {
    const t = normalizeSnapshot({
      source: "youtubeMusic", title: "Midnight City (Official Video)", byline: "M83 - Topic • Hurry Up, We're Dreaming • 2011",
      artworkUrl: "https://lh3.googleusercontent.com/abc=w60-h60-l90-rj", timeInfo: "1:05 / 4:03", isPlaying: true,
      url: "https://music.youtube.com/watch?v=dX3k_QDnzHE",
    }, 1000)!;
    expect(t).toMatchObject({ title: "Midnight City", artist: "M83", album: "Hurry Up, We're Dreaming", progressMs: 65_000, durationMs: 243_000, isPlaying: true, source: "youtubeMusic", observedAt: 1000 });
    expect(t.artworkUrl).toBe("https://lh3.googleusercontent.com/abc=w544-h544-l90-rj");
  });
});

describe("Spotify", () => {
  it("parses document title", () => {
    expect(parseSpotifyDocumentTitle("Blinding Lights • The Weeknd")).toEqual({ title: "Blinding Lights", artist: "The Weeknd" });
    expect(parseSpotifyDocumentTitle("Spotify – Web Player")).toBeNull();
  });
  it("falls back to document title when the widget is missing", () => {
    const t = normalizeSnapshot({ source: "spotify", documentTitle: "Get Lucky • Daft Punk, Pharrell Williams", isPlaying: true })!;
    expect(t.title).toBe("Get Lucky");
    expect(t.artist).toBe("Daft Punk, Pharrell Williams");
  });
});

describe("SoundCloud", () => {
  it("splits 'Artist - Title' uploads", () => {
    expect(splitArtistTitle("deadmau5 - Strobe", "someuploader")).toEqual({ artist: "deadmau5", title: "Strobe" });
    expect(splitArtistTitle("Strobe", "deadmau5")).toEqual({ artist: "deadmau5", title: "Strobe" });
  });
  it("upscales artwork from CSS background-image", () => {
    expect(upscaleArtwork('url("https://i1.sndcdn.com/artworks-000-abc-t50x50.jpg")', "soundcloud")).toBe("https://i1.sndcdn.com/artworks-000-abc-t500x500.jpg");
  });
  it("treats paused players as not playing", () => {
    const t = normalizeSnapshot({ source: "soundcloud", title: "Strobe", artist: "deadmau5", isPlaying: false, position: "0:30", duration: "10:37" })!;
    expect(t.isPlaying).toBe(false);
    expect(t.durationMs).toBe(637_000);
  });
});

describe("Apple Music", () => {
  it("fills artwork size templates", () => {
    expect(upscaleArtwork("https://is1-ssl.mzstatic.com/image/thumb/Music/x/{w}x{h}bb.jpg", "appleMusic")).toBe("https://is1-ssl.mzstatic.com/image/thumb/Music/x/600x600bb.jpg");
    expect(upscaleArtwork("https://is1-ssl.mzstatic.com/image/thumb/Music/x/88x88bb.webp", "appleMusic")).toBe("https://is1-ssl.mzstatic.com/image/thumb/Music/x/600x600bb.webp");
  });
});

describe("normalizeSnapshot", () => {
  it("returns null without a title", () => {
    expect(normalizeSnapshot({ source: "appleMusic", artist: "x" })).toBeNull();
  });
  it("ignores data: artwork", () => {
    expect(normalizeSnapshot({ source: "appleMusic", title: "a", artworkUrl: "data:image/png;base64,xx" })!.artworkUrl).toBeUndefined();
  });
  it("trackKey is case/whitespace insensitive", () => {
    expect(trackKey({ title: " Strobe ", artist: "DEADMAU5" })).toBe(trackKey({ title: "strobe", artist: "deadmau5" }));
  });
});

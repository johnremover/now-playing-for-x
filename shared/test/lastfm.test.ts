import { describe, expect, it } from "vitest";
import { buildRecentTracksUrl, isValidLastfmUsername, LastfmError, lastfmProfileUrl, parseRecentTracks, recentToTrack, relativeTime } from "../src/index.js";

export const SAMPLE = {
  recenttracks: {
    track: [
      {
        artist: { mbid: "", "#text": "Radiohead" }, name: "Everything In Its Right Place", album: { "#text": "Kid A" }, url: "https://www.last.fm/music/Radiohead/_/Everything+in+Its+Right+Place",
        image: [{ size: "small", "#text": "https://lastfm.freetls.fastly.net/i/u/34s/a.png" }, { size: "extralarge", "#text": "https://lastfm.freetls.fastly.net/i/u/300x300/a.png" }],
        "@attr": { nowplaying: "true" },
      },
      {
        artist: { "#text": "M83" }, name: "Midnight City", album: { "#text": "" }, url: "https://www.last.fm/music/M83/_/Midnight+City",
        image: [{ size: "extralarge", "#text": "https://lastfm.freetls.fastly.net/i/u/300x300/2a96cbd8b46e442fc41c2b86b821562f.png" }],
        date: { uts: "1700000000", "#text": "14 Nov 2023, 22:13" },
      },
    ],
    "@attr": { user: "rj", totalPages: "100", page: "1", perPage: "2", total: "150000" },
  },
};

describe("parseRecentTracks", () => {
  it("separates now playing from history", () => {
    const r = parseRecentTracks(SAMPLE);
    expect(r.username).toBe("rj");
    expect(r.totalScrobbles).toBe(150000);
    expect(r.nowPlaying).toMatchObject({ title: "Everything In Its Right Place", artist: "Radiohead", album: "Kid A", nowPlaying: true, artworkUrl: "https://lastfm.freetls.fastly.net/i/u/300x300/a.png" });
    expect(r.recent).toHaveLength(1);
    expect(r.recent[0]).toMatchObject({ title: "Midnight City", artist: "M83", playedAt: 1_700_000_000_000 });
    expect(r.recent[0]!.album).toBeUndefined();
    expect(r.recent[0]!.artworkUrl).toBeUndefined(); // placeholder star image is dropped
  });
  it("handles a single track object (Last.fm returns an object when limit=1)", () => {
    const r = parseRecentTracks({ recenttracks: { track: SAMPLE.recenttracks.track[1], "@attr": { user: "rj" } } });
    expect(r.nowPlaying).toBeNull();
    expect(r.recent).toHaveLength(1);
  });
  it("handles an empty history", () => {
    const r = parseRecentTracks({ recenttracks: { track: [], "@attr": { user: "new" } } });
    expect(r.recent).toEqual([]);
    expect(r.nowPlaying).toBeNull();
  });
  it("throws LastfmError with the API error code", () => {
    try {
      parseRecentTracks({ error: 6, message: "User not found" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(LastfmError);
      expect((e as LastfmError).code).toBe(6);
    }
    expect(() => parseRecentTracks(null)).toThrow(LastfmError);
    expect(() => parseRecentTracks({ foo: 1 })).toThrow(/Malformed/);
  });
  it("converts to a Track", () => {
    const t = recentToTrack(parseRecentTracks(SAMPLE).nowPlaying!, 5);
    expect(t).toMatchObject({ source: "lastfm", isPlaying: true, detectedVia: "scrobble", observedAt: 5 });
  });
});

describe("helpers", () => {
  it("builds URLs", () => {
    expect(lastfmProfileUrl("rj")).toBe("https://www.last.fm/user/rj");
    const u = new URL(buildRecentTracksUrl("rj", "KEY", 500));
    expect(u.searchParams.get("method")).toBe("user.getrecenttracks");
    expect(u.searchParams.get("limit")).toBe("50");
    expect(u.searchParams.get("format")).toBe("json");
  });
  it("validates usernames", () => {
    expect(isValidLastfmUsername("rj")).toBe(true);
    expect(isValidLastfmUsername("1abc")).toBe(false);
    expect(isValidLastfmUsername("a")).toBe(false);
  });
  it("formats relative time", () => {
    expect(relativeTime(0, 30_000)).toBe("just now");
    expect(relativeTime(0, 5 * 60_000)).toBe("5m ago");
    expect(relativeTime(0, 3 * 3600_000)).toBe("3h ago");
  });
});

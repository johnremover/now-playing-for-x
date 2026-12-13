import { describe, expect, it } from "vitest";
import { BioSyncThrottle, bioLength, formatBio, X_BIO_MAX_LENGTH, type Track } from "../src/index.js";

const track: Track = { title: "Midnight City", artist: "M83", album: "Hurry Up", source: "spotify", isPlaying: true };

describe("formatBio", () => {
  it("renders the default template", () => {
    expect(formatBio("🎵 {track} — {artist}", track)).toBe("🎵 Midnight City — M83");
  });
  it("supports all placeholders", () => {
    expect(formatBio("{title} by {artist} from {album} on {source} {lastfmUser}", track, { lastfmUsername: "rj" })).toBe("Midnight City by M83 from Hurry Up on Spotify rj");
  });
  it("appends a Last.fm link when requested", () => {
    expect(formatBio("🎵 {track} — {artist}", track, { lastfmUsername: "rj", includeLastfmLink: true })).toBe("🎵 Midnight City — M83 · https://www.last.fm/user/rj");
  });
  it("does not append a link without a username", () => {
    expect(formatBio("🎵 {track}", track, { includeLastfmLink: true })).toBe("🎵 Midnight City");
  });
  it("never exceeds X's 160 character limit and keeps the template", () => {
    const long: Track = { ...track, title: "A".repeat(200), artist: "B".repeat(100) };
    const out = formatBio("🎵 {track} — {artist} · {lastfm}", long, { lastfmUsername: "someone" });
    expect(bioLength(out)).toBeLessThanOrEqual(X_BIO_MAX_LENGTH);
    expect(out.startsWith("🎵 ")).toBe(true);
    expect(out).toContain("https://www.last.fm/user/someone");
    expect(out).toContain("…");
  });
});

describe("BioSyncThrottle", () => {
  it("enforces a cooldown and skips identical text", () => {
    const t = new BioSyncThrottle(60_000);
    expect(t.canWrite("a", 0)).toBe(true);
    t.record("a", 0);
    expect(t.waitMs("a", 1_000_000)).toBe(Infinity);
    expect(t.canWrite("b", 30_000)).toBe(false);
    expect(t.waitMs("b", 30_000)).toBe(30_000);
    expect(t.canWrite("b", 60_000)).toBe(true);
  });
  it("round-trips through snapshot/restore", () => {
    const a = new BioSyncThrottle(1000);
    a.record("x", 500);
    const b = new BioSyncThrottle(1000);
    b.restore(JSON.parse(JSON.stringify(a.snapshot())));
    expect(b.canWrite("y", 1000)).toBe(false);
    expect(b.canWrite("y", 1500)).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import type { Track } from "@xma/shared";
import { leaseMs, MAX_LEASE_MS, MIN_LEASE_MS, progressNow, publishReason, RENEW_BEFORE_MS, type PublishedPresence } from "../src/lib/presenceLease.js";

const T0 = 10_000_000;
const song = (o: Partial<Track> = {}): Track => ({ title: "Midnight City", artist: "M83", source: "spotify", isPlaying: true, progressMs: 30_000, durationMs: 240_000, observedAt: T0, ...o });
const prev = (o: Partial<PublishedPresence> = {}): PublishedPresence => ({ handle: "alice", key: "midnight city\u0000m83|spotify", isPlaying: true, progressMs: 30_000, publishedAt: T0, leaseUntil: T0 + 270_000, ...o });
const KEY = "midnight city\u0000m83|spotify";

describe("leaseMs", () => {
  it("lasts until the track ends plus a 60s buffer", () => {
    expect(leaseMs(song(), T0)).toBe(240_000 - 30_000 + 60_000);
  });
  it("accounts for time since the snapshot", () => {
    expect(leaseMs(song(), T0 + 20_000)).toBe(240_000 - 50_000 + 60_000);
  });
  it("is at least 60s (KV minimum) and at most 10 minutes", () => {
    expect(leaseMs(song({ progressMs: 240_000 }), T0)).toBe(MIN_LEASE_MS);
    expect(leaseMs(song({ durationMs: 3_600_000 }), T0)).toBe(MAX_LEASE_MS);
    expect(leaseMs(song({ durationMs: undefined }), T0)).toBe(MAX_LEASE_MS);
    expect(leaseMs(song({ isPlaying: false }), T0)).toBe(MAX_LEASE_MS);
  });
});

describe("publishReason", () => {
  it("publishes the first time", () => {
    expect(publishReason(null, "alice", song(), KEY, T0)).toBe("forced");
  });
  it("does not publish again while the same track keeps playing (no heartbeat)", () => {
    for (const dt of [30_000, 60_000, 120_000, 200_000]) {
      expect(publishReason(prev(), "alice", song({ progressMs: 30_000 + dt, observedAt: T0 + dt }), KEY, T0 + dt)).toBeNull();
    }
  });
  it("publishes on track change, pause/resume, seek, handle change and forced updates", () => {
    expect(publishReason(prev(), "alice", song({ title: "Other" }), "other\u0000m83|spotify", T0 + 30_000)).toBe("track");
    expect(publishReason(prev(), "alice", song({ isPlaying: false, progressMs: 60_000, observedAt: T0 + 30_000 }), KEY, T0 + 30_000)).toBe("playback");
    expect(publishReason(prev(), "alice", song({ progressMs: 150_000, observedAt: T0 + 30_000 }), KEY, T0 + 30_000)).toBe("seek");
    expect(publishReason(prev(), "bob", song({ progressMs: 60_000, observedAt: T0 + 30_000 }), KEY, T0 + 30_000)).toBe("handle");
    expect(publishReason(prev(), "alice", song(), KEY, T0, true)).toBe("forced");
  });
  it("renews shortly before the lease runs out", () => {
    const p = prev({ leaseUntil: T0 + MAX_LEASE_MS });
    const at = T0 + MAX_LEASE_MS - RENEW_BEFORE_MS;
    expect(publishReason(p, "alice", song({ durationMs: 3_600_000, progressMs: 30_000 + (at - T0), observedAt: at }), KEY, at)).toBe("renew");
    expect(RENEW_BEFORE_MS).toBeGreaterThan(30_000);
  });
  it("tolerates small progress jitter", () => {
    expect(publishReason(prev(), "alice", song({ progressMs: 63_000, observedAt: T0 + 30_000 }), KEY, T0 + 30_000)).toBeNull();
  });
});

describe("progressNow", () => {
  it("moves progress forward while playing and clamps to the duration", () => {
    expect(progressNow(song(), T0 + 10_000)).toBe(40_000);
    expect(progressNow(song({ isPlaying: false }), T0 + 10_000)).toBe(30_000);
    expect(progressNow(song(), T0 + 999_000)).toBe(240_000);
    expect(progressNow(song({ progressMs: undefined }), T0)).toBeUndefined();
  });
});

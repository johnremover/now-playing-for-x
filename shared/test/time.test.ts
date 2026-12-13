import { describe, expect, it } from "vitest";
import { estimateProgress, formatClock } from "../src/index.js";

describe("formatClock", () => {
  it("formats MM:SS and H:MM:SS", () => {
    expect(formatClock(0)).toBe("00:00");
    expect(formatClock(119_000)).toBe("01:59");
    expect(formatClock(221_999)).toBe("03:41");
    expect(formatClock(3_725_000)).toBe("1:02:05");
  });
  it("is safe for bad input", () => {
    expect(formatClock(undefined)).toBe("00:00");
    expect(formatClock(-5)).toBe("00:00");
    expect(formatClock(NaN)).toBe("00:00");
  });
});

describe("estimateProgress", () => {
  const base = { durationMs: 200_000, isPlaying: true, observedAt: 1_000 };
  it("advances while playing", () => {
    expect(estimateProgress({ ...base, progressMs: 10_000 }, 6_000)).toBe(15_000);
  });
  it("freezes while paused", () => {
    expect(estimateProgress({ ...base, isPlaying: false, progressMs: 10_000 }, 60_000)).toBe(10_000);
  });
  it("clamps to the duration and handles unknown position", () => {
    expect(estimateProgress({ ...base, progressMs: 199_000 }, 100_000)).toBe(200_000);
    expect(estimateProgress({ ...base }, 5_000)).toBeUndefined();
  });
  it("never goes negative when clocks disagree", () => {
    expect(estimateProgress({ ...base, progressMs: 5_000, observedAt: 50_000 }, 1_000)).toBe(5_000);
  });
});

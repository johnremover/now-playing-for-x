import { describe, expect, it } from "vitest";
import * as shared from "../src/index.js";
import { isValidLastfmUsername, lastfmProfileUrl } from "../src/index.js";

describe("Last.fm profile link", () => {
  it("builds the profile URL and encodes the username", () => {
    expect(lastfmProfileUrl("rj")).toBe("https://www.last.fm/user/rj");
    expect(lastfmProfileUrl(" a b/c ")).toBe("https://www.last.fm/user/a%20b%2Fc");
  });
  it("validates usernames", () => {
    expect(isValidLastfmUsername("rj")).toBe(true);
    expect(isValidLastfmUsername("Some_User-1")).toBe(true);
    expect(isValidLastfmUsername("1abc")).toBe(false);
    expect(isValidLastfmUsername("a")).toBe(false);
    expect(isValidLastfmUsername("has space")).toBe(false);
  });
  it("has no listening-activity (API) helpers", () => {
    expect(Object.keys(shared).filter((k) => /recent|scrobble|lastfmApi|LastfmError/i.test(k))).toEqual([]);
  });
});

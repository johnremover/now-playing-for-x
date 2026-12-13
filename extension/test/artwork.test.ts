import { describe, expect, it } from "vitest";
import { ArtworkCache, bytesToBase64, MAX_ARTWORK_BYTES, type ArtFetch } from "../src/lib/artwork.js";

const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const ok = (type = "image/png", bytes = png) => async () => ({ ok: true, headers: { get: () => type }, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer });

describe("ArtworkCache", () => {
  it("returns a data URL with the response mime type", async () => {
    const c = new ArtworkCache(ok("image/jpeg; charset=binary"));
    const d = await c.get("https://i.scdn.co/image/abc");
    expect(d).toBe("data:image/jpeg;base64," + bytesToBase64(png));
    expect(d!.startsWith("data:image/jpeg;base64,iVBORw")).toBe(true);
  });

  it("caches by URL and de-duplicates concurrent requests", async () => {
    let calls = 0;
    const f: ArtFetch = async (u) => (calls++, ok()());
    const c = new ArtworkCache(f);
    const [a, b] = await Promise.all([c.get("https://x/a.png"), c.get("https://x/a.png")]);
    await c.get("https://x/a.png");
    expect(a).toBe(b);
    expect(calls).toBe(1);
  });

  it("evicts the least recently used entry", async () => {
    let calls = 0;
    const c = new ArtworkCache(async () => (calls++, ok()()), 2);
    await c.get("https://x/1");
    await c.get("https://x/2");
    await c.get("https://x/1"); // 1 is now most recent
    await c.get("https://x/3"); // evicts 2
    expect(c.size).toBe(2);
    calls = 0;
    await c.get("https://x/1");
    expect(calls).toBe(0);
    await c.get("https://x/2");
    expect(calls).toBe(1);
  });

  it("rejects non-https, non-image, failed and oversized responses", async () => {
    expect(await new ArtworkCache(ok()).get("http://insecure/a.png")).toBeNull();
    expect(await new ArtworkCache(ok()).get(undefined)).toBeNull();
    expect(await new ArtworkCache(ok("text/html")).get("https://x/a")).toBeNull();
    expect(await new ArtworkCache(async () => ({ ok: false, headers: { get: () => "image/png" }, arrayBuffer: async () => new ArrayBuffer(1) })).get("https://x/a")).toBeNull();
    expect(await new ArtworkCache(ok("image/png", new Uint8Array(MAX_ARTWORK_BYTES + 1))).get("https://x/big")).toBeNull();
    expect(await new ArtworkCache(async () => { throw new Error("net"); }).get("https://x/a")).toBeNull();
  });

  it("backs off after a failure, then retries", async () => {
    let now = 0, calls = 0;
    const c = new ArtworkCache(async () => { calls++; throw new Error("down"); }, 10, () => now, 60_000);
    await c.get("https://x/a");
    now = 30_000;
    await c.get("https://x/a");
    expect(calls).toBe(1);
    now = 61_000;
    await c.get("https://x/a");
    expect(calls).toBe(2);
  });

  it("encodes large buffers without overflowing the call stack", () => {
    const big = new Uint8Array(500_000).fill(65);
    expect(bytesToBase64(big).length).toBe(Math.ceil(500_000 / 3) * 4);
  });
});

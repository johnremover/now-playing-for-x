export const MAX_ARTWORK_BYTES = 3 * 1024 * 1024;

export interface ArtResponse {
  ok: boolean;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}
export type ArtFetch = (url: string) => Promise<ArtResponse>;

export function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Downloads cover art in the background worker (which isn't bound by x.com's img-src CSP) and returns it as a data: URL.
 * LRU-cached by URL, de-duplicates concurrent requests, and remembers failures for a minute so a bad CDN isn't hammered.
 */
export class ArtworkCache {
  private ok = new Map<string, string>();
  private inflight = new Map<string, Promise<string | null>>();
  private failedAt = new Map<string, number>();

  constructor(
    private fetchFn: ArtFetch,
    private max = 80,
    private now: () => number = Date.now,
    private retryMs = 60_000,
  ) {}

  get size(): number {
    return this.ok.size;
  }

  async get(url: string | null | undefined): Promise<string | null> {
    if (!url || !/^https:\/\//i.test(url)) return null;
    const hit = this.ok.get(url);
    if (hit !== undefined) {
      this.ok.delete(url); // refresh recency
      this.ok.set(url, hit);
      return hit;
    }
    const failed = this.failedAt.get(url);
    if (failed !== undefined && this.now() - failed < this.retryMs) return null;
    let p = this.inflight.get(url);
    if (!p) {
      p = this.load(url).finally(() => this.inflight.delete(url));
      this.inflight.set(url, p);
    }
    return p;
  }

  private async load(url: string): Promise<string | null> {
    try {
      const res = await this.fetchFn(url);
      const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      if (!res.ok || !type.startsWith("image/")) throw new Error("not an image");
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length === 0 || buf.length > MAX_ARTWORK_BYTES) throw new Error("bad size");
      const dataUrl = "data:" + type + ";base64," + bytesToBase64(buf);
      this.failedAt.delete(url);
      this.ok.set(url, dataUrl);
      while (this.ok.size > this.max) this.ok.delete(this.ok.keys().next().value!);
      return dataUrl;
    } catch {
      this.failedAt.set(url, this.now());
      if (this.failedAt.size > 500) this.failedAt.delete(this.failedAt.keys().next().value!);
      return null;
    }
  }
}

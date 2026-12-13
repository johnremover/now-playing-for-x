import { buildRecentTracksUrl, isValidLastfmUsername, LastfmError, parseRecentTracks, type ParsedRecentTracks } from "@xma/shared";

export type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Server-side Last.fm client with a short cache so many viewers don't multiply API calls. */
export class LastfmProxy {
  private cache = new Map<string, { at: number; data: ParsedRecentTracks }>();

  constructor(
    private apiKey: string | undefined,
    private fetchFn: FetchLike = (u) => fetch(u),
    private cacheMs = 20_000,
    private now: () => number = Date.now,
  ) {}

  get configured(): boolean {
    return Boolean(this.apiKey);
  }

  async recent(username: string, limit = 10): Promise<ParsedRecentTracks> {
    if (!this.apiKey) throw new LastfmError("LASTFM_API_KEY is not configured on the server", 503);
    if (!isValidLastfmUsername(username)) throw new LastfmError("Invalid Last.fm username", 400);
    const key = username.toLowerCase() + ":" + limit;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < this.cacheMs) return hit.data;
    const res = await this.fetchFn(buildRecentTracksUrl(username, this.apiKey, limit));
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new LastfmError("Last.fm returned invalid JSON", 502);
    }
    // Last.fm returns JSON error bodies (with HTTP 4xx) – parseRecentTracks turns them into LastfmError.
    const data = parseRecentTracks(json);
    this.cache.set(key, { at: this.now(), data });
    if (this.cache.size > 2000) this.cache.delete(this.cache.keys().next().value!);
    return data;
  }
}

/** Map Last.fm error codes to HTTP statuses for our API. */
export function lastfmErrorStatus(e: LastfmError): number {
  if (e.code === 6) return 404; // user not found
  if (e.code === 17) return 403; // private profile
  if (e.code === 29) return 429; // rate limited
  if (e.code === 400 || e.code === 503 || e.code === 502) return e.code;
  return 502;
}

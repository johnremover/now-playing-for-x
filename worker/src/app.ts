import { ALL_SOURCES, isValidLastfmUsername, normalizeHandle, type Presence, type PublicUserProfile, type Track } from "@xma/shared";
import type { Env, KV } from "./kv.js";

/** Same limits and routes as server/src/app.ts (the Node backend). */
export const DEFAULT_TTL_MS = 90_000;
export const MIN_TTL_MS = 5_000;
export const MAX_TTL_MS = 10 * 60_000;
export const MAX_BODY = 32 * 1024;
export const MAX_BATCH = 100;
/** Cloudflare KV rejects expirationTtl below 60s; expiresAt inside the value is what readers honour. */
const KV_MIN_TTL_S = 60;
/** Inactive handle claims expire after 30 days so abandoned usernames free up automatically. */
const PROFILE_TTL_S = 30 * 24 * 60 * 60;
const PROFILE_REFRESH_MS = 24 * 60 * 60 * 1000;
/** Skip a KV write when the same track is already stored with at least half its TTL left (KV free tier allows 1000 writes/day). */
const SKIP_WRITE_PROGRESS_DRIFT_MS = 5_000;

interface StoredUser {
  handle: string;
  lastfmUsername?: string;
  /** sha256 hex of the client's write token (claim-on-first-use). */
  tokenHash: string;
  createdAt: number;
  updatedAt: number;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const presenceKey = (h: string) => "presence:" + h;
const profileKey = (h: string) => "profile:" + h;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);

/** Validate and sanitise a track coming from a client (identical rules to the Node server). */
export function sanitizeTrack(raw: any): Track {
  if (!raw || typeof raw !== "object") throw new HttpError(400, "track required");
  const title = str(raw.title, 300);
  if (!title) throw new HttpError(400, "track.title required");
  const source = ALL_SOURCES.includes(raw.source) ? raw.source : null;
  if (!source) throw new HttpError(400, "track.source invalid");
  const t: Track = { title, artist: str(raw.artist, 300) || "Unknown artist", source, isPlaying: raw.isPlaying !== false };
  const album = str(raw.album, 300);
  if (album) t.album = album;
  for (const k of ["artworkUrl", "url"] as const) {
    const u = str(raw[k], 1000);
    if (u && /^https:\/\//i.test(u)) t[k] = u;
  }
  for (const k of ["progressMs", "durationMs"] as const) {
    if (typeof raw[k] === "number" && Number.isFinite(raw[k]) && raw[k] >= 0) t[k] = Math.round(raw[k]);
  }
  if (["tab", "api", "local"].includes(raw.detectedVia)) t.detectedVia = raw.detectedVia;
  return t;
}

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function publicProfile(u: StoredUser | null): PublicUserProfile | null {
  if (!u) return null;
  return u.lastfmUsername ? { handle: u.handle, lastfmUsername: u.lastfmUsername } : { handle: u.handle };
}

function liveOrNull(p: Presence | null | undefined, now: number): Presence | null {
  return p && p.expiresAt > now ? p : null;
}

async function readJson(req: Request): Promise<any> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY) throw new HttpError(413, "body too large");
  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_BODY) throw new HttpError(413, "body too large");
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get("origin");
  const h: Record<string, string> = {
    vary: "origin",
    "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,x-xma-token,x-admin-token,authorization",
    "access-control-max-age": "600",
  };
  const allowed = env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean) : "*";
  if (allowed === "*") h["access-control-allow-origin"] = origin ?? "*";
  else if (origin && allowed.includes(origin)) h["access-control-allow-origin"] = origin;
  return h;
}

function json(status: number, body: unknown, extra: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

/**
 * Verify (or claim) a handle with a write token. The first client to write a handle claims it
 * (a profile:<handle> record is created); later writes must present the same token.
 */
async function authorize(kv: KV, req: Request, handle: string, now: number): Promise<StoredUser> {
  const token = req.headers.get("x-xma-token") ?? undefined;
  if (!token || token.length < 16) throw new HttpError(403, "this handle is claimed by another client (bad or missing X-XMA-Token)");
  const hash = await sha256Hex(token);
  const u = await kv.get<StoredUser>(profileKey(handle), "json");
  if (!u) {
    const created: StoredUser = { handle, tokenHash: hash, createdAt: now, updatedAt: now };
    await kv.put(profileKey(handle), JSON.stringify(created), { expirationTtl: PROFILE_TTL_S });
    return created;
  }
  if (!safeEqual(u.tokenHash, hash)) throw new HttpError(403, "this handle is claimed by another client (bad or missing X-XMA-Token)");
  if (now - u.updatedAt > PROFILE_REFRESH_MS) {
    const refreshed: StoredUser = { ...u, updatedAt: now };
    await kv.put(profileKey(handle), JSON.stringify(refreshed), { expirationTtl: PROFILE_TTL_S });
    return refreshed;
  }
  return u;
}

async function setLastfm(kv: KV, u: StoredUser, lfm: string | null, now: number): Promise<StoredUser> {
  if ((u.lastfmUsername ?? null) === lfm) return u;
  const next: StoredUser = { ...u, updatedAt: now };
  if (lfm) next.lastfmUsername = lfm;
  else delete next.lastfmUsername;
  await kv.put(profileKey(u.handle), JSON.stringify(next), { expirationTtl: PROFILE_TTL_S });
  return next;
}

function requireAdmin(req: Request, env: Env): void {
  if (!env.ADMIN_TOKEN) throw new HttpError(503, "admin endpoints not configured");
  const headerToken = req.headers.get("x-admin-token");
  const auth = req.headers.get("authorization");
  const bearer = auth && auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : undefined;
  const presented = headerToken || bearer;
  if (!presented || !safeEqual(presented, env.ADMIN_TOKEN)) throw new HttpError(403, "forbidden");
}

const sameTrack = (a: Track, b: Track) =>
  a.title === b.title && a.artist === b.artist && a.source === b.source && a.isPlaying === b.isPlaying && a.url === b.url && a.album === b.album && a.durationMs === b.durationMs;

async function route(req: Request, env: Env, now: number): Promise<{ status: number; body: unknown }> {
  const kv = env.PRESENCE_KV;
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const m = req.method;
  let match: RegExpExecArray | null;
  const defaultTtlMs = (Number(env.PRESENCE_TTL_SECONDS) || DEFAULT_TTL_MS / 1000) * 1000;

  if (m === "GET" && (path === "/" || path === "/health")) {
    return { status: 200, body: { ok: true, name: "x-music-activity", backend: "cloudflare-workers" } };
  }

  if (path === "/api/presence" && m === "PUT") {
    const body = await readJson(req);
    const h = normalizeHandle(body.handle);
    if (!h) throw new HttpError(400, "valid handle required");
    let user = await authorize(kv, req, h, now);
    const track = sanitizeTrack(body.track);
    const lfm = str(body.lastfmUsername, 32);
    const ttlMs = Math.max(MIN_TTL_MS, Math.min(MAX_TTL_MS, typeof body.ttlSeconds === "number" && body.ttlSeconds ? body.ttlSeconds * 1000 : defaultTtlMs));
    if (lfm !== undefined) user = await setLastfm(kv, user, lfm && isValidLastfmUsername(lfm) ? lfm : null, now);

    const existing = liveOrNull(await kv.get<Presence>(presenceKey(h), "json"), now);
    if (existing && sameTrack(existing.track, track) && !track.isPlaying === !existing.track.isPlaying && existing.lastfmUsername === user.lastfmUsername) {
      const expected = (existing.track.progressMs ?? 0) + (existing.track.isPlaying ? now - (existing.track.observedAt ?? existing.updatedAt) : 0);
      const drift = Math.abs(expected - (track.progressMs ?? 0));
      const remaining = existing.expiresAt - now;
      if (remaining > ttlMs / 2 && (track.progressMs === undefined || drift < SKIP_WRITE_PROGRESS_DRIFT_MS)) {
        return { status: 200, body: { presence: existing } };
      }
    }
    const p: Presence = { handle: h, track: { ...track, observedAt: track.observedAt ?? now }, updatedAt: now, expiresAt: now + ttlMs };
    if (user.lastfmUsername) p.lastfmUsername = user.lastfmUsername;
    await kv.put(presenceKey(h), JSON.stringify(p), { expirationTtl: Math.max(KV_MIN_TTL_S, Math.ceil(ttlMs / 1000)) });
    return { status: 200, body: { presence: p } };
  }

  if (path === "/api/presence" && m === "DELETE") {
    const body = await readJson(req);
    const h = normalizeHandle(body.handle ?? url.searchParams.get("handle"));
    if (!h) throw new HttpError(400, "valid handle required");
    await authorize(kv, req, h, now);
    await kv.delete(presenceKey(h));
    return { status: 200, body: { ok: true } };
  }

  if (path === "/api/presence/batch" && m === "POST") {
    const body = await readJson(req);
    if (!Array.isArray(body.handles)) throw new HttpError(400, "handles[] required");
    if (body.handles.length > MAX_BATCH) throw new HttpError(400, "at most " + MAX_BATCH + " handles per batch");
    const handles = [...new Set<string>(body.handles.map((x: unknown) => normalizeHandle(String(x))).filter(Boolean))];
    const presence: Record<string, Presence | null> = {};
    const profiles: Record<string, { lastfmUsername?: string }> = {};
    if (handles.length) {
      const found = await kv.get<Presence>(handles.map(presenceKey), "json");
      for (const h of handles) presence[h] = liveOrNull(found.get(presenceKey(h)), now);
      const live = handles.filter((h) => presence[h]);
      if (live.length) {
        const users = await kv.get<StoredUser>(live.map(profileKey), "json");
        for (const h of live) {
          const lfm = users.get(profileKey(h))?.lastfmUsername;
          if (lfm) profiles[h] = { lastfmUsername: lfm };
        }
      }
    }
    return { status: 200, body: { presence, profiles, serverTime: now } };
  }

  if (m === "GET" && (match = /^\/api\/presence\/([^/]+)$/.exec(path))) {
    const h = normalizeHandle(decodeURIComponent(match[1]!));
    if (!h) throw new HttpError(400, "invalid handle");
    const [p, u] = await Promise.all([kv.get<Presence>(presenceKey(h), "json"), kv.get<StoredUser>(profileKey(h), "json")]);
    return { status: 200, body: { presence: liveOrNull(p, now), profile: publicProfile(u) } };
  }

  if ((match = /^\/api\/users\/([^/]+)$/.exec(path))) {
    const h = normalizeHandle(decodeURIComponent(match[1]!));
    if (!h) throw new HttpError(400, "invalid handle");
    if (m === "GET") {
      const u = publicProfile(await kv.get<StoredUser>(profileKey(h), "json"));
      return u ? { status: 200, body: { user: u } } : { status: 404, body: { error: "not found" } };
    }
    if (m === "PUT") {
      const user = await authorize(kv, req, h, now);
      const body = await readJson(req);
      const lfm = body.lastfmUsername === null ? null : str(body.lastfmUsername, 32);
      if (lfm && !isValidLastfmUsername(lfm)) throw new HttpError(400, "invalid Last.fm username");
      return { status: 200, body: { user: publicProfile(await setLastfm(kv, user, lfm || null, now)) } };
    }
    if (m === "DELETE") {
      await authorize(kv, req, h, now);
      await Promise.all([kv.delete(profileKey(h)), kv.delete(presenceKey(h))]);
      return { status: 200, body: { ok: true, freed: h } };
    }
  }

  if (path === "/api/admin/handles" && m === "GET") {
    requireAdmin(req, env);
    if (!kv.list) throw new HttpError(501, "KV list unavailable");
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await kv.list({ prefix: "profile:", limit: 1000, ...(cursor ? { cursor } : {}) });
      for (const k of page.keys) keys.push(k.name);
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    const profiles: { handle: string; lastfmUsername?: string; createdAt: number; updatedAt: number; active: boolean }[] = [];
    for (let i = 0; i < keys.length; i += 100) {
      const chunk = keys.slice(i, i + 100);
      const handles = chunk.map((k) => k.slice("profile:".length));
      const [users, presences] = await Promise.all([
        kv.get<StoredUser>(chunk, "json"),
        kv.get<Presence>(handles.map(presenceKey), "json"),
      ]);
      for (let j = 0; j < chunk.length; j++) {
        const u = users.get(chunk[j]!);
        if (!u) continue;
        const p = liveOrNull(presences.get(presenceKey(handles[j]!)), now);
        profiles.push({
          handle: u.handle,
          ...(u.lastfmUsername ? { lastfmUsername: u.lastfmUsername } : {}),
          createdAt: u.createdAt,
          updatedAt: u.updatedAt,
          active: Boolean(p),
        });
      }
    }
    profiles.sort((a, b) => b.updatedAt - a.updatedAt);
    return { status: 200, body: { handles: profiles, count: profiles.length } };
  }

  if (m === "DELETE" && (match = /^\/api\/admin\/handles\/([^/]+)$/.exec(path))) {
    requireAdmin(req, env);
    const h = normalizeHandle(decodeURIComponent(match[1]!));
    if (!h) throw new HttpError(400, "invalid handle");
    await Promise.all([kv.delete(profileKey(h)), kv.delete(presenceKey(h))]);
    return { status: 200, body: { ok: true, freed: h } };
  }

  throw new HttpError(404, "not found");
}

/** Handle one request. `now` is injectable for tests. */
export async function handleRequest(req: Request, env: Env, now: number = Date.now()): Promise<Response> {
  const cors = corsHeaders(req, env);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  try {
    const r = await route(req, env, now);
    return json(r.status, r.body, cors);
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.message }, cors);
    console.error(e);
    return json(500, { error: "internal error" }, cors);
  }
}

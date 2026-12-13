import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isValidLastfmUsername, LastfmError, normalizeHandle, type Track, ALL_SOURCES } from "@xma/shared";
import { PresenceStore } from "./presenceStore.js";
import { UserStore } from "./userStore.js";
import { LastfmProxy, lastfmErrorStatus } from "./lastfmProxy.js";

export interface AppDeps {
  presence: PresenceStore;
  users: UserStore;
  lastfm: LastfmProxy;
  allowedOrigins?: string[] | "*";
}

const MAX_BODY = 32 * 1024;
const MAX_BATCH = 100;

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const data = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(data);
}

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, "body too large");
    chunks.push(c as Buffer);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);

/** Validate and sanitise a track coming from a client. */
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
  if (["tab", "api", "scrobble"].includes(raw.detectedVia)) t.detectedVia = raw.detectedVia;
  return t;
}

export function createApp(deps: AppDeps) {
  const { presence, users, lastfm } = deps;
  const allowed = deps.allowedOrigins ?? "*";

  function cors(req: IncomingMessage, res: ServerResponse) {
    const origin = req.headers.origin;
    if (allowed === "*") res.setHeader("access-control-allow-origin", origin ?? "*");
    else if (origin && allowed.includes(origin)) res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "origin");
    res.setHeader("access-control-allow-methods", "GET,POST,PUT,DELETE,OPTIONS");
    res.setHeader("access-control-allow-headers", "content-type,x-xma-token");
    res.setHeader("access-control-max-age", "600");
  }

  function requireAuth(req: IncomingMessage, handle: string) {
    const token = req.headers["x-xma-token"];
    const r = users.authorize(handle, Array.isArray(token) ? token[0] : token);
    if (r === "forbidden") throw new HttpError(403, "this handle is claimed by another client (bad or missing X-XMA-Token)");
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    cors(req, res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const m = req.method ?? "GET";
    let match: RegExpExecArray | null;

    if (m === "GET" && (path === "/" || path === "/health")) {
      return send(res, 200, { ok: true, name: "x-music-activity", presences: presence.size, lastfmConfigured: lastfm.configured });
    }

    if (path === "/api/presence" && m === "PUT") {
      const body = await readJson(req);
      const h = normalizeHandle(body.handle);
      if (!h) throw new HttpError(400, "valid handle required");
      requireAuth(req, h);
      const track = sanitizeTrack(body.track);
      const lfm = str(body.lastfmUsername, 32);
      const ttlMs = typeof body.ttlSeconds === "number" ? body.ttlSeconds * 1000 : undefined;
      if (lfm !== undefined) users.update(h, { lastfmUsername: lfm && isValidLastfmUsername(lfm) ? lfm : null });
      const stored = users.getPublic(h);
      const p = presence.set(h, track, { ...(ttlMs ? { ttlMs } : {}), ...(stored?.lastfmUsername ? { lastfmUsername: stored.lastfmUsername } : {}) });
      return send(res, 200, { presence: p });
    }

    if (path === "/api/presence" && m === "DELETE") {
      const body = await readJson(req);
      const h = normalizeHandle(body.handle ?? url.searchParams.get("handle"));
      if (!h) throw new HttpError(400, "valid handle required");
      requireAuth(req, h);
      presence.delete(h);
      return send(res, 200, { ok: true });
    }

    if (path === "/api/presence/batch" && m === "POST") {
      const body = await readJson(req);
      if (!Array.isArray(body.handles)) throw new HttpError(400, "handles[] required");
      if (body.handles.length > MAX_BATCH) throw new HttpError(400, "at most " + MAX_BATCH + " handles per batch");
      const result = presence.getMany(body.handles.map(String));
      const profiles: Record<string, { lastfmUsername?: string }> = {};
      for (const h of Object.keys(result)) {
        const u = users.getPublic(h);
        if (u?.lastfmUsername) profiles[h] = { lastfmUsername: u.lastfmUsername };
      }
      return send(res, 200, { presence: result, profiles, serverTime: Date.now() });
    }

    if (m === "GET" && (match = /^\/api\/presence\/([^/]+)$/.exec(path))) {
      const h = normalizeHandle(decodeURIComponent(match[1]!));
      if (!h) throw new HttpError(400, "invalid handle");
      return send(res, 200, { presence: presence.get(h), profile: users.getPublic(h) });
    }

    if ((match = /^\/api\/users\/([^/]+)$/.exec(path))) {
      const h = normalizeHandle(decodeURIComponent(match[1]!));
      if (!h) throw new HttpError(400, "invalid handle");
      if (m === "GET") {
        const u = users.getPublic(h);
        return u ? send(res, 200, { user: u }) : send(res, 404, { error: "not found" });
      }
      if (m === "PUT") {
        requireAuth(req, h);
        const body = await readJson(req);
        const lfm = body.lastfmUsername === null ? null : str(body.lastfmUsername, 32);
        if (lfm && !isValidLastfmUsername(lfm)) throw new HttpError(400, "invalid Last.fm username");
        return send(res, 200, { user: users.update(h, { lastfmUsername: lfm ?? null }) });
      }
    }

    if (m === "GET" && (match = /^\/api\/lastfm\/([^/]+)\/recent$/.exec(path))) {
      const username = decodeURIComponent(match[1]!);
      const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit")) || 10));
      try {
        return send(res, 200, await lastfm.recent(username, limit));
      } catch (e) {
        if (e instanceof LastfmError) return send(res, lastfmErrorStatus(e), { error: e.message, code: e.code });
        throw e;
      }
    }

    throw new HttpError(404, "not found");
  }

  const listener = (req: IncomingMessage, res: ServerResponse) => {
    handle(req, res).catch((e: unknown) => {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message });
      console.error(e);
      send(res, 500, { error: "internal error" });
    });
  };
  return { listener, createServer: (): Server => createServer(listener) };
}

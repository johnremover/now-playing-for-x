import {
  LOCAL_MEDIA_URL,
  migrateLegacyBackend,
  BioSyncThrottle,
  demoPresenceFor,
  formatBio,
  normalizeHandle,
  parseLocalMediaResponse,
  pickActiveTrack,
  trackKey,
  type LocalMediaAppToggles,
  type Presence,
  type Settings,
  type Track,
} from "@xma/shared";
import { getSettings, saveSettings } from "./lib/storage.js";
import type { BatchResponse, Msg, ProfileResponse, StatusResponse, XTabMsg, XTabResponse } from "./lib/messages.js";
import { connectSpotify, disconnectSpotify, fetchSpotifyNowPlaying, isSpotifyConnected } from "./lib/spotifyAuth.js";
import { enrichAppleMusicTrack } from "./lib/appleMusic.js";
import { ArtworkCache } from "./lib/artwork.js";
import { leaseMs, progressNow, publishKey, publishReason, RETRY_AFTER_MS, type PublishedPresence } from "./lib/presenceLease.js";

// x.com's CSP blocks remote <img> sources, so cover art is fetched here (host_permissions cover the CDNs) and handed over as data: URLs.
const artwork = new ArtworkCache((u) => fetch(u, { credentials: "omit", referrerPolicy: "no-referrer" }));

async function withArt(p: Presence | null): Promise<Presence | null> {
  if (!p || p.track.artworkDataUrl || !p.track.artworkUrl) return p;
  const artworkDataUrl = await artwork.get(p.track.artworkUrl);
  return artworkDataUrl ? { ...p, track: { ...p.track, artworkDataUrl } } : p;
}

/**
 * The track as sent to the server: no data URL, progress moved forward to "now", and observedAt set to "now".
 * Viewers extrapolate progress from observedAt, so it must be the moment progressMs refers to (otherwise the
 * time since the tab snapshot was counted twice and the progress bar ran ahead).
 */
function outgoingTrack(t: Track, now: number): Track {
  const { artworkDataUrl: _drop, ...rest } = t;
  const p = progressNow(t, now);
  if (p !== undefined) rest.progressMs = Math.round(p);
  rest.observedAt = now;
  return rest;
}

/* ------------------------------------------------------------------ state ---------------------------------------------- */
// Service workers are short-lived, so volatile state lives in chrome.storage.session.

interface SessionState {
  tabTracks: Record<string, Track>;
  apiTracks: Record<string, Track>;
  localTrack: Track | null;
  lastPublishedKey: string;
  lastPublishedHandle: string;
  lastPublishedAt: number;
  published: boolean;
  /** v0.1.4: details of the last successful publish, used to skip unchanged updates. */
  lastPublished?: PublishedPresence | null;
  /** Handles this client used before the X handle changed; their claim is released on the next publish pass. */
  pendingRelease?: string[];
  lastPublishFailedAt?: number;
  backendOk: boolean | null;
  lastError: string | null;
}

const EMPTY: SessionState = { tabTracks: {}, apiTracks: {}, localTrack: null, lastPublishedKey: "", lastPublishedHandle: "", lastPublishedAt: 0, published: false, lastPublished: null, pendingRelease: [], lastPublishFailedAt: 0, backendOk: null, lastError: null };

async function loadState(): Promise<SessionState> {
  const { state } = await chrome.storage.session.get("state");
  return { ...EMPTY, ...(state ?? {}) };
}
async function saveState(s: SessionState): Promise<void> {
  await chrome.storage.session.set({ state: s });
}

// Serialize state mutations so concurrent messages don't clobber each other.
let chain: Promise<unknown> = Promise.resolve();
function withState<T>(fn: (s: SessionState) => Promise<T> | T): Promise<T> {
  const run = chain.then(async () => {
    const s = await loadState();
    const r = await fn(s);
    await saveState(s);
    return r;
  });
  chain = run.catch(() => undefined);
  return run;
}

async function clientToken(): Promise<string> {
  const { clientToken } = await chrome.storage.local.get("clientToken");
  if (clientToken) return clientToken as string;
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const t = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  await chrome.storage.local.set({ clientToken: t });
  return t;
}

/* ---------------------------------------------------------------- backend ---------------------------------------------- */

async function api<T>(s: Settings, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(s.backendUrl + path, {
    ...init,
    headers: { "content-type": "application/json", "x-xma-token": await clientToken(), ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as any).error || "HTTP " + res.status);
  return body as T;
}

/* --------------------------------------------------------- source polling ---------------------------------------------- */

const LOCAL_MEDIA_TIMEOUT_MS = 1500;

async function fetchLocalMedia(enabledApps: LocalMediaAppToggles): Promise<Track | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOCAL_MEDIA_TIMEOUT_MS);
  try {
    const res = await fetch(LOCAL_MEDIA_URL, {
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    return parseLocalMediaResponse(body, Date.now(), { enabledApps });
  } catch {
    // Helper not running or timed out: ignore silently so users without the PC app see zero errors.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function pollApis(s: Settings, st: SessionState): Promise<void> {
  st.apiTracks = {};
  st.localTrack = null;
  if (s.paused) return;
  await Promise.all([
    s.integrations.spotifyApi
      ? fetchSpotifyNowPlaying().then(
          (t) => {
            if (t) st.apiTracks.spotify = t;
          },
          (e) => {
            st.lastError = String((e as Error).message ?? e);
          },
        )
      : Promise.resolve(),
    s.integrations.localMedia
      ? fetchLocalMedia(s.integrations.localMediaApps).then((t) => {
          st.localTrack = t;
        })
      : Promise.resolve(),
  ]);
}

function candidates(st: SessionState): Track[] {
  return [...Object.values(st.tabTracks), ...Object.values(st.apiTracks), ...(st.localTrack ? [st.localTrack] : [])];
}

async function computeActive(s: Settings, st: SessionState): Promise<Track | null> {
  if (s.paused) return null;
  let t = pickActiveTrack(candidates(st), s);
  if (t && t.source === "appleMusic" && s.appleMusicDeveloperToken) t = await enrichAppleMusicTrack(t, s.appleMusicDeveloperToken, s.appleMusicStorefront);
  return t;
}

/* --------------------------------------------------------------- publish ----------------------------------------------- */

/**
 * Publish presence only when something viewers can see changed: track, play/pause, seek, handle, or the lease is
 * about to run out. No periodic heartbeat: the lease (ttlSeconds) lasts until the track ends, then KV expires it.
 */
async function publish(s: Settings, st: SessionState, active: Track | null, force = false): Promise<void> {
  const handle = normalizeHandle(s.xHandle);
  const pending = (st.pendingRelease ?? []).filter((h) => h !== handle); // switching back keeps our own claim
  // v0.1.3 behaviour on account switch: drop the old handle's presence right away.
  if (st.published && st.lastPublishedHandle && st.lastPublishedHandle !== handle) {
    try {
      await api(s, "/api/presence", { method: "DELETE", body: JSON.stringify({ handle: st.lastPublishedHandle }) });
    } catch {
      /* ignore cleanup error on account switch */
    }
    st.published = false;
    st.lastPublishedKey = "";
    st.lastPublishedHandle = "";
    st.lastPublished = null;
  }
  // Release the old handle's claim (retried on later ticks if the backend is unreachable).
  if (pending.length && !s.demoMode) {
    const left: string[] = [];
    for (const h of pending) if (!(await releaseHandle(s, h))) left.push(h);
    st.pendingRelease = left;
  } else st.pendingRelease = pending;
  if (!handle || s.demoMode) return; // Demo mode is purely local.
  const now = Date.now();
  try {
    if (active) {
      const key = publishKey(active, trackKey(active));
      const prev = st.lastPublished ?? null;
      const reason = publishReason(prev, handle, active, key, now, force);
      const retryBlocked = !reason && !st.published && now - (st.lastPublishFailedAt ?? 0) < RETRY_AFTER_MS;
      if ((reason || !st.published) && !retryBlocked) {
        const lease = leaseMs(active, now);
        await api(s, "/api/presence", {
          method: "PUT",
          body: JSON.stringify({ handle, track: outgoingTrack(active, now), lastfmUsername: s.lastfmUsername || "", ttlSeconds: Math.ceil(lease / 1000), lease: true }),
        });
        const p = progressNow(active, now);
        st.lastPublished = { handle, key, isPlaying: active.isPlaying, ...(p !== undefined ? { progressMs: p } : {}), publishedAt: now, leaseUntil: now + lease };
        st.lastPublishedKey = key;
        st.lastPublishedHandle = handle;
        st.lastPublishedAt = now;
        st.published = true;
        st.lastPublishFailedAt = 0;
      }
    } else if (st.published) {
      await api(s, "/api/presence", { method: "DELETE", body: JSON.stringify({ handle }) });
      st.published = false;
      st.lastPublishedKey = "";
      st.lastPublishedHandle = "";
      st.lastPublished = null;
    }
    st.backendOk = true;
    if (st.lastError?.startsWith("Backend")) st.lastError = null;
  } catch (e) {
    st.backendOk = false;
    st.lastPublishFailedAt = now;
    if (active) st.published = false; // retry on a later tick (throttled by RETRY_AFTER_MS)
    st.lastError = "Backend: " + String((e as Error).message ?? e);
  }
}

/**
 * Give up a handle: deletes its presence and its permanent claim (profile record) if this client owns it.
 * Used when the user changes their X handle, so whoever takes the old handle later is not blocked by our claim.
 * Returns true when done (including "not ours" / "already gone"), false when it should be retried.
 */
async function releaseHandle(s: Settings, handle: string): Promise<boolean> {
  try {
    await api(s, "/api/users/" + encodeURIComponent(handle), { method: "DELETE" });
    return true;
  } catch (e) {
    const msg = String((e as Error).message ?? e);
    // 403: claimed by another client (nothing of ours to release). 404: older backend without this route.
    return /claimed by another client|HTTP 404|not found/i.test(msg);
  }
}

/**
 * The published handle changed (settings edit, or the extension detected a different logged-in X account):
 * remember the old one so its claim is released and whoever takes that username later is not blocked by it.
 */
async function onHandleChanged(oldHandle: string): Promise<void> {
  await withState((st) => {
    const list = st.pendingRelease ?? [];
    if (!list.includes(oldHandle)) st.pendingRelease = [...list, oldHandle];
  });
  presenceCache.clear();
  await recompute({ poll: true, force: true });
}

/* --------------------------------------------------------------- bio sync ---------------------------------------------- */

interface BioState { applied: boolean; originalBio: string | null; throttle?: { lastWriteAt: number; lastText: string | null }; message: string | null }

async function loadBio(): Promise<BioState> {
  const { bioState } = await chrome.storage.local.get("bioState");
  return { applied: false, originalBio: null, message: null, ...(bioState ?? {}) };
}

async function xTab(): Promise<number | null> {
  const tabs = await chrome.tabs.query({ url: ["https://x.com/*", "https://twitter.com/*"] });
  const t = tabs.find((t) => t.active) ?? tabs[0];
  return t?.id ?? null;
}

async function toXTab(msg: XTabMsg): Promise<XTabResponse> {
  const id = await xTab();
  if (id === null) return { ok: false, error: "Open an x.com tab to sync your bio." };
  try {
    return (await chrome.tabs.sendMessage(id, msg)) as XTabResponse;
  } catch (e) {
    return { ok: false, error: "X tab not ready: " + String((e as Error).message ?? e) };
  }
}

let bioBusy = false;
async function syncBio(s: Settings, active: Track | null): Promise<void> {
  if (bioBusy) return;
  bioBusy = true;
  try {
    const bio = await loadBio();
    const throttle = new BioSyncThrottle(s.bioSync.cooldownMinutes * 60_000);
    throttle.restore(bio.throttle);
    const want = s.bioSync.enabled && !s.paused && !s.demoMode && active?.isPlaying;

    if (!want) {
      if (bio.applied && bio.originalBio !== null) {
        // Restores ignore the cooldown, but keep 15s between writes to be polite to X.
        if (Date.now() - (bio.throttle?.lastWriteAt ?? 0) < 15_000) return;
        const r = await toXTab({ type: "bio:write", text: bio.originalBio });
        if (r.ok) {
          throttle.record(bio.originalBio);
          Object.assign(bio, { applied: false, message: "Original bio restored." });
        } else bio.message = r.error;
      }
    } else if (active) {
      const text = formatBio(s.bioSync.template, active, { lastfmUsername: s.lastfmUsername, includeLastfmLink: s.bioSync.includeLastfmLink });
      if (throttle.canWrite(text)) {
        const cur = await toXTab({ type: "bio:read" });
        if (!cur.ok || !("bio" in cur)) bio.message = cur.ok ? "Unexpected response from X tab." : cur.error;
        else {
          // If the bio isn't the one we last wrote, the user edited it – treat that as the new original.
          if (!bio.applied || cur.bio !== bio.throttle?.lastText) bio.originalBio = cur.bio;
          const r = await toXTab({ type: "bio:write", text });
          if (r.ok) {
            throttle.record(text);
            Object.assign(bio, { applied: true, message: "Bio updated." });
          } else bio.message = r.error;
        }
      }
    }
    bio.throttle = throttle.snapshot();
    await chrome.storage.local.set({ bioState: bio });
  } finally {
    bioBusy = false;
  }
}

/* ----------------------------------------------------------------- tick ------------------------------------------------ */

async function recompute(opts: { poll?: boolean; force?: boolean } = {}): Promise<Track | null> {
  const s = await getSettings();
  const active = await withState(async (st) => {
    if (opts.poll) await pollApis(s, st);
    // Drop tab tracks whose tab is gone or that went silent.
    const now = Date.now();
    for (const [id, t] of Object.entries(st.tabTracks)) if (now - (t.observedAt ?? 0) > 90_000) delete st.tabTracks[id];
    const a = await computeActive(s, st);
    await publish(s, st, a, opts.force);
    return a;
  });
  await chrome.storage.session.set({ active });
  syncBio(s, active).catch(() => undefined);
  return active;
}

// Let content scripts observe the active track (self-preview on X).
chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS" }).catch(() => undefined);
chrome.alarms.create("tick", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "tick") recompute({ poll: true }).catch(() => undefined);
});
chrome.runtime.onStartup.addListener(() => {
  recompute({ poll: true }).catch(() => undefined);
});
chrome.runtime.onInstalled.addListener((d) => {
  clientToken();
  if (d.reason === "update") {
    // v0.1.0: the default backend moved from localhost to the hosted Worker. Move saved localhost settings over once.
    chrome.storage.local.get("settings").then(({ settings }) => {
      const migrated = migrateLegacyBackend(settings);
      if (migrated !== settings) return chrome.storage.local.set({ settings: migrated });
    }).catch(() => undefined);
  }
  if (d.reason === "install") chrome.runtime.openOptionsPage();
  recompute({ poll: true }).catch(() => undefined);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  withState((st) => {
    delete st.tabTracks[String(tabId)];
  }).then(() => recompute());
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.settings) return;
  const before = normalizeHandle((changes.settings.oldValue as Partial<Settings> | undefined)?.xHandle);
  const after = normalizeHandle((changes.settings.newValue as Partial<Settings> | undefined)?.xHandle);
  if (before && before !== after) onHandleChanged(before).catch(() => undefined);
  else recompute({ poll: true, force: true }).catch(() => undefined);
});

/* --------------------------------------------------------------- lookups ----------------------------------------------- */

const presenceCache = new Map<string, { at: number; p: Presence | null; lfm?: string }>();
const PRESENCE_CACHE_MS = 25_000;

async function selfPresence(s: Settings): Promise<Presence | null> {
  const { active } = (await chrome.storage.session.get("active")) as { active?: Track | null };
  const handle = normalizeHandle(s.xHandle);
  if (!active || !handle) return null;
  const now = Date.now();
  return { handle, track: active, updatedAt: now, expiresAt: now + 60_000, ...(s.lastfmUsername ? { lastfmUsername: s.lastfmUsername } : {}) };
}

async function presenceBatchRaw(handles: string[]): Promise<BatchResponse> {
  const s = await getSettings();
  const out: BatchResponse = { presence: {}, profiles: {} };
  const self = normalizeHandle(s.xHandle);
  const list = [...new Set(handles.map(normalizeHandle).filter(Boolean))];
  const now = Date.now();
  const missing: string[] = [];
  for (const h of list) {
    if (h === self) {
      out.presence[h] = (await selfPresence(s)) ?? (s.demoMode ? demoPresenceFor(h, now, true) : null);
      if (s.lastfmUsername) out.profiles[h] = { lastfmUsername: s.lastfmUsername };
    } else if (s.demoMode) {
      out.presence[h] = demoPresenceFor(h, now);
    } else {
      const c = presenceCache.get(h);
      if (c && now - c.at < PRESENCE_CACHE_MS) {
        out.presence[h] = c.p;
        if (c.lfm) out.profiles[h] = { lastfmUsername: c.lfm };
      } else missing.push(h);
    }
  }
  for (let i = 0; i < missing.length; i += 100) {
    const chunk = missing.slice(i, i + 100);
    try {
      const r = await api<BatchResponse>(s, "/api/presence/batch", { method: "POST", body: JSON.stringify({ handles: chunk }) });
      for (const h of chunk) {
        const p = r.presence[h] ?? null;
        const lfm = r.profiles?.[h]?.lastfmUsername;
        presenceCache.set(h, { at: now, p, ...(lfm ? { lfm } : {}) });
        out.presence[h] = p;
        if (lfm) out.profiles[h] = { lastfmUsername: lfm };
      }
    } catch {
      for (const h of chunk) out.presence[h] = null;
    }
  }
  if (presenceCache.size > 5000) presenceCache.clear();
  return out;
}

async function profileRaw(handleRaw: string): Promise<ProfileResponse> {
  const s = await getSettings();
  const handle = normalizeHandle(handleRaw);
  const isSelf = handle !== "" && handle === normalizeHandle(s.xHandle);
  const res: ProfileResponse = { handle, presence: null, isSelf };
  const now = Date.now();

  if (s.demoMode) {
    res.presence = (isSelf ? await selfPresence(s) : null) ?? demoPresenceFor(handle, now, isSelf);
    res.lastfmUsername = (isSelf && s.lastfmUsername) || res.presence?.lastfmUsername || "rj";
    return res;
  }

  if (isSelf) {
    res.presence = await selfPresence(s);
    if (s.lastfmUsername) res.lastfmUsername = s.lastfmUsername;
  }
  try {
    const r = await api<{ presence: Presence | null; profile: { lastfmUsername?: string } | null }>(s, "/api/presence/" + handle);
    res.presence = res.presence ?? r.presence;
    res.lastfmUsername = res.lastfmUsername || r.presence?.lastfmUsername || r.profile?.lastfmUsername;
  } catch {
    /* backend offline – self preview still works */
  }
  return res;
}

async function presenceBatch(handles: string[]): Promise<BatchResponse> {
  const r = await presenceBatchRaw(handles);
  await Promise.all(
    Object.keys(r.presence).map(async (h) => {
      r.presence[h] = await withArt(r.presence[h] ?? null);
    }),
  );
  return r;
}

async function profile(handleRaw: string): Promise<ProfileResponse> {
  const r = await profileRaw(handleRaw);
  r.presence = await withArt(r.presence);
  return r;
}

async function status(): Promise<StatusResponse> {
  const s = await getSettings();
  const st = await loadState();
  const bio = await loadBio();
  const { active } = (await chrome.storage.session.get("active")) as { active?: Track | null };
  return {
    settings: s,
    active: active ?? null,
    candidates: candidates(st),
    spotifyConnected: await isSpotifyConnected(),
    backendOk: st.backendOk,
    lastError: st.lastError,
    bio: { applied: bio.applied, lastWriteAt: bio.throttle?.lastWriteAt && Number.isFinite(bio.throttle.lastWriteAt) ? bio.throttle.lastWriteAt : null, message: bio.message },
  };
}

async function registerDetectedHandle(handleRaw: string, forceActive = false): Promise<Settings> {
  const h = normalizeHandle(handleRaw);
  const s = await getSettings();
  if (!h) return s;
  const list = s.verifiedXHandles.includes(h) ? s.verifiedXHandles : [...s.verifiedXHandles, h];
  const nextActive = forceActive || !s.xHandle || s.autoSwitchXHandle ? h : s.xHandle;
  if (list.length !== s.verifiedXHandles.length || nextActive !== s.xHandle) {
    return saveSettings({ verifiedXHandles: list, xHandle: nextActive });
  }
  return s;
}

chrome.runtime.onMessage.addListener((msg: Msg, sender, sendResponse) => {
  const handle = async (): Promise<unknown> => {
    switch (msg.type) {
      case "playerUpdate": {
        const tabId = sender.tab?.id;
        if (tabId === undefined) return null;
        const before = (await loadState()).tabTracks[String(tabId)];
        await withState((st) => {
          if (msg.track) st.tabTracks[String(tabId)] = { ...msg.track, observedAt: Date.now() };
          else delete st.tabTracks[String(tabId)];
        });
        const changed = trackKey(before) !== trackKey(msg.track) || before?.isPlaying !== msg.track?.isPlaying;
        // Same track, but the position jumped (seek): viewers' progress bars need the new position.
        const seeked =
          !changed &&
          !!before &&
          !!msg.track &&
          publishReason(
            { handle: "", key: publishKey(msg.track, trackKey(msg.track)), isPlaying: before.isPlaying, ...(before.progressMs !== undefined ? { progressMs: before.progressMs } : {}), publishedAt: before.observedAt ?? Date.now(), leaseUntil: Infinity },
            "",
            msg.track,
            publishKey(msg.track, trackKey(msg.track)),
            Date.now(),
          ) === "seek";
        if (changed || seeked) await recompute();
        return { ok: true };
      }
      case "getPresenceBatch":
        return presenceBatch(msg.handles);
      case "getProfile":
        return profile(msg.handle);
      case "getStatus":
        return status();
      case "spotifyConnect": {
        const s = await getSettings();
        await connectSpotify(s.spotifyClientId);
        await recompute({ poll: true });
        return { ok: true };
      }
      case "spotifyDisconnect":
        await disconnectSpotify();
        return { ok: true };
      case "testBackend": {
        const s = await getSettings();
        return api(s, "/health");
      }
      case "bioRestoreNow": {
        const s = await getSettings();
        await syncBio({ ...s, bioSync: { ...s.bioSync, enabled: false } }, null);
        return loadBio();
      }
      case "xAccountDetected": {
        await registerDetectedHandle(msg.handle, false);
        return { ok: true };
      }
      case "detectXAccount": {
        const r = await toXTab({ type: "x:readHandle" });
        if (!r.ok || !("handle" in r)) return { ok: false, error: r.ok ? "Could not read X handle." : r.error };
        const updated = await registerDetectedHandle(r.handle, true);
        return { ok: true, handle: updated.xHandle, settings: updated };
      }
      case "switchXAccount": {
        const h = normalizeHandle(msg.handle);
        const s = await getSettings();
        if (!h || !s.verifiedXHandles.includes(h)) return { ok: false, error: "Account not detected from x.com yet." };
        const updated = await saveSettings({ xHandle: h });
        return { ok: true, settings: updated };
      }
      case "removeXAccount": {
        const h = normalizeHandle(msg.handle);
        const s = await getSettings();
        const nextList = s.verifiedXHandles.filter((x) => x !== h);
        const nextActive = s.xHandle === h ? (nextList[0] ?? "") : s.xHandle;
        const updated = await saveSettings({ verifiedXHandles: nextList, xHandle: nextActive });
        return { ok: true, settings: updated };
      }
    }
  };
  handle().then(
    (r) => sendResponse(r),
    (e) => sendResponse({ error: String((e as Error)?.message ?? e) }),
  );
  return true;
});

import { ALL_SOURCES, type MusicSource } from "./types.js";
import { normalizeHandle } from "./handles.js";

export type LocalMediaAppKey =
  | "spotify"
  | "appleMusic"
  | "tidal"
  | "vlc"
  | "youtubeMusic"
  | "soundcloud"
  | "browsers"
  | "other";

export type LocalMediaAppToggles = Record<LocalMediaAppKey, boolean>;

export const DEFAULT_LOCAL_MEDIA_APPS: LocalMediaAppToggles = {
  spotify: true,
  appleMusic: true,
  tidal: true,
  vlc: true,
  youtubeMusic: true,
  soundcloud: true,
  browsers: true,
  other: true,
};

export interface IntegrationToggles {
  localMedia: boolean;
  localMediaApps: LocalMediaAppToggles;
  spotify: boolean;
  spotifyApi: boolean;
  appleMusic: boolean;
  soundcloud: boolean;
  youtubeMusic: boolean;
}

export interface Settings {
  xHandle: string;
  verifiedXHandles: string[];
  autoSwitchXHandle: boolean;
  lastfmUsername: string;
  backendUrl: string;
  integrations: IntegrationToggles;
  /** Highest priority first. */
  sourcePriority: MusicSource[];
  demoMode: boolean;
  /** Pause / incognito: stop detecting and publishing. */
  paused: boolean;
  showProfileCards: boolean;
  showTimelineBadges: boolean;
  spotifyClientId: string;
  appleMusicDeveloperToken: string;
  appleMusicStorefront: string;
  bioSync: {
    enabled: boolean;
    template: string;
    includeLastfmLink: boolean;
    cooldownMinutes: number;
  };
}

export const DEFAULT_BIO_TEMPLATE = "🎵 {track} — {artist}";

/** Hosted sync backend (Cloudflare Workers + KV). */
export const DEFAULT_BACKEND_URL = "https://x-music-activity.johnremover.workers.dev";
/** Default used before v0.1.0 (a local dev server). Saved settings still pointing here are moved to DEFAULT_BACKEND_URL once on update. */
export const LEGACY_BACKEND_URLS: readonly string[] = ["http://localhost:8787", "http://127.0.0.1:8787"];

/** If the saved backend is still the old localhost default, return a copy pointing at the hosted backend. Otherwise return it unchanged. */
export function migrateLegacyBackend(stored: unknown): unknown {
  if (!stored || typeof stored !== "object") return stored;
  const url = String((stored as { backendUrl?: unknown }).backendUrl ?? "").replace(/\/+$/, "");
  return LEGACY_BACKEND_URLS.includes(url) ? { ...stored, backendUrl: DEFAULT_BACKEND_URL } : stored;
}

/** No built-in Spotify Client ID: each user enters their own from the Spotify Developer Dashboard. */
export const DEFAULT_SPOTIFY_CLIENT_ID = "";

export const DEFAULT_SETTINGS: Settings = {
  xHandle: "",
  verifiedXHandles: [],
  autoSwitchXHandle: true,
  lastfmUsername: "",
  backendUrl: DEFAULT_BACKEND_URL,
  integrations: {
    localMedia: true,
    localMediaApps: { ...DEFAULT_LOCAL_MEDIA_APPS },
    spotify: true,
    spotifyApi: false,
    appleMusic: true,
    soundcloud: true,
    youtubeMusic: true,
  },
  sourcePriority: ["spotify", "appleMusic", "youtubeMusic", "soundcloud", "local"],
  demoMode: false,
  paused: false,
  showProfileCards: true,
  showTimelineBadges: true,
  spotifyClientId: DEFAULT_SPOTIFY_CLIENT_ID,
  appleMusicDeveloperToken: "",
  appleMusicStorefront: "us",
  bioSync: {
    enabled: false,
    template: DEFAULT_BIO_TEMPLATE,
    includeLastfmLink: false,
    cooldownMinutes: 5,
  },
};

/** Merge stored (possibly partial/old) settings over defaults, repairing invalid values. */
export function mergeSettings(stored: unknown): Settings {
  const s = (stored && typeof stored === "object" ? stored : {}) as Partial<Settings>;
  const priority = Array.isArray(s.sourcePriority)
    ? s.sourcePriority.filter((x): x is MusicSource => ALL_SOURCES.includes(x as MusicSource))
    : [];
  for (const src of DEFAULT_SETTINGS.sourcePriority) if (!priority.includes(src)) priority.push(src);
  const bio = { ...DEFAULT_SETTINGS.bioSync, ...(s.bioSync ?? {}) };
  bio.cooldownMinutes = Math.max(1, Math.min(1440, Number(bio.cooldownMinutes) || DEFAULT_SETTINGS.bioSync.cooldownMinutes));
  const verifiedXHandles = [
    ...new Set(
      (Array.isArray(s.verifiedXHandles) ? s.verifiedXHandles : [])
        .map((x) => normalizeHandle(String(x)))
        .filter(Boolean),
    ),
  ];
  const rawHandle = normalizeHandle(typeof s.xHandle === "string" ? s.xHandle : "");
  const xHandle = rawHandle || verifiedXHandles[0] || "";
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    xHandle,
    verifiedXHandles,
    autoSwitchXHandle: s.autoSwitchXHandle !== false,
    integrations: {
      ...DEFAULT_SETTINGS.integrations,
      ...(s.integrations ?? {}),
      localMediaApps: {
        ...DEFAULT_LOCAL_MEDIA_APPS,
        ...(s.integrations?.localMediaApps ?? {}),
      },
    },
    sourcePriority: [...new Set(priority)],
    bioSync: bio,
    backendUrl: (s.backendUrl || DEFAULT_SETTINGS.backendUrl).replace(/\/+$/, ""),
    // Trim whitespace; blank stays empty until the user enters their own Client ID.
    spotifyClientId: typeof s.spotifyClientId === "string" ? s.spotifyClientId.trim() : "",
  };
}

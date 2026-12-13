import { ALL_SOURCES, type MusicSource } from "./types.js";

export interface IntegrationToggles {
  spotify: boolean;
  spotifyApi: boolean;
  appleMusic: boolean;
  soundcloud: boolean;
  youtubeMusic: boolean;
}

export interface Settings {
  xHandle: string;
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

/** Public Spotify Client ID (PKCE, no client secret). Prefilled on every install; users can override it with their own app's Client ID. */
export const DEFAULT_SPOTIFY_CLIENT_ID = "a20cebc5a8154bf194664a72b7ef9536";

export const DEFAULT_SETTINGS: Settings = {
  xHandle: "",
  lastfmUsername: "",
  backendUrl: DEFAULT_BACKEND_URL,
  integrations: {
    spotify: true,
    spotifyApi: false,
    appleMusic: true,
    soundcloud: true,
    youtubeMusic: true,
  },
  sourcePriority: ["spotify", "appleMusic", "youtubeMusic", "soundcloud"],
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
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    integrations: { ...DEFAULT_SETTINGS.integrations, ...(s.integrations ?? {}) },
    sourcePriority: [...new Set(priority)],
    bioSync: bio,
    backendUrl: (s.backendUrl || DEFAULT_SETTINGS.backendUrl).replace(/\/+$/, ""),
    // Missing or blank (e.g. saved empty before v0.1.2) falls back to the built-in Client ID; a custom one is kept.
    spotifyClientId: (typeof s.spotifyClientId === "string" && s.spotifyClientId.trim()) || DEFAULT_SPOTIFY_CLIENT_ID,
  };
}

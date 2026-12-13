import { ALL_SOURCES, type MusicSource } from "./types.js";

export interface IntegrationToggles {
  spotify: boolean;
  spotifyApi: boolean;
  appleMusic: boolean;
  soundcloud: boolean;
  youtubeMusic: boolean;
  lastfm: boolean;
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

export const DEFAULT_SETTINGS: Settings = {
  xHandle: "",
  lastfmUsername: "",
  backendUrl: "http://localhost:8787",
  integrations: {
    spotify: true,
    spotifyApi: false,
    appleMusic: true,
    soundcloud: true,
    youtubeMusic: true,
    lastfm: true,
  },
  sourcePriority: ["spotify", "appleMusic", "youtubeMusic", "soundcloud", "lastfm"],
  demoMode: false,
  paused: false,
  showProfileCards: true,
  showTimelineBadges: true,
  spotifyClientId: "",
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
  };
}

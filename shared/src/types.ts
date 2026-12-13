export type MusicSource = "spotify" | "appleMusic" | "soundcloud" | "youtubeMusic" | "local";

export const ALL_SOURCES: MusicSource[] = ["spotify", "appleMusic", "soundcloud", "youtubeMusic", "local"];

export const SOURCE_LABELS: Record<MusicSource, string> = {
  spotify: "Spotify",
  appleMusic: "Apple Music",
  soundcloud: "SoundCloud",
  youtubeMusic: "YouTube Music",
  local: "Windows",
};

export const SOURCE_COLORS: Record<MusicSource, string> = {
  spotify: "#1DB954",
  appleMusic: "#FA243C",
  soundcloud: "#FF5500",
  youtubeMusic: "#FF0000",
  local: "#1D9BF0",
};

/** How a track was detected. */
export type DetectionMethod = "tab" | "api" | "local" | "demo";

export interface Track {
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  /** Cover art fetched by the extension's background worker as a data: URL (x.com's CSP blocks remote images). Never sent to the server. */
  artworkDataUrl?: string;
  /** Link to the track on its service. */
  url?: string;
  source: MusicSource;
  isPlaying: boolean;
  progressMs?: number;
  durationMs?: number;
  detectedVia?: DetectionMethod;
  /** Epoch ms when this snapshot was taken. */
  observedAt?: number;
}

export interface Presence {
  handle: string;
  track: Track;
  lastfmUsername?: string;
  updatedAt: number;
  expiresAt: number;
}

export interface PublicUserProfile {
  handle: string;
  lastfmUsername?: string;
}

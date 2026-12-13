export type MusicSource = "spotify" | "appleMusic" | "soundcloud" | "youtubeMusic" | "lastfm";

export const ALL_SOURCES: MusicSource[] = ["spotify", "appleMusic", "soundcloud", "youtubeMusic", "lastfm"];

export const SOURCE_LABELS: Record<MusicSource, string> = {
  spotify: "Spotify",
  appleMusic: "Apple Music",
  soundcloud: "SoundCloud",
  youtubeMusic: "YouTube Music",
  lastfm: "Last.fm",
};

export const SOURCE_COLORS: Record<MusicSource, string> = {
  spotify: "#1DB954",
  appleMusic: "#FA243C",
  soundcloud: "#FF5500",
  youtubeMusic: "#FF0000",
  lastfm: "#D51007",
};

/** How a track was detected. */
export type DetectionMethod = "tab" | "api" | "scrobble" | "demo";

export interface Track {
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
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

export interface RecentTrack {
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  url?: string;
  /** Epoch ms when it was scrobbled; undefined for a now-playing entry. */
  playedAt?: number;
  nowPlaying: boolean;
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

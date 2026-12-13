import type { Presence, RecentTrack, Settings, Track } from "@xma/shared";

export type Msg =
  | { type: "playerUpdate"; track: Track | null }
  | { type: "getPresenceBatch"; handles: string[] }
  | { type: "getProfile"; handle: string }
  | { type: "getStatus" }
  | { type: "spotifyConnect" }
  | { type: "spotifyDisconnect" }
  | { type: "testBackend" }
  | { type: "bioRestoreNow" };

export interface BatchResponse {
  presence: Record<string, Presence | null>;
  profiles: Record<string, { lastfmUsername?: string }>;
}

export interface ProfileResponse {
  handle: string;
  presence: Presence | null;
  lastfmUsername?: string;
  recent: RecentTrack[] | null;
  lastfmError?: string;
  isSelf: boolean;
}

export interface StatusResponse {
  settings: Settings;
  active: Track | null;
  candidates: Track[];
  spotifyConnected: boolean;
  backendOk: boolean | null;
  lastError: string | null;
  bio: { applied: boolean; lastWriteAt: number | null; message: string | null };
}

/** Messages the background sends to an x.com tab (bio sync runs with the user's X session there). */
export type XTabMsg = { type: "bio:read" } | { type: "bio:write"; text: string };
export type XTabResponse = { ok: true; bio: string } | { ok: false; error: string };

export function send<T>(msg: Msg): Promise<T> {
  return chrome.runtime.sendMessage(msg) as Promise<T>;
}

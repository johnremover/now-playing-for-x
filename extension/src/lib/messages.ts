import type { Presence, Settings, Track } from "@xma/shared";

export type Msg =
  | { type: "playerUpdate"; track: Track | null }
  | { type: "getPresenceBatch"; handles: string[] }
  | { type: "getProfile"; handle: string }
  | { type: "getStatus" }
  | { type: "spotifyConnect" }
  | { type: "spotifyDisconnect" }
  | { type: "testBackend" }
  | { type: "bioRestoreNow" }
  | { type: "xAccountDetected"; handle: string }
  | { type: "detectXAccount" }
  | { type: "switchXAccount"; handle: string }
  | { type: "removeXAccount"; handle: string };

export interface BatchResponse {
  presence: Record<string, Presence | null>;
  profiles: Record<string, { lastfmUsername?: string }>;
}

export interface ProfileResponse {
  handle: string;
  presence: Presence | null;
  lastfmUsername?: string;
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

/** Messages the background sends to an x.com tab (bio sync & handle detection run with the user's X session there). */
export type XTabMsg = { type: "bio:read" } | { type: "bio:write"; text: string } | { type: "x:readHandle" };
export type XTabResponse = { ok: true; bio: string } | { ok: true; handle: string } | { ok: false; error: string };

export function send<T>(msg: Msg): Promise<T> {
  return chrome.runtime.sendMessage(msg) as Promise<T>;
}

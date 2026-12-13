import { base64UrlEncode, buildSpotifyAuthorizeUrl, parseSpotifyCurrentlyPlaying, type Track } from "@xma/shared";

interface SpotifyTokens { accessToken: string; refreshToken: string; expiresAt: number; clientId: string }

async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}

function randomString(bytes = 48): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function spotifyRedirectUri(): string {
  return chrome.identity.getRedirectURL("spotify");
}

async function tokenRequest(body: Record<string, string>): Promise<SpotifyTokens> {
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
  const j = await res.json();
  if (!res.ok) throw new Error("Spotify token error: " + (j.error_description || j.error || res.status));
  return {
    accessToken: j.access_token,
    refreshToken: j.refresh_token || body.refresh_token || "",
    expiresAt: Date.now() + (j.expires_in - 60) * 1000,
    clientId: body.client_id!,
  };
}

/** OAuth 2.0 Authorization Code + PKCE via chrome.identity (no client secret needed). */
export async function connectSpotify(clientId: string): Promise<void> {
  if (!clientId) throw new Error("Enter your Spotify Client ID first.");
  const verifier = randomString(64);
  const challenge = base64UrlEncode(await sha256(verifier));
  const state = randomString(16);
  const redirectUri = spotifyRedirectUri();
  const url = buildSpotifyAuthorizeUrl({ clientId, redirectUri, codeChallenge: challenge, state });
  const redirect = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
  if (!redirect) throw new Error("Spotify login was cancelled.");
  const params = new URL(redirect).searchParams;
  if (params.get("error")) throw new Error("Spotify: " + params.get("error"));
  if (params.get("state") !== state) throw new Error("Spotify login failed (state mismatch).");
  const tokens = await tokenRequest({ grant_type: "authorization_code", code: params.get("code") ?? "", redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier });
  await chrome.storage.local.set({ spotifyTokens: tokens });
}

export async function disconnectSpotify(): Promise<void> {
  await chrome.storage.local.remove("spotifyTokens");
}

export async function isSpotifyConnected(): Promise<boolean> {
  const { spotifyTokens } = (await chrome.storage.local.get("spotifyTokens")) as { spotifyTokens?: SpotifyTokens };
  return Boolean(spotifyTokens?.refreshToken);
}

async function accessToken(): Promise<string | null> {
  const { spotifyTokens } = (await chrome.storage.local.get("spotifyTokens")) as { spotifyTokens?: SpotifyTokens };
  if (!spotifyTokens) return null;
  if (Date.now() < spotifyTokens.expiresAt) return spotifyTokens.accessToken;
  const fresh = await tokenRequest({ grant_type: "refresh_token", refresh_token: spotifyTokens.refreshToken, client_id: spotifyTokens.clientId });
  await chrome.storage.local.set({ spotifyTokens: fresh });
  return fresh.accessToken;
}

/** Currently playing on any Spotify device (desktop, mobile, web, consoles...). */
export async function fetchSpotifyNowPlaying(): Promise<Track | null> {
  const token = await accessToken();
  if (!token) return null;
  const res = await fetch("https://api.spotify.com/v1/me/player/currently-playing?additional_types=episode", {
    headers: { authorization: "Bearer " + token },
  });
  if (res.status === 204) return null;
  if (res.status === 401) {
    await chrome.storage.local.remove("spotifyTokens");
    throw new Error("Spotify session expired – reconnect in settings.");
  }
  if (!res.ok) throw new Error("Spotify API HTTP " + res.status);
  return parseSpotifyCurrentlyPlaying(await res.json());
}

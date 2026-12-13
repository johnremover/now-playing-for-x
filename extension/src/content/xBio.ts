import { normalizeHandle } from "@xma/shared";

// Bio sync runs inside an x.com tab so it uses the user's own logged-in X web session.
// It calls the same endpoints X's web app uses to show/edit "Edit profile". Opt-in and off by default.

// Public bearer token that X's web client ships to every browser (identifies the web app, not the user).
const WEB_BEARER = "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

function csrf(): string {
  return /(?:^|;\s*)ct0=([^;]+)/.exec(document.cookie)?.[1] ?? "";
}

function headers(): Record<string, string> {
  return {
    authorization: "Bearer " + WEB_BEARER,
    "x-csrf-token": csrf(),
    "x-twitter-auth-type": "OAuth2Session",
    "x-twitter-active-user": "yes",
  };
}

interface VerifyCreds { screen_name?: string; description?: string; entities?: { description?: { urls?: { url: string; expanded_url?: string }[] } } }

/** Logged-in X handle from the user's active x.com session. */
export async function readLoggedInHandle(): Promise<string> {
  const res = await fetch("/i/api/1.1/account/verify_credentials.json?include_entities=true&skip_status=true", { credentials: "include", headers: headers() });
  if (!res.ok) throw new Error("Not signed into x.com (HTTP " + res.status + ").");
  const j = (await res.json()) as VerifyCreds;
  const h = normalizeHandle(j.screen_name ?? "");
  if (!h) throw new Error("Could not read your X handle from x.com.");
  return h;
}

/** Current bio with t.co links expanded back to what the user typed. */
export async function readBio(): Promise<string> {
  const res = await fetch("/i/api/1.1/account/verify_credentials.json?include_entities=true&skip_status=true", { credentials: "include", headers: headers() });
  if (!res.ok) throw new Error("Could not read X bio (HTTP " + res.status + "). Are you logged in?");
  const j = (await res.json()) as VerifyCreds;
  let bio = j.description ?? "";
  for (const u of j.entities?.description?.urls ?? []) if (u.expanded_url) bio = bio.split(u.url).join(u.expanded_url);
  return bio;
}

export async function writeBio(text: string): Promise<string> {
  const res = await fetch("/i/api/1.1/account/update_profile.json", {
    method: "POST",
    credentials: "include",
    headers: { ...headers(), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ description: text }),
  });
  if (res.status === 429) throw new Error("X rate limit hit – increase the bio sync cooldown.");
  if (!res.ok) throw new Error("Could not update X bio (HTTP " + res.status + ").");
  return text;
}

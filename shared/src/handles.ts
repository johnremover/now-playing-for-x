const RESERVED = new Set([
  "home", "explore", "notifications", "messages", "i", "settings", "search", "compose", "login", "logout",
  "signup", "tos", "privacy", "about", "jobs", "lists", "bookmarks", "communities", "premium", "verified",
  "hashtag", "intent", "share", "account", "following", "followers", "grok", "jobs", "topics", "moments",
]);

/** Normalise "@Handle" / "Handle" to lowercase "handle"; returns "" if invalid. */
export function normalizeHandle(raw: string | null | undefined): string {
  const h = String(raw ?? "").trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(h) ? h : "";
}

/** Extract the profile handle from an X URL path, or "" if the path is not a profile page. */
export function profileHandleFromPath(pathname: string): string {
  const m = /^\/([A-Za-z0-9_]{1,15})(?:\/(?:with_replies|media|likes|highlights|articles|superfollows|affiliates|verified_followers|followers|following))?\/?$/.exec(pathname);
  if (!m || !m[1]) return "";
  const h = m[1].toLowerCase();
  return RESERVED.has(h) ? "" : h;
}

/** Extract a handle from an avatar/profile link href like "/elonmusk" or "https://x.com/elonmusk". */
export function handleFromHref(href: string | null | undefined): string {
  if (!href) return "";
  try {
    const u = new URL(href, "https://x.com");
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length !== 1) return "";
    const h = normalizeHandle(parts[0]);
    return RESERVED.has(h) ? "" : h;
  } catch {
    return "";
  }
}

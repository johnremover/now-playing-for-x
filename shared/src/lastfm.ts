/**
 * Last.fm is profile-link only: users can attach a username so others can open their Last.fm profile.
 * We never call the Last.fm API (its terms restrict listening data to paid accounts).
 */
export function lastfmProfileUrl(username: string): string {
  return "https://www.last.fm/user/" + encodeURIComponent(username.trim());
}

export function isValidLastfmUsername(u: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_-]{1,14}$/.test(u.trim());
}

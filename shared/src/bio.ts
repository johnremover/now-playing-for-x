import { SOURCE_LABELS, type Track } from "./types.js";
import { lastfmProfileUrl } from "./lastfm.js";

export const X_BIO_MAX_LENGTH = 160;

export interface BioFormatOptions {
  lastfmUsername?: string;
  includeLastfmLink?: boolean;
  maxLength?: number;
}

/** Count length the way X roughly does (code points, not UTF-16 units). */
export function bioLength(s: string): number {
  return [...s].length;
}

function truncate(s: string, max: number): string {
  const cps = [...s];
  if (cps.length <= max) return s;
  return cps.slice(0, Math.max(0, max - 1)).join("").trimEnd() + "…";
}

/**
 * Render a bio template. Placeholders: {track} {title} {artist} {album} {source} {lastfm} {lastfmUser}.
 * If the result is too long, the track title then artist are shortened before anything else.
 */
export function formatBio(template: string, track: Track, opts: BioFormatOptions = {}): string {
  const max = opts.maxLength ?? X_BIO_MAX_LENGTH;
  const lfmUser = (opts.lastfmUsername ?? "").trim();
  const lfmUrl = lfmUser ? lastfmProfileUrl(lfmUser) : "";
  let tpl = template || "🎵 {track} — {artist}";
  if (opts.includeLastfmLink && lfmUrl && !tpl.includes("{lastfm}")) tpl += " · {lastfm}";

  const render = (title: string, artist: string) =>
    tpl
      .replace(/\{(track|title)\}/g, title)
      .replace(/\{artist\}/g, artist)
      .replace(/\{album\}/g, track.album ?? "")
      .replace(/\{source\}/g, SOURCE_LABELS[track.source])
      .replace(/\{lastfmUser\}/g, lfmUser)
      .replace(/\{lastfm\}/g, lfmUrl)
      .replace(/[ \t]{2,}/g, " ")
      .trim();

  let title = track.title;
  let artist = track.artist;
  let out = render(title, artist);
  // Shrink title, then artist, until it fits.
  while (bioLength(out) > max && bioLength(title) > 12) {
    title = truncate(title, bioLength(title) - Math.min(bioLength(out) - max, bioLength(title) - 12));
    out = render(title, artist);
  }
  while (bioLength(out) > max && bioLength(artist) > 10) {
    artist = truncate(artist, bioLength(artist) - Math.min(bioLength(out) - max, bioLength(artist) - 10));
    out = render(title, artist);
  }
  return truncate(out, max);
}

/** Throttle for bio writes: at most one write per cooldown, never write identical text twice. */
export class BioSyncThrottle {
  private lastWriteAt = -Infinity;
  private lastText: string | null = null;

  constructor(private cooldownMs: number) {}

  setCooldown(ms: number): void {
    this.cooldownMs = ms;
  }

  /** Returns 0 if a write of "text" may happen now, otherwise ms to wait (Infinity if text unchanged). */
  waitMs(text: string, now = Date.now()): number {
    if (text === this.lastText) return Infinity;
    const wait = this.lastWriteAt + this.cooldownMs - now;
    return wait > 0 ? wait : 0;
  }

  canWrite(text: string, now = Date.now()): boolean {
    return this.waitMs(text, now) === 0;
  }

  /** Restores bypass the cooldown so a user's real bio always comes back promptly. */
  record(text: string, now = Date.now()): void {
    this.lastWriteAt = now;
    this.lastText = text;
  }

  snapshot(): { lastWriteAt: number; lastText: string | null } {
    return { lastWriteAt: this.lastWriteAt, lastText: this.lastText };
  }

  restore(s: { lastWriteAt: number; lastText: string | null } | undefined): void {
    if (!s) return;
    this.lastWriteAt = s.lastWriteAt;
    this.lastText = s.lastText;
  }
}

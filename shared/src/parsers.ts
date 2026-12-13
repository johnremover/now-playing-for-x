import type { MusicSource, Track } from "./types.js";

/** Raw fields scraped from a player page (DOM and/or navigator.mediaSession). */
export interface RawPlayerSnapshot {
  source: MusicSource;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  /** YouTube Music style byline: "Artist • Album • 2021" or "Artist • 1.2M views • 3K likes". */
  byline?: string | null;
  artworkUrl?: string | null;
  url?: string | null;
  /** "1:23" style strings or ms numbers. */
  position?: string | number | null;
  duration?: string | number | null;
  /** Combined "1:23 / 4:56". */
  timeInfo?: string | null;
  isPlaying?: boolean | null;
  documentTitle?: string | null;
}

const WS = /\s+/g;
export function clean(s: string | null | undefined): string {
  return String(s ?? "").replace(WS, " ").trim();
}

/** "1:23" / "01:02:03" / "-0:15" -> ms. Returns undefined when unparseable. */
export function parseTimeToMs(v: string | number | null | undefined): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;
  const s = clean(v).replace(/^-/, "");
  if (!/^\d{1,3}(:\d{1,2}){1,2}$/.test(s)) return undefined;
  const parts = s.split(":").map(Number);
  let secs = 0;
  for (const p of parts) secs = secs * 60 + p;
  return secs * 1000;
}

/** Remove "(Official Video)"-style noise from YouTube-ish titles. */
export function cleanTrackTitle(title: string): string {
  return clean(
    title
      .replace(/\s*[\(\[](official\s+)?(music\s+)?(video|audio|lyric(s)?(\s+video)?|visuali[sz]er|hd|hq|4k|mv)[\)\]]/gi, "")
      .replace(/\s*[\(\[]official[^\)\]]*[\)\]]/gi, ""),
  );
}

/** Parse YouTube Music byline "Artist • Album • 2021". Views/likes segments are ignored. */
export function parseYouTubeMusicByline(byline: string): { artist: string; album?: string } {
  const parts = byline.split(/\s*[•·]\s*/).map(clean).filter(Boolean);
  const artist = parts[0] ?? "";
  const rest = parts.slice(1).filter((p) => !/^\d{4}$/.test(p) && !/\b(views?|likes?|plays?|subscribers?)\b/i.test(p));
  return rest[0] ? { artist, album: rest[0] } : { artist };
}

/** Spotify web document title: "Song • Artist" (sometimes "Song · Artist"). */
export function parseSpotifyDocumentTitle(t: string): { title: string; artist: string } | null {
  const s = clean(t);
  if (!s || /^spotify\b/i.test(s)) return null;
  const m = /^(.+?)\s+[•·]\s+(.+)$/.exec(s);
  if (!m || !m[1] || !m[2]) return null;
  return { title: clean(m[1]), artist: clean(m[2]) };
}

/** SoundCloud tracks without a clear artist field often use "Artist - Title". */
export function splitArtistTitle(title: string, fallbackArtist: string): { title: string; artist: string } {
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(clean(title));
  if (m && m[1] && m[2]) return { artist: clean(m[1]), title: clean(m[2]) };
  return { title: clean(title), artist: clean(fallbackArtist) };
}

/** Upscale known CDN artwork URLs to a larger size. */
export function upscaleArtwork(url: string | null | undefined, source: MusicSource): string | undefined {
  let u = clean(url);
  const bg = /url\(["']?(.*?)["']?\)/.exec(u);
  if (bg && bg[1]) u = bg[1];
  if (!u || u.startsWith("data:")) return undefined;
  switch (source) {
    case "youtubeMusic":
      return u.replace(/=w\d+-h\d+/, "=w544-h544").replace(/\/(default|mqdefault|hqdefault)\.jpg/, "/maxresdefault.jpg");
    case "soundcloud":
      return u.replace(/-(t\d+x\d+|large|small|tiny|badge|crop)\./, "-t500x500.");
    case "appleMusic":
      return u.replace(/\{w\}x\{h\}/, "600x600").replace(/\/\d+x\d+(bb|cc|sr)?(-\d+)?\.(jpg|webp|png)$/, "/600x600bb.$3");
    case "spotify":
    case "lastfm":
    default:
      return u;
  }
}

/** Turn a raw scraped snapshot into a normalised Track, or null if there is no usable metadata. */
export function normalizeSnapshot(raw: RawPlayerSnapshot, now = Date.now()): Track | null {
  let title = clean(raw.title);
  let artist = clean(raw.artist);
  let album = clean(raw.album) || undefined;

  if (raw.byline && (!artist || !album)) {
    const b = parseYouTubeMusicByline(raw.byline);
    artist = artist || b.artist;
    album = album || b.album;
  }
  if ((!title || !artist) && raw.source === "spotify" && raw.documentTitle) {
    const d = parseSpotifyDocumentTitle(raw.documentTitle);
    if (d) {
      title = title || d.title;
      artist = artist || d.artist;
    }
  }
  if (raw.source === "youtubeMusic") title = cleanTrackTitle(title);
  if (raw.source === "soundcloud" && title && (!artist || title.includes(" - "))) {
    const s = splitArtistTitle(title, artist);
    title = s.title;
    artist = s.artist;
  }
  if (raw.source === "youtubeMusic" || raw.source === "soundcloud") artist = artist.replace(/\s*-\s*Topic$/i, "");
  if (!title) return null;

  let position = parseTimeToMs(raw.position ?? undefined);
  let duration = parseTimeToMs(raw.duration ?? undefined);
  if (raw.timeInfo && (position === undefined || duration === undefined)) {
    const [a, b] = raw.timeInfo.split("/").map((x) => parseTimeToMs(x));
    position = position ?? a;
    duration = duration ?? b;
  }

  const track: Track = {
    title,
    artist: artist || "Unknown artist",
    source: raw.source,
    isPlaying: raw.isPlaying !== false,
    detectedVia: "tab",
    observedAt: now,
  };
  if (album) track.album = album;
  const art = upscaleArtwork(raw.artworkUrl, raw.source);
  if (art) track.artworkUrl = art;
  const url = clean(raw.url);
  if (url) track.url = url;
  if (position !== undefined) track.progressMs = position;
  if (duration !== undefined && duration > 0) track.durationMs = duration;
  return track;
}

/** Stable identity for "is this the same song?" comparisons. */
export function trackKey(t: Pick<Track, "title" | "artist"> | null | undefined): string {
  if (!t) return "";
  return (clean(t.title) + "\u0000" + clean(t.artist)).toLowerCase();
}

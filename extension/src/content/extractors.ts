import type { MusicSource, RawPlayerSnapshot } from "@xma/shared";

const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const txt = (sel: string, root: ParentNode = document) => q(sel, root)?.textContent?.trim() || undefined;
const abs = (href: string | null | undefined) => (href ? new URL(href, location.href).href : undefined);

export function sourceForHost(host: string): MusicSource | null {
  if (host === "open.spotify.com") return "spotify";
  if (host === "music.apple.com") return "appleMusic";
  if (host === "soundcloud.com" || host.endsWith(".soundcloud.com")) return "soundcloud";
  if (host === "music.youtube.com") return "youtubeMusic";
  return null;
}

/** Site-specific DOM scraping. Best-effort: mediaSession data from the MAIN world fills any gaps. */
export function extractFromDom(source: MusicSource): Partial<RawPlayerSnapshot> {
  switch (source) {
    case "spotify": {
      const w = q('[data-testid="now-playing-widget"]') ?? document;
      const titleLink = q<HTMLAnchorElement>('[data-testid="context-item-info-title"] a, a[data-testid="context-item-link"]', w);
      const btn = q('[data-testid="control-button-playpause"]');
      const label = btn?.getAttribute("aria-label")?.toLowerCase() ?? "";
      return {
        title: txt('[data-testid="context-item-info-title"]', w) ?? titleLink?.textContent,
        artist: txt('[data-testid="context-item-info-subtitles"]', w) ?? txt('[data-testid="context-item-info-artist"]', w),
        artworkUrl: q<HTMLImageElement>('[data-testid="cover-art-image"], img', w)?.src,
        url: abs(titleLink?.getAttribute("href")),
        position: txt('[data-testid="playback-position"]'),
        duration: txt('[data-testid="playback-duration"]'),
        isPlaying: label ? label.includes("pause") : undefined,
        documentTitle: document.title,
      };
    }
    case "youtubeMusic": {
      const bar = q("ytmusic-player-bar") ?? document;
      const playBtn = q("#play-pause-button", bar);
      const label = (playBtn?.getAttribute("title") ?? playBtn?.getAttribute("aria-label") ?? "").toLowerCase();
      const vid = new URLSearchParams(location.search).get("v");
      return {
        title: txt(".title", bar),
        byline: q(".byline", bar)?.textContent,
        artworkUrl: q<HTMLImageElement>("img.image, .thumbnail img", bar)?.src,
        url: vid ? "https://music.youtube.com/watch?v=" + vid : undefined,
        timeInfo: txt(".time-info", bar),
        isPlaying: label ? label.includes("pause") : undefined,
      };
    }
    case "soundcloud": {
      const badge = q(".playbackSoundBadge") ?? document;
      const link = q<HTMLAnchorElement>(".playbackSoundBadge__titleLink", badge);
      const art = q(".playbackSoundBadge span.sc-artwork, .playbackSoundBadge .image span", badge);
      return {
        title: link?.getAttribute("title") ?? txt(".playbackSoundBadge__titleLink span[aria-hidden]", badge),
        artist: q(".playbackSoundBadge__lightLink", badge)?.getAttribute("title") ?? txt(".playbackSoundBadge__lightLink", badge),
        artworkUrl: art ? getComputedStyle(art).backgroundImage : undefined,
        url: abs(link?.getAttribute("href")),
        position: txt(".playbackTimeline__timePassed span[aria-hidden]"),
        duration: txt(".playbackTimeline__duration span[aria-hidden]"),
        isPlaying: q(".playControl") ? Boolean(q(".playControl.playing")) : undefined,
      };
    }
    case "appleMusic": {
      // Apple Music's player lives in shadow DOM; MusicKit + mediaSession (MAIN world) do the heavy lifting.
      return { url: undefined };
    }
    default:
      return {};
  }
}

import { normalizeSnapshot, trackKey, type RawPlayerSnapshot, type Track } from "@xma/shared";
import { extractFromDom, sourceForHost } from "./extractors.js";
import type { MainWorldData } from "./main-world.js";

const source = sourceForHost(location.hostname);
let main: MainWorldData | null = null;

window.addEventListener("message", (e) => {
  if (e.source === window && e.data && e.data.__xma === true) main = e.data as MainWorldData;
});

function snapshot(): Track | null {
  if (!source) return null;
  const dom = extractFromDom(source);
  const ms = main?.ms;
  const mk = main?.mk;
  const media = main?.media;
  const pick = <T,>(...v: (T | null | undefined | "")[]) => v.find((x) => x !== undefined && x !== null && x !== "") as T | undefined;

  let isPlaying = pick<boolean>(mk?.isPlaying, dom.isPlaying ?? undefined);
  if (isPlaying === undefined && ms?.playbackState && ms.playbackState !== "none") isPlaying = ms.playbackState === "playing";
  if (isPlaying === undefined && media) isPlaying = !media.paused;

  const raw: RawPlayerSnapshot = {
    source,
    title: pick(mk?.title, dom.title, ms?.title),
    artist: pick(mk?.artist, dom.artist, ms?.artist),
    album: pick(mk?.album, dom.album, ms?.album),
    byline: dom.byline ?? null,
    artworkUrl: pick(mk?.artwork, dom.artworkUrl, ms?.artwork),
    url: pick(mk?.url, dom.url),
    position: pick<string | number>(mk?.position, dom.position, media?.position),
    duration: pick<string | number>(mk?.duration || undefined, dom.duration, media?.duration),
    timeInfo: dom.timeInfo ?? null,
    isPlaying: isPlaying ?? false,
    documentTitle: dom.documentTitle ?? null,
  };
  return normalizeSnapshot(raw);
}

let lastKey = "";
let lastSent = 0;
function report(track: Track | null, force = false) {
  const key = track ? trackKey(track) + "|" + track.isPlaying : "";
  const now = Date.now();
  if (!force && key === lastKey && now - lastSent < 20_000) return;
  if (!track && !lastKey && !force) return;
  lastKey = key;
  lastSent = now;
  chrome.runtime.sendMessage({ type: "playerUpdate", track }).catch(() => undefined);
}

if (source) {
  setInterval(() => {
    try {
      report(snapshot());
    } catch {
      /* page mid-render */
    }
  }, 2000);
  window.addEventListener("pagehide", () => report(null, true));
}

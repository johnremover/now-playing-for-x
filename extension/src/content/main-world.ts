// Runs in the page's MAIN world so it can read navigator.mediaSession and Apple's MusicKit instance,
// then hands the data to the isolated content script via window.postMessage.

export interface MainWorldData {
  __xma: true;
  ms: { title?: string; artist?: string; album?: string; artwork?: string; playbackState?: string } | null;
  mk: { title?: string; artist?: string; album?: string; artwork?: string; url?: string; isPlaying?: boolean; position?: number; duration?: number } | null;
  media: { paused: boolean; position: number; duration: number } | null;
}

function biggestArtwork(list: readonly MediaImage[] | undefined): string | undefined {
  if (!list || !list.length) return undefined;
  const size = (i: MediaImage) => Number((i.sizes || "0x0").split("x")[0]) || 0;
  return [...list].sort((a, b) => size(b) - size(a))[0]?.src;
}

function collect(): MainWorldData {
  const md = navigator.mediaSession?.metadata;
  const ms = md
    ? { title: md.title, artist: md.artist, album: md.album, artwork: biggestArtwork(md.artwork), playbackState: navigator.mediaSession.playbackState }
    : null;

  let mk: MainWorldData["mk"] = null;
  try {
    const MK = (window as any).MusicKit;
    const inst = MK?.getInstance?.();
    const item = inst?.nowPlayingItem;
    if (item) {
      const a = item.attributes ?? {};
      mk = {
        title: a.name ?? item.title,
        artist: a.artistName ?? item.artistName,
        album: a.albumName ?? item.albumName,
        artwork: (a.artwork?.url ?? item.artworkURL ?? "").replace("{w}x{h}", "600x600") || undefined,
        url: a.url,
        isPlaying: inst.isPlaying ?? inst.playbackState === 2,
        position: (inst.currentPlaybackTime ?? 0) * 1000,
        duration: (inst.currentPlaybackDuration ?? 0) * 1000,
      };
    }
  } catch {
    /* MusicKit not present */
  }

  const el = [...document.querySelectorAll<HTMLMediaElement>("audio, video")].find((m) => m.currentSrc && m.duration > 0);
  const media = el ? { paused: el.paused, position: el.currentTime * 1000, duration: el.duration * 1000 } : null;
  return { __xma: true, ms, mk, media };
}

let last = "";
const poll = setInterval(() => {
  const data = collect();
  const json = JSON.stringify(data);
  if (json !== last) {
    last = json;
    window.postMessage(data, location.origin);
  }
}, 1000);

// The isolated content script sends this when the extension is reloaded/removed (it can no longer use the data).
window.addEventListener("message", (e) => {
  if (e.source === window && e.data && e.data.__xma_stop === true) clearInterval(poll);
});

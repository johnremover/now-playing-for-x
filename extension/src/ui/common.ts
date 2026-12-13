import { SOURCE_COLORS, SOURCE_LABELS, type Track } from "@xma/shared";

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function nowPlayingHtml(t: Track | null): HTMLElement {
  const box = document.createElement("div");
  if (!t) {
    box.innerHTML = '<div class="sub">Nothing playing right now.</div>';
    return box;
  }
  box.className = "now";
  const img = t.artworkUrl && /^https:/.test(t.artworkUrl) ? Object.assign(document.createElement("img"), { src: t.artworkUrl, alt: "" }) : Object.assign(document.createElement("div"), { className: "art", textContent: "♪" });
  const meta = document.createElement("div");
  meta.style.minWidth = "0";
  const title = Object.assign(document.createElement("div"), { className: "t", textContent: t.title });
  const artist = Object.assign(document.createElement("div"), { className: "sub", textContent: t.artist });
  const pill = Object.assign(document.createElement("span"), { className: "pill", textContent: SOURCE_LABELS[t.source] + (t.isPlaying ? "" : " · paused") });
  pill.style.background = SOURCE_COLORS[t.source];
  meta.append(title, artist, pill);
  box.append(img, meta);
  return box;
}

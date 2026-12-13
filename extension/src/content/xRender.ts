import {
  estimateProgress, formatClock, lastfmProfileUrl, SOURCE_LABELS,
  type MusicSource, type Presence, type Track,
} from "@xma/shared";

/** Double-beamed music note (Font Awesome "music", CC BY 4.0). */
export const NOTE_SVG =
  '<svg viewBox="0 0 512 512" aria-hidden="true"><path d="M499.1 6.3c8.1 6 12.9 15.6 12.9 25.7v72V368c0 44.2-43 80-96 80s-96-35.8-96-80s43-80 96-80c11.2 0 22 1.6 32 4.6V147L192 223.8V432c0 44.2-43 80-96 80s-96-35.8-96-80s43-80 96-80c11.2 0 22 1.6 32 4.6V200 128c0-14.1 9.3-26.6 22.8-30.7l320-96c9.7-2.9 20.2-1.1 28.3 5z"/></svg>';

/** X verified badge blue, used for every music note on x.com. */
export const X_VERIFIED_BLUE = "#1D9BF0";

/** Small single-colour service marks (use currentColor). */
export const SERVICE_ICONS: Record<MusicSource, string> = {
  spotify:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11"/><path d="M5.8 9c4.2-1.2 8.9-.8 12.6 1.3M6.5 12.6c3.5-1 7.2-.6 10.3 1.2M7.2 16c2.8-.7 5.6-.4 8.1 1" fill="none" stroke="var(--xma-pop)" stroke-width="1.7" stroke-linecap="round"/></svg>',
  appleMusic:
    '<svg viewBox="0 0 512 512" aria-hidden="true"><path d="M499.1 6.3c8.1 6 12.9 15.6 12.9 25.7v72V368c0 44.2-43 80-96 80s-96-35.8-96-80s43-80 96-80c11.2 0 22 1.6 32 4.6V147L192 223.8V432c0 44.2-43 80-96 80s-96-35.8-96-80s43-80 96-80c11.2 0 22 1.6 32 4.6V200 128c0-14.1 9.3-26.6 22.8-30.7l320-96c9.7-2.9 20.2-1.1 28.3 5z"/></svg>',
  soundcloud:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 14.5h1v3H2zM4.2 12.5h1v5h-1zM6.4 11.5h1v6h-1zM8.6 9.8h1v7.7h-1zM11 8c1.2-.9 2.7-1.2 4.2-.7 1.6.5 2.8 1.8 3.2 3.4h.4a3.2 3.2 0 0 1 0 6.3H11z"/></svg>',
  youtubeMusic:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9.9 8.3v7.4l6.2-3.7z"/></svg>',
  local:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5.5 10.5 4.4v7.1H3V5.5zm8.5-1.3L21 2.8v8.7h-9.5V4.2zM3 12.5h7.5v7.1L3 18.5v-6zm8.5 0H21v8.7l-9.5-1.4v-7.3z"/></svg>',
};

/** Mark for the profile link (Last.fm is a link only, never a playback source). */
export const LASTFM_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="5" width="22" height="14" rx="4"/><text x="12" y="15.4" text-anchor="middle" font-size="9.5" font-weight="700" font-family="Arial, sans-serif" fill="var(--xma-pop)">fm</text></svg>';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string | null | undefined)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k !== null && k !== undefined) e.append(k);
  return e;
}

/** Wrap one of our own constant SVG strings in an element. */
export function svgEl(html: string, cls = ""): HTMLElement {
  const s = el("span", cls ? { class: cls } : {});
  s.innerHTML = html;
  return s;
}

export function safeUrl(u: string | undefined): string | undefined {
  return u && /^https:\/\//i.test(u) ? u : undefined;
}

function link(href: string | undefined, cls: string, ...kids: (Node | string)[]): HTMLElement {
  const h = safeUrl(href);
  if (!h) return el("span", { class: cls }, ...kids);
  return el("a", { class: cls, href: h, target: "_blank", rel: "noopener noreferrer" }, ...kids);
}

export function headerText(t: Track): string {
  if (t.source === "local") return t.isPlaying ? "Listening on Windows" : "Last played on Windows";
  return (t.isPlaying ? "Listening to " : "Last played on ") + SOURCE_LABELS[t.source];
}

/* ---------------------------------------------- feed avatar badge ------------------------------------------------- */

export function noteBadge(handle: string): HTMLButtonElement {
  const b = el("button", { class: "xma-badge", type: "button", "aria-label": "@" + handle + " is listening to music", "data-handle": handle });
  b.innerHTML = NOTE_SVG;
  return b;
}

/* ------------------------------------------- profile header indicator --------------------------------------------- */

export function headerIndicator(presence: Presence): HTMLButtonElement {
  const t = presence.track;
  const btn = el("button", { class: "xma-hdr-btn", type: "button", "aria-label": headerText(t) + ": " + t.title + " by " + t.artist });
  const note = svgEl(NOTE_SVG, "xma-hdr-note");
  note.style.color = X_VERIFIED_BLUE;
  btn.append(note);
  btn.append(el("span", { class: "xma-hdr-text" }, el("b", {}, t.title), " · " + t.artist));
  return btn;
}

/* ------------------------------------------------ Discord-style card ----------------------------------------------- */

export interface PopoverData {
  handle: string;
  presence: Presence | null;
  /** Linked Last.fm username (profile link only). */
  lastfmUsername?: string;
}

export interface PopoverHooks {
  onResize?: () => void;
}

function albumArt(t: Track): HTMLElement {
  const src = t.artworkDataUrl;
  const art = src
    ? el("img", { class: "xma-art", src, alt: t.title })
    : el("div", { class: "xma-art xma-art-fallback", "aria-hidden": "true" });
  if (!src) art.innerHTML = NOTE_SVG;
  return link(t.url, "xma-art-link", art);
}

export function nowPlayingPopover(d: PopoverData, hooks: PopoverHooks = {}): { root: HTMLElement; dispose(): void } {
  const t = d.presence?.track;
  const root = el("div", { class: "xma-np" });
  let timer: number | undefined;

  // The ••• menu only holds links: the track and the Last.fm profile page. No listening activity is fetched or shown.
  const menu = el("div", { class: "xma-menu" });
  const url = safeUrl(t?.url);
  if (url) menu.append(link(url, "xma-menu-item", el("span", {}, "Open track"), el("small", {}, "↗")));
  if (d.lastfmUsername) menu.append(link(lastfmProfileUrl(d.lastfmUsername), "xma-menu-item", el("span", {}, "Last.fm profile"), el("small", {}, "@" + d.lastfmUsername + " ↗")));
  const hasMenu = menu.childElementCount > 0;

  const svc = svgEl(t ? SERVICE_ICONS[t.source] : LASTFM_ICON, "xma-svc");
  const head = el("div", { class: "xma-np-head" }, el("div", { class: "xma-np-title" }, svc, el("span", {}, t ? headerText(t) : "Last.fm")));
  if (t && hasMenu) {
    const more = el("button", { class: "xma-more", type: "button", "aria-label": "More", "aria-expanded": "false", title: "More" }, "•••");
    more.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      menu.hidden = !menu.hidden;
      more.setAttribute("aria-expanded", String(!menu.hidden));
      hooks.onResize?.();
    });
    head.append(more);
    menu.hidden = true;
  }
  root.append(head);

  if (t) {
    const meta = el("div", { class: "xma-np-meta" }, link(t.url, "xma-np-track", t.title), el("div", { class: "xma-np-artist" }, t.artist));
    if (t.durationMs && t.progressMs !== undefined) {
      const cur = el("span", {}, "00:00");
      const fill = el("div", { class: "xma-fill" });
      meta.append(el("div", { class: "xma-prog" }, cur, el("div", { class: "xma-bar" }, fill), el("span", {}, formatClock(t.durationMs))));
      const tick = () => {
        const p = estimateProgress(t) ?? 0;
        cur.textContent = formatClock(p);
        fill.style.width = Math.min(100, (p / t.durationMs!) * 100).toFixed(1) + "%";
      };
      tick();
      if (t.isPlaying) timer = window.setInterval(tick, 1000);
    }
    root.append(el("div", { class: "xma-np-body" }, albumArt(t), meta));
  } else {
    root.append(el("div", { class: "xma-empty" }, "Not listening right now."));
  }
  if (hasMenu) root.append(menu);

  return { root, dispose: () => window.clearInterval(timer) };
}

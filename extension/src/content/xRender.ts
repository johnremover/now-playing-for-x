import { lastfmProfileUrl, relativeTime, SOURCE_COLORS, SOURCE_LABELS, type Presence, type RecentTrack, type Track } from "@xma/shared";

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string | null | undefined)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k !== null && k !== undefined) e.append(k);
  return e;
}

function safeUrl(u: string | undefined): string | undefined {
  return u && /^https:\/\//i.test(u) ? u : undefined;
}

function link(href: string | undefined, cls: string, ...kids: (Node | string)[]): HTMLElement {
  const h = safeUrl(href);
  if (!h) return el("span", { class: cls }, ...kids);
  return el("a", { class: cls, href: h, target: "_blank", rel: "noopener noreferrer" }, ...kids);
}

export function equalizer(playing: boolean): HTMLElement {
  return el("span", { class: "xma-eq" + (playing ? "" : " paused"), "aria-hidden": "true" }, el("i"), el("i"), el("i"), el("i"));
}

export function sourceBadge(t: Track): HTMLElement {
  const b = el("span", { class: "xma-source" }, SOURCE_LABELS[t.source]);
  b.style.background = SOURCE_COLORS[t.source];
  return b;
}

function art(t: Pick<Track, "artworkUrl" | "title">): HTMLElement {
  const src = safeUrl(t.artworkUrl);
  if (!src) return el("div", { class: "xma-art", "aria-hidden": "true" }, "♪");
  return el("img", { class: "xma-art", src, alt: t.title, loading: "lazy", referrerpolicy: "no-referrer" });
}

export function trackBody(t: Track, withProgress: boolean): HTMLElement {
  const meta = el(
    "div",
    { class: "xma-meta" },
    link(t.url, "xma-title", t.title),
    el("div", { class: "xma-artist" }, t.artist + (t.album ? " · " + t.album : "")),
    el("div", { class: "xma-row" }, equalizer(t.isPlaying), sourceBadge(t), t.detectedVia === "demo" ? el("span", { class: "xma-demo" }, "DEMO") : null),
  );
  if (withProgress && t.durationMs && t.progressMs !== undefined) {
    const bar = el("div");
    bar.style.width = Math.min(100, (t.progressMs / t.durationMs) * 100).toFixed(1) + "%";
    meta.append(el("div", { class: "xma-progress" }, bar));
  }
  return el("div", { class: "xma-card-body" }, art(t), meta);
}

export function historyBlock(username: string, recent: RecentTrack[] | null, error?: string): HTMLElement {
  const box = el(
    "div",
    { class: "xma-history" },
    el("div", { class: "xma-history-title" }, el("span", {}, "Recently played on Last.fm"), link(lastfmProfileUrl(username), "xma-link", "@" + username + " ↗")),
  );
  if (error) box.append(el("div", { class: "xma-artist" }, "Last.fm history unavailable (" + error + ")"));
  else if (!recent || !recent.length) box.append(el("div", { class: "xma-artist" }, "No recent scrobbles."));
  else
    for (const r of recent.slice(0, 5))
      box.append(el("div", { class: "xma-history-item" }, el("span", {}, r.title + " — " + r.artist), el("span", {}, r.playedAt ? relativeTime(r.playedAt) : "now")));
  return box;
}

export function profileCard(handle: string, presence: Presence | null, lastfmUsername: string | undefined, recent: RecentTrack[] | null, lastfmError?: string): HTMLElement {
  const card = el("div", { class: "xma-card", "data-xma-card": handle });
  if (presence) {
    const t = presence.track;
    card.append(el("div", { class: "xma-card-head" }, t.isPlaying ? "Listening now" : "Last played"), trackBody(t, true));
  } else {
    card.append(el("div", { class: "xma-card-head" }, "Not listening right now"));
  }
  if (lastfmUsername) card.append(historyBlock(lastfmUsername, recent, lastfmError));
  return card;
}

export function popoverContent(handle: string, p: Presence, lastfmUsername?: string): HTMLElement {
  const foot = el("div", { class: "xma-pop-foot" });
  const url = safeUrl(p.track.url);
  if (url) foot.append(link(url, "xma-link", "Open track ↗"));
  if (lastfmUsername) foot.append(link(lastfmProfileUrl(lastfmUsername), "xma-link", "Last.fm history ↗"));
  foot.append(el("a", { class: "xma-link", href: "/" + handle }, "@" + handle));
  return el("div", {}, el("div", { class: "xma-card-head", style: "padding:0 0 8px" }, "Listening now"), trackBody(p.track, true), foot);
}

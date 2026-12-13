import { mergeSettings, normalizeHandle, profileHandleFromPath, type Presence, type Settings } from "@xma/shared";
import type { BatchResponse, ProfileResponse, XTabMsg, XTabResponse } from "../lib/messages.js";
import { detectTheme, STYLES } from "./xStyles.js";
import { el, headerIndicator, noteBadge, nowPlayingPopover, type PopoverData } from "./xRender.js";
import { readBio, readLoggedInHandle, writeBio } from "./xBio.js";
import { Lifecycle } from "../lib/lifecycle.js";

/** Owns every timer, observer and listener this script starts, so a reload of the extension can stop them quietly. */
const life = new Lifecycle();

let settings: Settings = mergeSettings(undefined);
const ROOT_CLASS = "xma-root";

/* ---------------------------------------------------------- setup ------------------------------------------------------ */

function injectStyles() {
  if (document.getElementById("xma-styles")) return;
  const s = document.createElement("style");
  s.id = "xma-styles";
  s.textContent = STYLES;
  document.head.append(s);
}

function themed<T extends HTMLElement>(node: T): T {
  node.classList.add(ROOT_CLASS);
  node.dataset.theme = detectTheme();
  return node;
}

function sendMsg<T>(msg: unknown): Promise<T | null> {
  return life.send<T>(msg);
}

/* ------------------------------------------------------- presence cache ---------------------------------------------- */

const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; p: Presence | null; lfm?: string }>();
const pending = new Set<string>();
let flushTimer: number | null = null;

function request(handle: string) {
  const c = cache.get(handle);
  if (c && Date.now() - c.at < CACHE_MS) return;
  pending.add(handle);
  if (flushTimer === null) flushTimer = window.setTimeout(flush, 150);
}

async function flush() {
  flushTimer = null;
  if (!life.check()) return;
  const handles = [...pending];
  pending.clear();
  for (let i = 0; i < handles.length; i += 100) {
    const chunk = handles.slice(i, i + 100);
    const r = await sendMsg<BatchResponse>({ type: "getPresenceBatch", handles: chunk });
    const now = Date.now();
    for (const h of chunk) {
      const lfm = r?.profiles?.[h]?.lastfmUsername;
      cache.set(h, { at: now, p: r?.presence?.[h] ?? null, ...(lfm ? { lfm } : {}) });
    }
    applyBadges(new Set(chunk));
  }
}

/* --------------------------------------------------------- timeline badges ------------------------------------------- */

const AVATAR_SEL = 'article [data-testid^="UserAvatar-Container-"], [data-testid="UserCell"] [data-testid^="UserAvatar-Container-"]';

function avatarHandle(c: Element): string {
  return normalizeHandle((c.getAttribute("data-testid") ?? "").replace("UserAvatar-Container-", ""));
}

function scanAvatars() {
  if (!settings.showTimelineBadges) return;
  for (const c of document.querySelectorAll<HTMLElement>(AVATAR_SEL)) {
    const h = avatarHandle(c);
    if (!h) continue;
    if (c.dataset.xmaHandle !== h) {
      c.dataset.xmaHandle = h;
      c.querySelector(":scope > .xma-badge")?.remove();
    }
    const cached = cache.get(h);
    if (cached && Date.now() - cached.at < CACHE_MS) applyBadge(c, h);
    else request(h);
  }
}

function applyBadges(handles: Set<string>) {
  for (const c of document.querySelectorAll<HTMLElement>("[data-xma-handle]")) {
    const h = c.dataset.xmaHandle!;
    if (handles.has(h)) applyBadge(c, h);
  }
}

function badgeData(handle: string): PopoverData | null {
  const entry = cache.get(handle);
  if (!entry?.p) return null;
  const lfm = entry.lfm ?? entry.p.lastfmUsername;
  return { handle, presence: entry.p, ...(lfm ? { lastfmUsername: lfm } : {}) };
}

function applyBadge(container: HTMLElement, handle: string) {
  const entry = cache.get(handle);
  const existing = container.querySelector<HTMLElement>(":scope > .xma-badge");
  const playing = Boolean(settings.showTimelineBadges && entry?.p?.track.isPlaying);
  if (!playing) {
    existing?.remove();
    return;
  }
  if (existing) return;
  if (getComputedStyle(container).position === "static") container.style.position = "relative";
  const badge = themed(noteBadge(handle));
  const stopBubble = (e: Event) => e.stopPropagation();
  for (const ev of ["pointerover", "mouseover", "pointermove", "mousemove", "pointerdown", "mousedown"] as const) {
    badge.addEventListener(ev, stopBubble);
  }
  badge.addEventListener("pointerenter", (e) => {
    e.stopPropagation();
    const rel = e.relatedTarget;
    if (rel instanceof Element && container.contains(rel) && !badge.contains(rel)) {
      rel.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    }
  });
  badge.addEventListener("mouseenter", (e) => {
    e.stopPropagation();
    showPopover(badge, "badge:" + handle, false, () => badgeData(handle));
  });
  badge.addEventListener("mouseleave", (e) => {
    e.stopPropagation();
    scheduleHide();
  });
  badge.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    showPopover(badge, "badge:" + handle, true, () => badgeData(handle));
  });
  container.append(badge);
}

/* ------------------------------------------------------------ popover ------------------------------------------------ */

let pop: HTMLElement | null = null;
let popKey = "";
let popDispose: (() => void) | null = null;
let pinned = false;
let hideTimer: number | null = null;
let showTimer: number | null = null;

function scheduleHide() {
  if (showTimer !== null) clearTimeout(showTimer), (showTimer = null);
  if (pinned) return;
  if (hideTimer !== null) clearTimeout(hideTimer);
  hideTimer = window.setTimeout(hidePopover, 250);
}

function hidePopover() {
  stopPopoverWatch();
  popDispose?.();
  popDispose = null;
  pop?.remove();
  pop = null;
  popKey = "";
  pinned = false;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const overlaps = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** X's native profile preview, if it is currently rendered and visible. */
function nativeHoverCardRect(): DOMRect | null {
  for (const hc of document.querySelectorAll<HTMLElement>('[data-testid="HoverCard"]')) {
    const r = hc.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const cs = getComputedStyle(hc);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") continue;
    return r;
  }
  return null;
}

function placePopover(anchor: HTMLElement) {
  if (!pop) return;
  if (popKey.startsWith("badge:")) placeFeedPopover(anchor);
  else placeHeaderPopover(anchor);
}

function setPopoverPos(left: number, top: number, w: number, arrow: "top" | "bottom" | "none", anchorCenterX?: number) {
  if (!pop) return;
  const roundedLeft = Math.round(left);
  pop.style.left = roundedLeft + "px";
  pop.style.top = Math.round(top) + "px";
  if (arrow === "none" || anchorCenterX === undefined) {
    delete pop.dataset.arrow;
    pop.style.removeProperty("--xma-arrow-x");
  } else {
    pop.dataset.arrow = arrow;
    pop.style.setProperty("--xma-arrow-x", Math.round(clamp(anchorCenterX - roundedLeft, 18, w - 18)) + "px");
  }
}

/** Profile header indicator: below the anchor, flipping above near the bottom of the viewport. */
function placeHeaderPopover(anchor: HTMLElement) {
  if (!pop) return;
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth || 332;
  const h = pop.offsetHeight || 150;
  const centerX = r.left + r.width / 2;
  const left = clamp(centerX - w / 2, 8, Math.max(8, window.innerWidth - w - 8));
  const below = r.bottom + 10 + h < window.innerHeight;
  setPopoverPos(left, below ? r.bottom + 10 : Math.max(8, r.top - 10 - h), w, below ? "top" : "bottom", centerX);
}

/**
 * Feed avatar badge: center horizontally over the avatar with a bottom arrow pointing at its X-axis center.
 * Without room above, stay clear of X's native profile hovercard.
 */
function placeFeedPopover(anchor: HTMLElement) {
  if (!pop) return;
  const a = (anchor.parentElement ?? anchor).getBoundingClientRect();
  const w = pop.offsetWidth || 332;
  const h = pop.offsetHeight || 150;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxLeft = Math.max(8, vw - w - 8);
  const maxTop = Math.max(8, vh - h - 8);
  const centerX = a.left + a.width / 2;
  const centeredLeft = clamp(centerX - w / 2, 8, maxLeft);
  const fits = (left: number, top: number) => left >= 8 && left <= maxLeft && top >= 8 && top <= maxTop;

  // 1. Above the avatar, centered on the avatar's X-axis center.
  if (a.top - h - 12 >= 8) {
    setPopoverPos(centeredLeft, a.top - h - 12, w, "bottom", centerX);
    return;
  }

  const hc = nativeHoverCardRect();
  if (hc) {
    // 2. Beside / above X's profile preview.
    const candidates: [number, number][] = [
      [hc.right + 10, hc.top],
      [hc.left - 10 - w, hc.top],
      [clamp(hc.left, 8, maxLeft), hc.top - h - 12],
      [hc.right + 10, clamp(a.top, 8, maxTop)],
      [hc.left - 10 - w, clamp(a.top, 8, maxTop)],
    ];
    for (const [l, t] of candidates) {
      if (fits(l, t) && !overlaps({ left: l, top: t, right: l + w, bottom: t + h }, hc)) {
        setPopoverPos(l, t, w, "none");
        return;
      }
    }
    // Nowhere beside it fits: go below the preview instead of covering it.
    setPopoverPos(clamp(hc.left, 8, maxLeft), clamp(hc.bottom + 10, 8, maxTop), w, "none");
    return;
  }

  // 3. No preview yet: keep out of the zone below the avatar where it will open, by going beside the avatar.
  const besideTop = clamp(a.top - 8, 8, maxTop);
  if (a.right + 12 + w <= vw - 8) {
    setPopoverPos(a.right + 12, besideTop, w, "none");
    return;
  }
  if (a.left - 12 - w >= 8) {
    setPopoverPos(a.left - 12 - w, besideTop, w, "none");
    return;
  }
  // Last resort: below the avatar (re-placed as soon as the hovercard appears).
  setPopoverPos(centeredLeft, clamp(a.bottom + 12, 8, maxTop), w, "top", centerX);
}

/* Re-place a feed popover when X's hovercard mounts, moves or disappears while it is open. */
let popWatch: MutationObserver | null = null;
let popWatchFrame = 0;
let popWatchAnchor: HTMLElement | null = null;

function stopPopoverWatch() {
  popWatch?.disconnect();
  popWatch = null;
  popWatchAnchor = null;
  if (popWatchFrame) cancelAnimationFrame(popWatchFrame);
  popWatchFrame = 0;
}

function startPopoverWatch(anchor: HTMLElement) {
  stopPopoverWatch();
  popWatchAnchor = anchor;
  popWatch = new MutationObserver(() => {
    if (popWatchFrame) return;
    popWatchFrame = requestAnimationFrame(() => {
      popWatchFrame = 0;
      if (pop && popWatchAnchor?.isConnected) placePopover(popWatchAnchor);
    });
  });
  popWatch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });
}

function showPopover(anchor: HTMLElement, key: string, pin: boolean, getData: () => PopoverData | null) {
  if (hideTimer !== null) clearTimeout(hideTimer), (hideTimer = null);
  const render = () => {
    const data = getData();
    if (!data) return;
    if (pop && popKey === key) {
      pinned = pinned || pin;
      return;
    }
    hidePopover();
    const card = nowPlayingPopover(data, {
      onResize: () => placePopover(anchor),
    });
    pop = themed(el("div", { class: "xma-pop", role: "dialog" }));
    pop.append(card.root);
    popDispose = card.dispose;
    popKey = key;
    pop.addEventListener("mouseenter", () => hideTimer !== null && (clearTimeout(hideTimer), (hideTimer = null)));
    pop.addEventListener("mouseleave", scheduleHide);
    pop.addEventListener("click", (e) => e.stopPropagation());
    document.body.append(pop);
    pinned = pin;
    placePopover(anchor);
    if (key.startsWith("badge:")) startPopoverWatch(anchor);
  };
  if (pin) render();
  else showTimer = window.setTimeout(render, 150);
}

life.listen(document, "click", () => pinned && hidePopover());
life.listen(document, "keydown", (e) => e.key === "Escape" && hidePopover());
life.listen(window, "scroll", () => !pinned && pop && hidePopover(), { passive: true });

/* ----------------------------------------------- profile header indicator ------------------------------------------- */

// Buttons in the profile header row: Edit profile / Follow / "$" tip / notifications / more.
const ACTION_SEL = '[role="button"], button, a[role="link"]';

interface HeaderParts {
  row: HTMLElement;
  avatar: HTMLElement;
}

let hdrNode: HTMLElement | null = null;
let hdrHandle = "";
let hdrAt = 0;
let hdrLoading = false;
let hdrData: PopoverData | null = null;

function findHeader(handle: string): HeaderParts | null {
  const col = document.querySelector('[data-testid="primaryColumn"]') ?? document;
  const avatar = [...col.querySelectorAll<HTMLElement>('[data-testid^="UserAvatar-Container-"]')].find((a) => {
    if (a.closest("article") || a.closest('[data-testid="UserCell"]')) return false;
    return avatarHandle(a) === handle && a.getBoundingClientRect().width >= 60;
  });
  if (!avatar) return null;
  // The header row is the closest ancestor that also holds the profile's action buttons.
  let row: HTMLElement | null = avatar.parentElement;
  while (row && row !== document.body) {
    if (row.querySelector('[data-testid="editProfileButton"], [data-testid$="-follow"], [data-testid$="-unfollow"], [data-testid="userActions"]')) break;
    if (row.querySelector('[data-testid="UserName"]')) {
      row = null;
      break;
    }
    row = row.parentElement;
  }
  if (!row || row === document.body) row = avatar.parentElement?.parentElement ?? null;
  return row ? { row, avatar } : null;
}

/** Position the indicator in the gap between the profile picture and the action buttons. */
function layoutHeader() {
  if (!hdrNode || !hdrNode.isConnected) return;
  const parts = findHeader(hdrHandle);
  if (!parts || !hdrNode.parentElement) return;
  const { row, avatar } = parts;
  if (hdrNode.parentElement !== row) row.append(hdrNode);
  if (getComputedStyle(row).position === "static") row.style.position = "relative";
  const rr = row.getBoundingClientRect();
  const ar = avatar.getBoundingClientRect();
  const buttons = [...row.querySelectorAll<HTMLElement>(ACTION_SEL)]
    .filter((b) => !hdrNode!.contains(b))
    .map((b) => b.getBoundingClientRect())
    .filter((r) => r.width > 16 && r.height > 16 && r.left >= ar.right - 4 && r.top >= ar.top - 24 && r.top <= ar.bottom);
  const gap = 12;
  const left = ar.right - rr.left + gap;
  let right = rr.width - 8;
  let top: number;
  let height = 36;
  if (buttons.length) {
    right = Math.min(...buttons.map((b) => b.left)) - rr.left - gap;
    top = Math.min(...buttons.map((b) => b.top)) - rr.top;
    height = Math.max(...buttons.map((b) => b.bottom)) - Math.min(...buttons.map((b) => b.top));
  } else {
    top = ar.bottom - rr.top - height - 8;
  }
  const width = right - left;
  hdrNode.hidden = width < 56;
  hdrNode.style.left = left + "px";
  hdrNode.style.top = top + "px";
  hdrNode.style.width = Math.max(0, width) + "px";
  hdrNode.style.height = height + "px";
}

function removeHeader() {
  hdrNode?.remove();
  hdrNode = null;
  hdrData = null;
  if (popKey.startsWith("hdr:")) hidePopover();
}

async function updateHeader(force = false) {
  const handle = settings.showProfileCards ? profileHandleFromPath(location.pathname) : "";
  if (!handle) {
    removeHeader();
    hdrHandle = "";
    return;
  }
  const parts = findHeader(handle);
  if (!parts) return; // header not rendered yet
  // X keeps the previous profile's header around briefly while navigating.
  const nameBlock = document.querySelector('[data-testid="UserName"]');
  if (nameBlock && !nameBlock.textContent?.toLowerCase().includes("@" + handle)) return;
  const fresh = Date.now() - hdrAt < 20_000;
  if (!force && hdrNode?.isConnected && hdrHandle === handle && fresh) {
    layoutHeader();
    return;
  }
  if (hdrLoading) return;
  hdrLoading = true;
  try {
    const r = await sendMsg<ProfileResponse>({ type: "getProfile", handle });
    if (profileHandleFromPath(location.pathname) !== handle) return;
    hdrHandle = handle;
    hdrAt = Date.now();
    removeHeader();
    // Only show the header indicator while a song is actually present; no idle Last.fm fallback.
    if (!r?.presence?.track) return;
    hdrData = { handle, presence: r.presence, ...(r.lastfmUsername ? { lastfmUsername: r.lastfmUsername } : {}) };
    const btn = headerIndicator(r.presence);
    const node = themed(el("div", { class: "xma-hdr", "data-xma-hdr": handle }, btn));
    const getData = () => hdrData;
    btn.addEventListener("mouseenter", () => showPopover(btn, "hdr:" + handle, false, getData));
    btn.addEventListener("mouseleave", scheduleHide);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      showPopover(btn, "hdr:" + handle, true, getData);
    });
    parts.row.append(node);
    hdrNode = node;
    layoutHeader();
  } finally {
    hdrLoading = false;
  }
}

/* --------------------------------------------------------- observers ------------------------------------------------- */

let lastDetectedHandle = "";
function detectLoggedInDomHandle() {
  const href = document.querySelector<HTMLAnchorElement>('[data-testid="AppTabBar_Profile_Link"]')?.getAttribute("href");
  if (!href) return;
  const h = profileHandleFromPath(href);
  if (h && h !== lastDetectedHandle) {
    lastDetectedHandle = h;
    void sendMsg({ type: "xAccountDetected", handle: h });
  }
}

let scheduled = false;
let lastPath = location.pathname;
function onMutations() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    if (!life.check()) return;
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      hidePopover();
      removeHeader();
    }
    detectLoggedInDomHandle();
    scanAvatars();
    const want = settings.showProfileCards ? profileHandleFromPath(location.pathname) : "";
    if (want && (!hdrNode?.isConnected || hdrHandle !== want)) updateHeader();
    else layoutHeader();
    if (!want && hdrNode) removeHeader();
  });
}

function refreshAll() {
  if (!life.check()) return;
  // Re-fetch visible handles so badges appear/disappear as people start/stop listening.
  for (const c of document.querySelectorAll<HTMLElement>("[data-xma-handle]")) cache.delete(c.dataset.xmaHandle!);
  scanAvatars();
  updateHeader(true);
  for (const b of document.querySelectorAll<HTMLElement>(".xma-root")) b.dataset.theme = detectTheme();
}

function resetUi() {
  cache.clear();
  document.querySelectorAll(".xma-badge, .xma-hdr").forEach((n) => n.remove());
  document.querySelectorAll<HTMLElement>("[data-xma-handle]").forEach((n) => delete n.dataset.xmaHandle);
  hdrNode = null;
  hdrData = null;
  hdrHandle = "";
  hidePopover();
  onMutations();
}

/* ------------------------------------------------------ bio sync bridge ---------------------------------------------- */

const onBioMessage = (msg: XTabMsg, _sender: unknown, sendResponse: (r: XTabResponse) => void) => {
  if (msg?.type === "x:readHandle") {
    readLoggedInHandle().then(
      (handle) => sendResponse({ ok: true, handle }),
      (e) => sendResponse({ ok: false, error: String((e as Error).message ?? e) }),
    );
    return true;
  }
  if (msg?.type === "bio:read" || msg?.type === "bio:write") {
    (msg.type === "bio:read" ? readBio() : writeBio(msg.text)).then(
      (bio) => sendResponse({ ok: true, bio }),
      (e) => sendResponse({ ok: false, error: String((e as Error).message ?? e) }),
    );
    return true;
  }
  return false;
};
try {
  chrome.runtime.onMessage.addListener(onBioMessage);
  life.onDispose(() => chrome.runtime.onMessage.removeListener(onBioMessage));
} catch (e) {
  if (!life.handle(e)) throw e;
}

/* --------------------------------------------------------------- boot ------------------------------------------------ */

/** Stop everything and remove the UI this (now orphaned) script injected. */
life.onDispose(() => {
  for (const t of [flushTimer, showTimer, hideTimer]) if (t !== null) clearTimeout(t);
  flushTimer = showTimer = hideTimer = null;
  stopPopoverWatch();
  popDispose?.();
  popDispose = null;
  pop?.remove();
  pop = null;
  pending.clear();
  cache.clear();
  document.querySelectorAll(".xma-badge, .xma-hdr, .xma-pop").forEach((n) => n.remove());
  document.querySelectorAll<HTMLElement>("[data-xma-handle]").forEach((n) => delete n.dataset.xmaHandle);
  document.getElementById("xma-styles")?.remove();
});

async function boot() {
  let stored: unknown;
  try {
    ({ settings: stored } = await chrome.storage.local.get("settings"));
  } catch (e) {
    if (life.handle(e)) return;
    throw e;
  }
  if (!life.check()) return;
  settings = mergeSettings(stored as Partial<Settings> | undefined);
  injectStyles();
  life.observer(new MutationObserver(onMutations)).observe(document.body, { childList: true, subtree: true });
  life.listen(window, "resize", () => layoutHeader());
  const onStorageChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (!life.check()) return;
    if (area === "local" && changes.settings) {
      settings = mergeSettings(changes.settings.newValue);
      resetUi();
    }
    if (area === "session" && changes.active) {
      const self = normalizeHandle(settings.xHandle);
      if (self) {
        cache.delete(self);
        scanAvatars();
        if (profileHandleFromPath(location.pathname) === self) updateHeader(true);
      }
    }
  };
  chrome.storage.onChanged.addListener(onStorageChanged);
  life.onDispose(() => chrome.storage.onChanged.removeListener(onStorageChanged));
  life.interval(refreshAll, CACHE_MS);
  onMutations();
}

boot();

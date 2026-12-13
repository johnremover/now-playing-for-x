import { mergeSettings, normalizeHandle, profileHandleFromPath, type Presence, type Settings } from "@xma/shared";
import type { BatchResponse, ProfileResponse, XTabMsg, XTabResponse } from "../lib/messages.js";
import { detectTheme, NOTE_SVG, STYLES } from "./xStyles.js";
import { el, popoverContent, profileCard } from "./xRender.js";
import { readBio, writeBio } from "./xBio.js";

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
  return chrome.runtime.sendMessage(msg).then(
    (r) => (r && (r as any).error ? null : (r as T)),
    () => null,
  );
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
  const badge = themed(el("button", { class: "xma-badge", type: "button", "aria-label": "@" + handle + " is listening to music", "data-handle": handle }));
  badge.innerHTML = NOTE_SVG;
  badge.addEventListener("mouseenter", () => showPopover(badge, handle, false));
  badge.addEventListener("mouseleave", scheduleHide);
  badge.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    showPopover(badge, handle, true);
  });
  container.append(badge);
}

/* ------------------------------------------------------------ popover ------------------------------------------------ */

let pop: HTMLElement | null = null;
let popHandle = "";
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
  pop?.remove();
  pop = null;
  popHandle = "";
  pinned = false;
}

function showPopover(anchor: HTMLElement, handle: string, pin: boolean) {
  if (hideTimer !== null) clearTimeout(hideTimer), (hideTimer = null);
  const render = () => {
    const entry = cache.get(handle);
    if (!entry?.p) return;
    if (pop && popHandle === handle) {
      pinned = pinned || pin;
      return;
    }
    hidePopover();
    pop = themed(el("div", { class: "xma-pop", role: "dialog" }));
    pop.append(popoverContent(handle, entry.p, entry.lfm ?? entry.p.lastfmUsername));
    pop.addEventListener("mouseenter", () => hideTimer !== null && (clearTimeout(hideTimer), (hideTimer = null)));
    pop.addEventListener("mouseleave", scheduleHide);
    pop.addEventListener("click", (e) => e.stopPropagation());
    document.body.append(pop);
    popHandle = handle;
    pinned = pin;
    const r = anchor.getBoundingClientRect();
    const w = 300;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left - 10));
    const below = r.bottom + 8 + pop.offsetHeight < window.innerHeight;
    pop.style.left = left + "px";
    pop.style.top = (below ? r.bottom + 8 : Math.max(8, r.top - 8 - pop.offsetHeight)) + "px";
  };
  if (pin) render();
  else showTimer = window.setTimeout(render, 150);
}

document.addEventListener("click", () => pinned && hidePopover());
window.addEventListener("scroll", () => !pinned && pop && hidePopover(), { passive: true });

/* ---------------------------------------------------------- profile card -------------------------------------------- */

let cardHandle = "";
let cardAt = 0;
let cardLoading = false;

async function updateProfileCard(force = false) {
  const handle = settings.showProfileCards ? profileHandleFromPath(location.pathname) : "";
  const existing = document.querySelector<HTMLElement>("[data-xma-card]");
  if (!handle) {
    existing?.remove();
    cardHandle = "";
    return;
  }
  const anchor = document.querySelector('[data-testid="UserDescription"]') ?? document.querySelector('[data-testid="UserName"]');
  if (!anchor) return; // profile header not rendered yet
  // Make sure the header belongs to this handle (X keeps the old header around briefly during navigation).
  const header = document.querySelector('[data-testid="UserName"]');
  if (header && !header.textContent?.toLowerCase().includes("@" + handle)) return;
  const fresh = Date.now() - cardAt < 20_000;
  if (!force && existing && existing.dataset.xmaCard === handle && fresh && anchor.parentElement?.contains(existing)) return;
  if (cardLoading) return;
  cardLoading = true;
  try {
    const r = await sendMsg<ProfileResponse>({ type: "getProfile", handle });
    if (profileHandleFromPath(location.pathname) !== handle) return;
    document.querySelector("[data-xma-card]")?.remove();
    cardHandle = handle;
    cardAt = Date.now();
    if (!r || (!r.presence && !r.lastfmUsername)) return;
    const card = themed(profileCard(handle, r.presence, r.lastfmUsername, r.recent, r.lastfmError));
    anchor.insertAdjacentElement("afterend", card);
  } finally {
    cardLoading = false;
  }
}

/* --------------------------------------------------------- observers ------------------------------------------------- */

let scheduled = false;
let lastPath = location.pathname;
function onMutations() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      hidePopover();
    }
    scanAvatars();
    if (cardHandle !== profileHandleFromPath(location.pathname) || !document.querySelector("[data-xma-card]")) updateProfileCard();
  });
}

function refreshAll() {
  // Re-fetch visible handles so badges appear/disappear as people start/stop listening.
  for (const c of document.querySelectorAll<HTMLElement>("[data-xma-handle]")) cache.delete(c.dataset.xmaHandle!);
  scanAvatars();
  updateProfileCard(true);
  for (const b of document.querySelectorAll<HTMLElement>(".xma-badge, .xma-root")) b.dataset.theme = detectTheme();
}

function resetUi() {
  cache.clear();
  document.querySelectorAll(".xma-badge, [data-xma-card]").forEach((n) => n.remove());
  document.querySelectorAll<HTMLElement>("[data-xma-handle]").forEach((n) => delete n.dataset.xmaHandle);
  hidePopover();
  onMutations();
}

/* ------------------------------------------------------ bio sync bridge ---------------------------------------------- */

chrome.runtime.onMessage.addListener((msg: XTabMsg, _sender, sendResponse: (r: XTabResponse) => void) => {
  if (msg?.type === "bio:read" || msg?.type === "bio:write") {
    (msg.type === "bio:read" ? readBio() : writeBio(msg.text)).then(
      (bio) => sendResponse({ ok: true, bio }),
      (e) => sendResponse({ ok: false, error: String((e as Error).message ?? e) }),
    );
    return true;
  }
  return false;
});

/* --------------------------------------------------------------- boot ------------------------------------------------ */

async function boot() {
  const { settings: stored } = await chrome.storage.local.get("settings");
  settings = mergeSettings(stored);
  injectStyles();
  new MutationObserver(onMutations).observe(document.body, { childList: true, subtree: true });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) {
      settings = mergeSettings(changes.settings.newValue);
      resetUi();
    }
    if (area === "session" && changes.active) {
      const self = normalizeHandle(settings.xHandle);
      if (self) {
        cache.delete(self);
        scanAvatars();
        if (profileHandleFromPath(location.pathname) === self) updateProfileCard(true);
      }
    }
  });
  setInterval(refreshAll, CACHE_MS);
  onMutations();
}

boot();

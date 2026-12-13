import { DEMO_TRACKS, formatBio, isValidLastfmUsername, lastfmProfileUrl, normalizeHandle, SOURCE_LABELS, type IntegrationToggles, type Settings } from "@xma/shared";
import { send, type StatusResponse } from "../lib/messages.js";
import { getSettings, saveSettings } from "../lib/storage.js";
import { $ } from "./common.js";

let s: Settings;
const input = (id: string) => $<HTMLInputElement>(id);

function debounce<A extends unknown[]>(fn: (...a: A) => void, ms = 400) {
  let t: number | undefined;
  return (...a: A) => {
    clearTimeout(t);
    t = window.setTimeout(() => fn(...a), ms);
  };
}

async function save(patch: Partial<Settings>) {
  s = await saveSettings(patch);
  renderDerived();
}

function renderPriority() {
  const ol = $("priority");
  ol.replaceChildren();
  s.sourcePriority.forEach((src, i) => {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = SOURCE_LABELS[src];
    const btns = document.createElement("span");
    for (const [label, d] of [["↑", -1], ["↓", 1]] as const) {
      const b = document.createElement("button");
      b.className = "secondary small";
      b.textContent = label;
      b.disabled = i + d < 0 || i + d >= s.sourcePriority.length;
      b.addEventListener("click", async () => {
        const p = [...s.sourcePriority];
        [p[i], p[i + d]] = [p[i + d]!, p[i]!];
        await save({ sourcePriority: p });
        renderPriority();
      });
      btns.append(b, " ");
    }
    li.append(name, btns);
    ol.append(li);
  });
}

function renderDerived() {
  const u = s.lastfmUsername;
  const link = $("lastfmLink");
  link.replaceChildren();
  if (u && isValidLastfmUsername(u)) {
    const a = Object.assign(document.createElement("a"), { href: lastfmProfileUrl(u), target: "_blank", textContent: "View " + u + " on Last.fm ↗" });
    link.append(a);
  } else if (u) link.textContent = "That doesn't look like a valid Last.fm username.";
  const sample = s.demoMode ? DEMO_TRACKS[0]! : DEMO_TRACKS[1]!;
  $("bioPreview").textContent = formatBio(s.bioSync.template, sample, { lastfmUsername: s.lastfmUsername, includeLastfmLink: s.bioSync.includeLastfmLink });
}

async function ensureBackendPermission(url: string): Promise<boolean> {
  try {
    const origin = new URL(url).origin + "/*";
    if (await chrome.permissions.contains({ origins: [origin] })) return true;
    return await chrome.permissions.request({ origins: [origin] });
  } catch {
    return false;
  }
}

async function refreshStatus() {
  const st = await send<StatusResponse>({ type: "getStatus" });
  if (!st?.settings) return;
  $("spotifyState").textContent = st.spotifyConnected ? "Connected ✓" : "Not connected";
  const b = st.bio;
  $("bioState").textContent = [b.applied ? "Bio currently synced." : "", b.message ?? "", b.lastWriteAt ? "Last write " + new Date(b.lastWriteAt).toLocaleTimeString() : ""].filter(Boolean).join(" ");
}

async function init() {
  s = await getSettings();
  input("xHandle").value = s.xHandle ? "@" + s.xHandle : "";
  input("lastfmUsername").value = s.lastfmUsername;
  input("backendUrl").value = s.backendUrl;
  input("spotifyClientId").value = s.spotifyClientId;
  input("appleMusicDeveloperToken").value = s.appleMusicDeveloperToken;
  input("appleMusicStorefront").value = s.appleMusicStorefront;
  for (const id of ["paused", "demoMode", "showProfileCards", "showTimelineBadges"] as const) {
    input(id).checked = s[id];
    input(id).addEventListener("change", () => save({ [id]: input(id).checked }));
  }
  document.querySelectorAll<HTMLInputElement>("[data-int]").forEach((cb) => {
    const k = cb.dataset.int as keyof IntegrationToggles;
    cb.checked = s.integrations[k];
    cb.addEventListener("change", () => save({ integrations: { ...s.integrations, [k]: cb.checked } }));
  });
  input("bioEnabled").checked = s.bioSync.enabled;
  input("bioTemplate").value = s.bioSync.template;
  input("bioLastfm").checked = s.bioSync.includeLastfmLink;
  input("bioCooldown").value = String(s.bioSync.cooldownMinutes);
  $("redirectUri").textContent = chrome.identity.getRedirectURL("spotify");

  input("xHandle").addEventListener("input", debounce(() => save({ xHandle: normalizeHandle(input("xHandle").value) })));
  input("lastfmUsername").addEventListener("input", debounce(() => save({ lastfmUsername: input("lastfmUsername").value.trim() })));
  input("spotifyClientId").addEventListener("input", debounce(() => save({ spotifyClientId: input("spotifyClientId").value.trim() })));
  input("appleMusicDeveloperToken").addEventListener("input", debounce(() => save({ appleMusicDeveloperToken: input("appleMusicDeveloperToken").value.trim() })));
  input("appleMusicStorefront").addEventListener("input", debounce(() => save({ appleMusicStorefront: input("appleMusicStorefront").value.trim() || "us" })));
  input("backendUrl").addEventListener("change", async () => {
    const url = input("backendUrl").value.trim() || "http://localhost:8787";
    const granted = await ensureBackendPermission(url);
    $("backendState").textContent = granted ? "" : "Permission for this backend was not granted.";
    await save({ backendUrl: url });
  });
  const bio = () => ({ ...s.bioSync, enabled: input("bioEnabled").checked, template: input("bioTemplate").value, includeLastfmLink: input("bioLastfm").checked, cooldownMinutes: Number(input("bioCooldown").value) || 5 });
  input("bioEnabled").addEventListener("change", () => save({ bioSync: bio() }));
  input("bioLastfm").addEventListener("change", () => save({ bioSync: bio() }));
  input("bioTemplate").addEventListener("input", debounce(() => save({ bioSync: bio() })));
  input("bioCooldown").addEventListener("change", () => save({ bioSync: bio() }));

  $("spotifyConnect").addEventListener("click", async () => {
    await save({ spotifyClientId: input("spotifyClientId").value.trim() });
    $("spotifyState").textContent = "Opening Spotify…";
    const r = await send<{ ok?: boolean; error?: string }>({ type: "spotifyConnect" });
    if (r?.ok) await save({ integrations: { ...s.integrations, spotifyApi: true } });
    $("spotifyState").textContent = r?.ok ? "Connected ✓" : r?.error ?? "Failed";
    const cb = document.querySelector<HTMLInputElement>('[data-int="spotifyApi"]');
    if (cb) cb.checked = s.integrations.spotifyApi;
  });
  $("spotifyDisconnect").addEventListener("click", async () => {
    await send({ type: "spotifyDisconnect" });
    refreshStatus();
  });
  $("testBackend").addEventListener("click", async () => {
    $("backendState").textContent = "Testing…";
    const r = await send<{ ok?: boolean; lastfmConfigured?: boolean; error?: string }>({ type: "testBackend" });
    const el = $("backendState");
    el.className = r?.ok ? "ok" : "err";
    el.textContent = r?.ok ? "Backend OK" + (r.lastfmConfigured ? " · Last.fm proxy enabled" : " · Last.fm API key not set") : "Failed: " + (r?.error ?? "no response");
  });
  $("bioRestore").addEventListener("click", async () => {
    await send({ type: "bioRestoreNow" });
    refreshStatus();
  });

  renderPriority();
  renderDerived();
  refreshStatus();
  setInterval(refreshStatus, 5000);
}

init();

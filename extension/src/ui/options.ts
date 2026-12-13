import { DEFAULT_SETTINGS, DEMO_TRACKS, formatBio, isValidLastfmUsername, lastfmProfileUrl, SOURCE_LABELS, type IntegrationToggles, type LocalMediaAppKey, type Settings } from "@xma/shared";
import { send, type StatusResponse } from "../lib/messages.js";
import { getSettings, saveSettings } from "../lib/storage.js";
import { $ } from "./common.js";
import { initSpotifySection } from "./spotifySection.js";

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

function renderXAccounts() {
  const activeEl = $("xAccountActive");
  activeEl.textContent = s.xHandle ? "@" + s.xHandle : "Not connected — open x.com and click Detect";

  const list = s.verifiedXHandles.length ? s.verifiedXHandles : s.xHandle ? [s.xHandle] : [];
  const wrap = $("xAccountWrap");
  const chips = $("xAccountList");
  chips.replaceChildren();
  wrap.hidden = list.length === 0;

  for (const h of list) {
    const chip = document.createElement("div");
    chip.className = "x-chip" + (h === s.xHandle ? " on" : "");
    const label = document.createElement("span");
    label.textContent = "@" + h;
    chip.addEventListener("click", async () => {
      const r = await send<{ ok?: boolean; settings?: Settings }>({ type: "switchXAccount", handle: h });
      if (r?.settings) {
        s = r.settings;
        renderXAccounts();
      } else {
        await save({ xHandle: h });
        renderXAccounts();
      }
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "x-chip-del";
    del.title = "Remove @" + h;
    del.textContent = "×";
    del.addEventListener("click", async (e) => {
      e.stopPropagation();
      const r = await send<{ ok?: boolean; settings?: Settings }>({ type: "removeXAccount", handle: h });
      if (r?.settings) {
        s = r.settings;
        renderXAccounts();
      }
    });
    chip.append(label, del);
    chips.append(chip);
  }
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
  if (st.settings.xHandle !== s.xHandle || st.settings.verifiedXHandles.join(",") !== s.verifiedXHandles.join(",")) {
    s = st.settings;
    renderXAccounts();
  }
  const api = document.querySelector<HTMLInputElement>('[data-int="spotifyApi"]');
  if (api) api.checked = st.settings.integrations.spotifyApi;
  const b = st.bio;
  $("bioState").textContent = [b.applied ? "Bio currently synced." : "", b.message ?? "", b.lastWriteAt ? "Last write " + new Date(b.lastWriteAt).toLocaleTimeString() : ""].filter(Boolean).join(" ");
}

async function init() {
  s = await getSettings();
  renderXAccounts();
  input("lastfmUsername").value = s.lastfmUsername;
  input("backendUrl").value = s.backendUrl;
  input("appleMusicDeveloperToken").value = s.appleMusicDeveloperToken;
  input("appleMusicStorefront").value = s.appleMusicStorefront;
  for (const id of ["paused", "demoMode", "showProfileCards", "showTimelineBadges", "autoSwitchXHandle"] as const) {
    input(id).checked = s[id];
    input(id).addEventListener("change", () => save({ [id]: input(id).checked }));
  }
  document.querySelectorAll<HTMLInputElement>("[data-int]").forEach((cb) => {
    const k = cb.dataset.int as keyof IntegrationToggles;
    if (k === "localMediaApps") return;
    cb.checked = s.integrations[k];
    cb.addEventListener("change", async () => {
      await save({ integrations: { ...s.integrations, [k]: cb.checked } });
      if (k === "localMedia") $("localAppsCard").classList.toggle("dim", !s.integrations.localMedia);
    });
  });
  $("localAppsCard").classList.toggle("dim", !s.integrations.localMedia);
  document.querySelectorAll<HTMLInputElement>("[data-local-app]").forEach((cb) => {
    const k = cb.dataset.localApp as LocalMediaAppKey;
    cb.checked = s.integrations.localMediaApps[k];
    cb.addEventListener("change", () =>
      save({
        integrations: {
          ...s.integrations,
          localMediaApps: { ...s.integrations.localMediaApps, [k]: cb.checked },
        },
      }),
    );
  });
  input("bioEnabled").checked = s.bioSync.enabled;
  input("bioTemplate").value = s.bioSync.template;
  input("bioLastfm").checked = s.bioSync.includeLastfmLink;
  input("bioCooldown").value = String(s.bioSync.cooldownMinutes);

  $("detectX").addEventListener("click", async () => {
    const state = $("xDetectState");
    state.className = "sub";
    state.textContent = "Checking open x.com tab…";
    const r = await send<{ ok?: boolean; handle?: string; settings?: Settings; error?: string }>({ type: "detectXAccount" });
    if (r?.ok && r.settings) {
      s = r.settings;
      renderXAccounts();
      state.className = "sub ok";
      state.textContent = "Connected @" + r.handle;
    } else {
      state.className = "sub err";
      state.textContent = r?.error ?? "Open an x.com tab while logged in and try again.";
    }
  });
  input("lastfmUsername").addEventListener("input", debounce(() => save({ lastfmUsername: input("lastfmUsername").value.trim() })));
  input("appleMusicDeveloperToken").addEventListener("input", debounce(() => save({ appleMusicDeveloperToken: input("appleMusicDeveloperToken").value.trim() })));
  input("appleMusicStorefront").addEventListener("input", debounce(() => save({ appleMusicStorefront: input("appleMusicStorefront").value.trim() || "us" })));
  input("backendUrl").addEventListener("change", async () => {
    const url = input("backendUrl").value.trim() || DEFAULT_SETTINGS.backendUrl;
    const granted = await ensureBackendPermission(url);
    $("backendState").textContent = granted ? "" : "Permission for this backend was not granted.";
    await save({ backendUrl: url });
  });
  const bio = () => ({ ...s.bioSync, enabled: input("bioEnabled").checked, template: input("bioTemplate").value, includeLastfmLink: input("bioLastfm").checked, cooldownMinutes: Number(input("bioCooldown").value) || 5 });
  input("bioEnabled").addEventListener("change", () => save({ bioSync: bio() }));
  input("bioLastfm").addEventListener("change", () => save({ bioSync: bio() }));
  input("bioTemplate").addEventListener("input", debounce(() => save({ bioSync: bio() })));
  input("bioCooldown").addEventListener("change", () => save({ bioSync: bio() }));

  $("testBackend").addEventListener("click", async () => {
    $("backendState").textContent = "Testing…";
    const r = await send<{ ok?: boolean; error?: string }>({ type: "testBackend" });
    const el = $("backendState");
    el.className = r?.ok ? "ok" : "err";
    el.textContent = r?.ok ? "Backend OK" : "Failed: " + (r?.error ?? "no response");
  });
  $("bioRestore").addEventListener("click", async () => {
    await send({ type: "bioRestoreNow" });
    refreshStatus();
  });

  void initSpotifySection();
  renderPriority();
  renderDerived();
  refreshStatus();
  setInterval(refreshStatus, 5000);
}

init();

import { send, type StatusResponse } from "../lib/messages.js";
import { getSettings, saveSettings } from "../lib/storage.js";
import { $ } from "./common.js";

/**
 * The "Connect Spotify" section. Expanded while Spotify isn't linked; once connected it collapses to a
 * summary row with a green "Connected" check (click to change the Client ID, see the redirect URI or disconnect).
 */
export function renderSpotifyBadge(connected: boolean): void {
  const badge = $("spotifyBadge");
  badge.replaceChildren();
  if (connected) {
    const check = Object.assign(document.createElement("span"), { className: "check", textContent: "✓" });
    badge.append(check, " Connected");
    badge.className = "sbadge on";
  } else {
    badge.textContent = "Not connected";
    badge.className = "sbadge";
  }
}

export async function initSpotifySection(): Promise<void> {
  const box = $<HTMLDetailsElement>("spotifyBox");
  const clientId = $<HTMLInputElement>("spotifyClientId");
  const state = $("spotifyState");
  let firstRender = true;

  clientId.value = (await getSettings()).spotifyClientId;
  const redirectUri = chrome.identity.getRedirectURL("spotify");
  $("redirectUri").textContent = redirectUri;

  const copyBtn = document.getElementById("copyRedirectUri") as HTMLButtonElement | null;
  copyBtn?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      copyBtn.textContent = "Copied!";
      window.setTimeout(() => { copyBtn.textContent = "Copy"; }, 1500);
    } catch {
      copyBtn.textContent = "Copy failed";
    }
  });

  const pasteBtn = document.getElementById("pasteClientId") as HTMLButtonElement | null;
  pasteBtn?.addEventListener("click", async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        state.textContent = "Clipboard is empty.";
        return;
      }
      clientId.value = text;
      await saveSettings({ spotifyClientId: text });
      delete state.dataset.hint;
      pasteBtn.textContent = "Pasted!";
      state.textContent = "";
      window.setTimeout(() => { pasteBtn.textContent = "Paste"; }, 1500);
    } catch {
      clientId.focus();
      state.dataset.hint = "1";
      state.textContent = "Clipboard blocked — paste with Ctrl+V.";
    }
  });

  async function refresh(): Promise<void> {
    const st = await send<StatusResponse>({ type: "getStatus" });
    if (!st?.settings) return;
    renderSpotifyBadge(st.spotifyConnected);
    $("spotifyDisconnect").hidden = !st.spotifyConnected;
    if (firstRender) {
      box.open = !st.spotifyConnected; // collapsed by default once linked; later toggles are the user's
      firstRender = false;
    }
    if (!state.dataset.busy && !state.dataset.hint) state.textContent = "";
  }

  let t: number | undefined;
  clientId.addEventListener("input", () => {
    if (clientId.value.trim()) delete state.dataset.hint;
    clearTimeout(t);
    t = window.setTimeout(() => void saveSettings({ spotifyClientId: clientId.value.trim() }), 400);
  });

  $("spotifyConnect").addEventListener("click", async () => {
    const id = clientId.value.trim();
    await saveSettings({ spotifyClientId: id });
    if (!id) {
      state.dataset.hint = "1";
      const guide = document.getElementById("spotifyGuide") as HTMLDetailsElement | null;
      if (guide) {
        guide.open = true;
        clientId.focus();
        state.textContent = "Follow the guide below to get your Client ID, then paste it above.";
      } else {
        clientId.focus();
        state.textContent = "Paste your Client ID first (see Settings for the 2-minute guide).";
      }
      return;
    }
    delete state.dataset.hint;
    state.dataset.busy = "1";
    state.textContent = "Opening Spotify…";
    const r = await send<{ ok?: boolean; error?: string }>({ type: "spotifyConnect" });
    delete state.dataset.busy;
    if (r?.ok) {
      const cur = await getSettings();
      await saveSettings({ integrations: { ...cur.integrations, spotifyApi: true } });
      state.textContent = "";
      await refresh();
      box.open = false;
    } else state.textContent = r?.error ?? "Failed";
  });

  $("spotifyDisconnect").addEventListener("click", async () => {
    await send({ type: "spotifyDisconnect" });
    await refresh();
    box.open = true;
  });

  await refresh();
  setInterval(refresh, 4000);
}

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
  $("redirectUri").textContent = chrome.identity.getRedirectURL("spotify");

  async function refresh(): Promise<void> {
    const st = await send<StatusResponse>({ type: "getStatus" });
    if (!st?.settings) return;
    renderSpotifyBadge(st.spotifyConnected);
    $("spotifyDisconnect").hidden = !st.spotifyConnected;
    if (firstRender) {
      box.open = !st.spotifyConnected; // collapsed by default once linked; later toggles are the user's
      firstRender = false;
    }
    if (!state.dataset.busy) state.textContent = "";
  }

  let t: number | undefined;
  clientId.addEventListener("input", () => {
    clearTimeout(t);
    t = window.setTimeout(() => void saveSettings({ spotifyClientId: clientId.value.trim() }), 400);
  });

  $("spotifyConnect").addEventListener("click", async () => {
    await saveSettings({ spotifyClientId: clientId.value.trim() });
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

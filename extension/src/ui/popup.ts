import { send, type StatusResponse } from "../lib/messages.js";
import { getSettings, saveSettings } from "../lib/storage.js";
import { isValidLastfmUsername, lastfmProfileUrl } from "@xma/shared";
import { $, nowPlayingHtml } from "./common.js";
import { initSpotifySection } from "./spotifySection.js";

async function render() {
  const s = await send<StatusResponse>({ type: "getStatus" });
  if (!s || !s.settings) return;
  $("now").replaceChildren(nowPlayingHtml(s.settings.paused ? null : s.active));
  $<HTMLInputElement>("paused").checked = s.settings.paused;
  $<HTMLInputElement>("demoMode").checked = s.settings.demoMode;
  const bits: string[] = [];
  if (!s.settings.xHandle) bits.push("Open x.com (or Settings) to connect your X account.");
  if (s.settings.demoMode) bits.push("Demo mode on – nothing is published.");
  else if (s.backendOk === false) bits.push("Backend offline (" + s.settings.backendUrl + ").");
  else if (s.backendOk) bits.push("Connected to backend.");
  if (s.lastError && !s.lastError.startsWith("Backend")) bits.push(s.lastError);
  $("status").textContent = bits.join(" ");
}

$<HTMLInputElement>("paused").addEventListener("change", async (e) => {
  await saveSettings({ paused: (e.target as HTMLInputElement).checked });
  render();
});
$<HTMLInputElement>("demoMode").addEventListener("change", async (e) => {
  await saveSettings({ demoMode: (e.target as HTMLInputElement).checked });
  render();
});
$("options").addEventListener("click", () => chrome.runtime.openOptionsPage());

render();
setInterval(render, 3000);
void initSpotifySection();

// Last.fm is a profile link only: the username lets people open your last.fm/user/<name> page from your card.
function renderLastfmLink(u: string) {
  const box = $("lastfmLink");
  box.replaceChildren();
  if (!u) return;
  if (isValidLastfmUsername(u)) box.append(Object.assign(document.createElement("a"), { href: lastfmProfileUrl(u), target: "_blank", rel: "noopener", textContent: "last.fm/user/" + u + " ↗" }));
  else box.textContent = "That does not look like a valid Last.fm username.";
}
void getSettings().then((s) => {
  const input = $<HTMLInputElement>("lastfmUsername");
  input.value = s.lastfmUsername;
  renderLastfmLink(s.lastfmUsername);
  let t: number | undefined;
  input.addEventListener("input", () => {
    renderLastfmLink(input.value.trim());
    clearTimeout(t);
    t = window.setTimeout(() => void saveSettings({ lastfmUsername: input.value.trim() }), 400);
  });
});

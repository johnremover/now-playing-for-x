import { send, type StatusResponse } from "../lib/messages.js";
import { saveSettings } from "../lib/storage.js";
import { $, nowPlayingHtml } from "./common.js";

async function render() {
  const s = await send<StatusResponse>({ type: "getStatus" });
  if (!s || !s.settings) return;
  $("now").replaceChildren(nowPlayingHtml(s.settings.paused ? null : s.active));
  $<HTMLInputElement>("paused").checked = s.settings.paused;
  $<HTMLInputElement>("demoMode").checked = s.settings.demoMode;
  const bits: string[] = [];
  if (!s.settings.xHandle) bits.push("Set your X handle in Settings.");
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

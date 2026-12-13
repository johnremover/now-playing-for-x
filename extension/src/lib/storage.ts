import { mergeSettings, type Settings } from "@xma/shared";

export async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get("settings");
  return mergeSettings(settings);
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const cur = await getSettings();
  const next = mergeSettings({
    ...cur,
    ...patch,
    integrations: {
      ...cur.integrations,
      ...(patch.integrations ?? {}),
      localMediaApps: {
        ...cur.integrations.localMediaApps,
        ...(patch.integrations?.localMediaApps ?? {}),
      },
    },
    bioSync: { ...cur.bioSync, ...(patch.bioSync ?? {}) },
  });
  await chrome.storage.local.set({ settings: next });
  return next;
}

export function onSettingsChanged(cb: (s: Settings) => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) cb(mergeSettings(changes.settings.newValue));
  });
}

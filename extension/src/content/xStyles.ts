export type XTheme = "light" | "dim" | "dark";

/** X sets the body background to one of three colours depending on the display setting. */
export function detectTheme(): XTheme {
  const bg = getComputedStyle(document.body).backgroundColor.replace(/\s/g, "");
  if (bg === "rgb(255,255,255)") return "light";
  if (bg === "rgb(21,32,43)") return "dim";
  return "dark";
}

export const STYLES = `
.xma-root { --xma-bg: #000; --xma-pop: #111214; --xma-border: #2b2d31; --xma-text: #f2f3f5; --xma-sub: #b5bac1; --xma-hover: rgba(255,255,255,0.08); --xma-bar: #4e5058; --xma-fill: #fff; --xma-art: #1e1f22;
  font-family: TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: var(--xma-text); }
.xma-root[data-theme="dim"] { --xma-bg: #15202b; --xma-pop: #1a2330; --xma-border: #38444d; --xma-text: #f7f9f9; --xma-sub: #9aa8b5; --xma-hover: rgba(247,249,249,0.08); --xma-bar: #4a5a69; --xma-art: #22303c; }
.xma-root[data-theme="light"] { --xma-bg: #fff; --xma-pop: #ffffff; --xma-border: #cfd9de; --xma-text: #0f1419; --xma-sub: #536471; --xma-hover: rgba(15,20,25,0.06); --xma-bar: #cfd9de; --xma-fill: #0f1419; --xma-art: #eff3f4; }
.xma-root a { color: inherit; text-decoration: none; }
.xma-root button { font: inherit; }

/* feed / timeline avatar badge */
.xma-badge { position: absolute; right: -4px; bottom: -4px; width: 17px; height: 17px; border-radius: 50%; background: #111214; color: #1d9bf0;
  display: grid; place-items: center; border: 2px solid var(--xma-bg, #000); cursor: pointer; z-index: 3; padding: 0; box-sizing: content-box; }
.xma-badge::before { content: ""; position: absolute; inset: -5px; border-radius: 50%; }
.xma-badge svg { position: relative; width: 10px; height: 10px; fill: currentColor; display: block; pointer-events: none; }
.xma-badge:hover { transform: scale(1.1); }

/* profile header indicator (sits between the profile picture and the action buttons) */
.xma-hdr { position: absolute; z-index: 1; display: flex; align-items: center; min-width: 0; box-sizing: border-box; }
.xma-hdr[hidden] { display: none; }
.xma-hdr-btn { display: flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; background: transparent; border: 0; padding: 4px 8px 4px 4px; margin: 0; border-radius: 999px; cursor: pointer; color: var(--xma-sub); font-size: 14px; line-height: 20px; }
.xma-hdr-btn:hover { background: var(--xma-hover); }
.xma-hdr-note { flex: none; width: 20px; height: 20px; display: grid; place-items: center; }
.xma-hdr-note svg { width: 18px; height: 18px; fill: currentColor; display: block; }
.xma-hdr-text { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.xma-hdr-text b { color: var(--xma-text); font-weight: 700; }

/* Discord-style "Listening to ..." card */
.xma-pop { position: fixed; z-index: 2147483000; width: 332px; max-width: calc(100vw - 16px); box-sizing: border-box; background: var(--xma-pop); border: 1px solid var(--xma-border); border-radius: 12px;
  box-shadow: 0 8px 24px rgba(0,0,0,0.4); padding: 12px; }
.xma-pop[data-arrow="bottom"]::after,
.xma-pop[data-arrow="top"]::after { content: ""; position: absolute; left: var(--xma-arrow-x, 50%); width: 10px; height: 10px; box-sizing: border-box; background: var(--xma-pop); pointer-events: none; }
.xma-pop[data-arrow="bottom"]::after { bottom: -5.5px; border-right: 1px solid var(--xma-border); border-bottom: 1px solid var(--xma-border); border-bottom-right-radius: 2px; transform: translateX(-50%) rotate(45deg); }
.xma-pop[data-arrow="top"]::after { top: -5.5px; border-left: 1px solid var(--xma-border); border-top: 1px solid var(--xma-border); border-top-left-radius: 2px; transform: translateX(-50%) rotate(45deg); }
.xma-np-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; min-height: 22px; }
.xma-np-title { display: flex; align-items: center; gap: 7px; min-width: 0; font-size: 12px; font-weight: 700; color: var(--xma-sub); letter-spacing: 0.01em; }
.xma-np-title span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.xma-svc { width: 16px; height: 16px; flex: none; display: block; fill: currentColor; }
.xma-more { background: transparent; border: 0; color: var(--xma-sub); border-radius: 6px; padding: 0 6px; height: 22px; cursor: pointer; font-size: 13px; letter-spacing: 1px; line-height: 22px; }
.xma-more:hover, .xma-more[aria-expanded="true"] { background: var(--xma-hover); color: var(--xma-text); }
.xma-np-body { display: flex; gap: 12px; align-items: center; }
.xma-art { width: 64px; height: 64px; border-radius: 8px; object-fit: cover; flex: none; display: block; background: var(--xma-art); }
.xma-art-fallback { display: grid; place-items: center; color: #1d9bf0; }
.xma-art-fallback svg { width: 28px; height: 28px; fill: currentColor; }
a.xma-art-link { display: block; flex: none; border-radius: 8px; }
.xma-np-meta { min-width: 0; flex: 1; }
.xma-np-track { display: block; font-size: 15px; font-weight: 700; line-height: 20px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--xma-text); }
a.xma-np-track:hover { text-decoration: underline; }
.xma-np-artist { font-size: 13px; line-height: 18px; color: var(--xma-sub); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.xma-prog { display: flex; align-items: center; gap: 8px; margin-top: 8px; font: 11px/12px ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; font-variant-numeric: tabular-nums; color: var(--xma-sub); }
.xma-bar { flex: 1; height: 4px; border-radius: 2px; background: var(--xma-bar); overflow: hidden; }
.xma-fill { height: 100%; width: 0; border-radius: 2px; background: var(--xma-fill); }
.xma-empty { font-size: 13px; color: var(--xma-sub); padding: 2px 0 4px; }

.xma-menu { margin-top: 10px; padding-top: 6px; border-top: 1px solid var(--xma-border); }
.xma-menu[hidden] { display: none; }
.xma-menu-item { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 6px 8px; margin: 0 -8px; border-radius: 6px; font-size: 13px; color: var(--xma-text); cursor: pointer; }
.xma-menu-item:hover { background: var(--xma-hover); }
.xma-menu-item small { color: var(--xma-sub); flex: none; }
.xma-menu-item span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.xma-menu-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--xma-sub); padding: 8px 0 2px; }
.xma-menu-note { font-size: 12px; color: var(--xma-sub); padding: 4px 0; }
`;

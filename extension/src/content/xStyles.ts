export type XTheme = "light" | "dim" | "dark";

/** X sets the body background to one of three colours depending on the display setting. */
export function detectTheme(): XTheme {
  const bg = getComputedStyle(document.body).backgroundColor.replace(/\s/g, "");
  if (bg === "rgb(255,255,255)") return "light";
  if (bg === "rgb(21,32,43)") return "dim";
  return "dark";
}

export const STYLES = `
.xma-root { --xma-bg: #000; --xma-card: #16181c; --xma-border: #2f3336; --xma-text: #e7e9ea; --xma-sub: #71767b; --xma-hover: rgba(239,243,244,0.06);
  font-family: TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: var(--xma-text); }
.xma-root[data-theme="dim"] { --xma-bg: #15202b; --xma-card: #1e2732; --xma-border: #38444d; --xma-text: #f7f9f9; --xma-sub: #8b98a5; --xma-hover: rgba(247,249,249,0.06); }
.xma-root[data-theme="light"] { --xma-bg: #fff; --xma-card: #f7f9f9; --xma-border: #eff3f4; --xma-text: #0f1419; --xma-sub: #536471; --xma-hover: rgba(15,20,25,0.04); }
.xma-root a { color: inherit; text-decoration: none; }
.xma-root a:hover { text-decoration: underline; }

.xma-card { margin: 12px 0 4px; border: 1px solid var(--xma-border); border-radius: 16px; background: var(--xma-card); overflow: hidden; }
.xma-card-head { display: flex; align-items: center; gap: 8px; padding: 10px 14px 0; font-size: 13px; color: var(--xma-sub); font-weight: 700; }
.xma-card-body { display: flex; gap: 12px; padding: 10px 14px 12px; align-items: center; }
.xma-art { width: 64px; height: 64px; border-radius: 8px; object-fit: cover; flex: none; background: linear-gradient(135deg, #1d9bf0, #8b5cf6); display: grid; place-items: center; color: #fff; font-size: 26px; }
.xma-meta { min-width: 0; flex: 1; }
.xma-title { font-weight: 700; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
.xma-artist { color: var(--xma-sub); font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.xma-row { display: flex; align-items: center; gap: 8px; margin-top: 6px; flex-wrap: wrap; }
.xma-source { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 999px; color: #fff; }
.xma-progress { height: 3px; border-radius: 3px; background: var(--xma-border); margin-top: 8px; overflow: hidden; }
.xma-progress > div { height: 100%; background: #1d9bf0; transition: width 1s linear; }
.xma-eq { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; }
.xma-eq i { width: 3px; background: #1db954; border-radius: 1px; animation: xma-eq 0.9s ease-in-out infinite; }
.xma-eq i:nth-child(2) { animation-delay: -0.3s; } .xma-eq i:nth-child(3) { animation-delay: -0.6s; } .xma-eq i:nth-child(4) { animation-delay: -0.15s; }
.xma-eq.paused i { animation: none; height: 3px; }
@keyframes xma-eq { 0%,100% { height: 3px; } 50% { height: 12px; } }
.xma-history { border-top: 1px solid var(--xma-border); padding: 8px 14px 10px; }
.xma-history-title { display: flex; justify-content: space-between; font-size: 13px; color: var(--xma-sub); font-weight: 700; margin-bottom: 4px; }
.xma-history-item { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; padding: 3px 0; }
.xma-history-item span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.xma-history-item span:last-child { color: var(--xma-sub); flex: none; }
.xma-link { color: #1d9bf0 !important; font-weight: 600; font-size: 13px; }
.xma-demo { font-size: 11px; padding: 1px 6px; border-radius: 4px; background: #8b5cf6; color: #fff; font-weight: 700; }

.xma-badge { position: absolute; right: -3px; bottom: -3px; width: 18px; height: 18px; border-radius: 50%; background: #1db954; color: #fff;
  display: grid; place-items: center; border: 2px solid var(--xma-bg, #000); cursor: pointer; z-index: 2; padding: 0; box-sizing: content-box;
  box-shadow: 0 0 0 0 rgba(29,185,84,0.6); animation: xma-pulse 2.4s ease-out infinite; }
.xma-badge svg { width: 11px; height: 11px; fill: currentColor; }
.xma-badge:hover { transform: scale(1.12); }
@keyframes xma-pulse { 0% { box-shadow: 0 0 0 0 rgba(29,185,84,0.55); } 70%,100% { box-shadow: 0 0 0 6px rgba(29,185,84,0); } }

.xma-pop { position: fixed; z-index: 2147483000; width: 300px; background: var(--xma-bg); border: 1px solid var(--xma-border); border-radius: 16px;
  box-shadow: 0 8px 28px rgba(0,0,0,0.35); padding: 12px; }
.xma-pop .xma-card-body { padding: 0; }
.xma-pop .xma-art { width: 56px; height: 56px; }
.xma-pop-foot { display: flex; gap: 12px; margin-top: 10px; font-size: 13px; }
`;

export const NOTE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/></svg>';

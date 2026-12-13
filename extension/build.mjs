// Builds the unpacked Manifest V3 extension into ./dist using Vite (one IIFE bundle per entry,
// because MV3 content scripts cannot be ES modules).
import { build } from "vite";
import { cp, mkdir, readFile, rm, access } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, "dist");

const entries = {
  background: "src/background.ts",
  "content-x": "src/content/x.ts",
  "content-player": "src/content/player.ts",
  "content-main": "src/content/main-world.ts",
  popup: "src/ui/popup.ts",
  options: "src/ui/options.ts",
};

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

for (const [name, entry] of Object.entries(entries)) {
  await build({
    configFile: false,
    root: here,
    publicDir: false,
    logLevel: "warn",
    build: {
      outDir: dist,
      emptyOutDir: false,
      target: "chrome111",
      minify: false,
      sourcemap: false,
      reportCompressedSize: false,
      lib: { entry: resolve(here, entry), formats: ["iife"], name: "XMA_" + name.replace(/-/g, "_"), fileName: () => name + ".js" },
    },
  });
  console.log("  built " + name + ".js");
}

await cp(resolve(here, "public"), dist, { recursive: true });

// ---- verify every file the manifest references exists ----
const manifest = JSON.parse(await readFile(resolve(dist, "manifest.json"), "utf8"));
const refs = [
  manifest.background.service_worker,
  manifest.action.default_popup,
  manifest.options_ui.page,
  ...Object.values(manifest.icons),
  ...manifest.content_scripts.flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])]),
];
for (const r of refs) await access(resolve(dist, r));
console.log("Extension built: " + dist + " (" + refs.length + " manifest references verified)");

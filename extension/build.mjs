// Builds the unpacked Manifest V3 extension into ./dist using Vite (one IIFE bundle per entry,
// because MV3 content scripts cannot be ES modules).
import { build } from "vite";
import { cp, mkdir, readFile, rm, writeFile, access } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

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

// ---- icons (generated so the repo has no binary assets) ----
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function icon(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const s = size / 128;
  const inNote = (x, y) => {
    const head = (cx, cy) => ((x - cx) ** 2) / (15 * s) ** 2 + ((y - cy) ** 2) / (11 * s) ** 2 <= 1;
    const stem = (sx) => x >= sx && x <= sx + 7 * s && y >= 34 * s && y <= 88 * s;
    const beam = x >= 50 * s && x <= 95 * s && y >= 30 * s - (x - 50 * s) * 0.22 && y <= 44 * s - (x - 50 * s) * 0.22;
    return head(43 * s, 90 * s) || head(88 * s, 80 * s) || stem(51 * s) || stem(96 * s) || (beam && x <= 103 * s);
  };
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const i = y * (size * 4 + 1) + 1 + x * 4;
      const r = 26 * s, dx = Math.max(r - x, 0, x - (size - 1 - r)), dy = Math.max(r - y, 0, y - (size - 1 - r));
      const inside = dx * dx + dy * dy <= r * r;
      const t = (x + y) / (2 * size);
      let px = [Math.round(29 + t * (139 - 29)), Math.round(155 + t * (92 - 155)), Math.round(240 + t * (246 - 240)), inside ? 255 : 0];
      if (inside && inNote(x, y)) px = [255, 255, 255, 255];
      raw.set(px, i);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
await mkdir(resolve(dist, "icons"), { recursive: true });
for (const size of [16, 32, 48, 128]) await writeFile(resolve(dist, "icons", "icon" + size + ".png"), icon(size));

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

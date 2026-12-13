import { resolve } from "node:path";
import { createApp } from "./app.js";
import { PresenceStore } from "./presenceStore.js";
import { UserStore } from "./userStore.js";
import { LastfmProxy } from "./lastfmProxy.js";

const port = Number(process.env.PORT) || 8787;
const host = process.env.HOST || "127.0.0.1";
const dataDir = resolve(process.env.DATA_DIR || "./data");
const ttl = (Number(process.env.PRESENCE_TTL_SECONDS) || 90) * 1000;
const origins = process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()) : "*";

const presence = new PresenceStore(Date.now, ttl);
const users = new UserStore(resolve(dataDir, "settings.json"));
const lastfm = new LastfmProxy(process.env.LASTFM_API_KEY || undefined);
const app = createApp({ presence, users, lastfm, allowedOrigins: origins });

const sweeper = setInterval(() => presence.sweep(), 15_000);
sweeper.unref();

const server = app.createServer();
server.listen(port, host, () => {
  console.log("X Music Activity backend listening on http://" + host + ":" + port);
  console.log("  data: " + dataDir);
  console.log("  Last.fm proxy: " + (lastfm.configured ? "enabled" : "disabled (set LASTFM_API_KEY)"));
});

const shutdown = () => {
  users.flush();
  server.close(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { normalizeHandle, type PublicUserProfile } from "@xma/shared";

interface StoredUser {
  handle: string;
  lastfmUsername?: string;
  /** sha256 of the client's write token (claim-on-first-use). */
  tokenHash: string;
  createdAt: number;
  updatedAt: number;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Persistent user settings in a JSON file. Pass path=null for memory-only (tests). */
export class UserStore {
  private users = new Map<string, StoredUser>();
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(private path: string | null) {
    if (path) {
      try {
        const data = JSON.parse(readFileSync(path, "utf8")) as { users?: StoredUser[] };
        for (const u of data.users ?? []) this.users.set(u.handle, u);
      } catch {
        /* first run */
      }
    }
  }

  static newToken(): string {
    return randomBytes(24).toString("base64url");
  }

  /**
   * Verify (or claim) a handle with a write token. The first client to write a handle claims it;
   * later writes must present the same token.
   */
  authorize(handle: string, token: string | undefined): "ok" | "claimed" | "forbidden" {
    const h = normalizeHandle(handle);
    if (!h || !token || token.length < 16) return "forbidden";
    const u = this.users.get(h);
    const hash = sha(token);
    if (!u) {
      const now = Date.now();
      this.users.set(h, { handle: h, tokenHash: hash, createdAt: now, updatedAt: now });
      this.scheduleSave();
      return "claimed";
    }
    const a = Buffer.from(u.tokenHash, "hex");
    const b = Buffer.from(hash, "hex");
    return a.length === b.length && timingSafeEqual(a, b) ? "ok" : "forbidden";
  }

  getPublic(handle: string): PublicUserProfile | null {
    const u = this.users.get(normalizeHandle(handle));
    if (!u) return null;
    return u.lastfmUsername ? { handle: u.handle, lastfmUsername: u.lastfmUsername } : { handle: u.handle };
  }

  update(handle: string, patch: { lastfmUsername?: string | null }): PublicUserProfile {
    const h = normalizeHandle(handle);
    const u = this.users.get(h);
    if (!u) throw new Error("unknown user");
    if (patch.lastfmUsername !== undefined) {
      if (patch.lastfmUsername) u.lastfmUsername = patch.lastfmUsername;
      else delete u.lastfmUsername;
    }
    u.updatedAt = Date.now();
    this.scheduleSave();
    return this.getPublic(h)!;
  }

  private scheduleSave(): void {
    if (!this.path || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 250);
  }

  flush(): void {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = this.path + ".tmp";
    writeFileSync(tmp, JSON.stringify({ users: [...this.users.values()] }, null, 2));
    renameSync(tmp, this.path);
  }
}

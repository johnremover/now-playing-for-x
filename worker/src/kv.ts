/** The small slice of Cloudflare's KVNamespace this worker uses (keeps the worker free of @cloudflare/workers-types). */
export interface KVListResult {
  keys: { name: string; expiration?: number }[];
  list_complete: boolean;
  cursor?: string;
}

export interface KV {
  get<T = unknown>(key: string, type: "json"): Promise<T | null>;
  get<T = unknown>(keys: string[], type: "json"): Promise<Map<string, T | null>>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list?(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<KVListResult>;
}

export interface Env {
  PRESENCE_KV: KV;
  PRESENCE_TTL_SECONDS?: string;
  ALLOWED_ORIGINS?: string;
  ADMIN_TOKEN?: string;
}

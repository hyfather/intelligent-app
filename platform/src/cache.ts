import { createHash } from "node:crypto";
import type { DB } from "./db.ts";
import type { HttpResponse } from "./types.ts";

// The gateway's response cache, shared by all clients, for responses the agent
// marked cache: "public". nginx caches the same responses at the edge (it
// honours the Cache-Control header we emit); this layer still matters because
// nginx's cache is per-URL and cold after a restart, and the worker fills it
// even when the original caller has gone away.

export function cacheKey(method: string, path: string, query: Record<string, string>): string {
  const q = Object.keys(query)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k])}`)
    .join("&");
  return createHash("sha256").update(`${method === "HEAD" ? "GET" : method} ${path}?${q}`).digest("hex");
}

export function cacheGet(db: DB, key: string): { response: HttpResponse; age_s: number } | null {
  const row = db.prepare("SELECT response, expires_at FROM cache WHERE key = ?").get(key) as
    | { response: string; expires_at: number }
    | undefined;
  if (!row || row.expires_at <= Date.now()) return null;
  const response = JSON.parse(row.response) as HttpResponse & { stored_at?: number };
  return { response, age_s: Math.floor((Date.now() - (response.stored_at ?? Date.now())) / 1000) };
}

export function cachePut(db: DB, key: string, response: HttpResponse, ttlS: number): void {
  if (ttlS <= 0) return;
  db.prepare(
    "INSERT INTO cache (key, response, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET response = excluded.response, expires_at = excluded.expires_at",
  ).run(key, JSON.stringify({ ...response, stored_at: Date.now() }), Date.now() + ttlS * 1000);
}

export function cacheInvalidateAll(db: DB): void {
  db.exec("DELETE FROM cache");
}

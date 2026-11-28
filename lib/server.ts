import "server-only";
import { createHash } from "node:crypto";
import path from "node:path";
import type { KeyObject } from "node:crypto";
import { loadPublicKey } from "@/shared/sign";
import { BlobStore, FsStore, type ObjectStore } from "@/shared/store";

// Everything the Vercel app is allowed to hold. Note what is NOT here: no state credentials,
// no signing key, no X bearer token, no gift card code.

let drop: ObjectStore | null = null;
let views: ObjectStore | null = null;
let pub: KeyObject | null = null;

// Local development only: STORAGE=fs reads .data/drop and .data/views.
const useFs = () => process.env.STORAGE === "fs" && process.env.NODE_ENV !== "production";

export function dropStore(): ObjectStore {
  if (!drop) {
    if (useFs()) drop = new FsStore(path.join(process.cwd(), ".data", "drop"));
    else {
      // Connecting the store in the Vercel dashboard with prefix DROP creates DROP_READ_WRITE_TOKEN.
      const t = process.env.DROP_BLOB_TOKEN ?? process.env.DROP_READ_WRITE_TOKEN;
      if (!t) throw new Error("DROP_BLOB_TOKEN missing");
      drop = new BlobStore(t);
    }
  }
  return drop;
}

/** Read-only by convention: the app only ever calls get() on it. */
export function viewsReader(): Pick<ObjectStore, "get"> {
  if (!views) {
    if (useFs()) views = new FsStore(path.join(process.cwd(), ".data", "views"));
    else {
      // Connecting the store with prefix VIEWS creates VIEWS_READ_WRITE_TOKEN. The app only calls get() with it.
      const t = process.env.VIEWS_BLOB_READ ?? process.env.VIEWS_READ_WRITE_TOKEN;
      if (!t) throw new Error("VIEWS_BLOB_READ missing");
      views = new BlobStore(t);
    }
  }
  return { get: (p) => views!.get(p) };
}

export function viewsPublicKey(): KeyObject {
  if (!pub) {
    const k = process.env.VIEWS_PUBLIC_KEY;
    if (!k) throw new Error("VIEWS_PUBLIC_KEY missing");
    pub = loadPublicKey(k);
  }
  return pub;
}

export function clientHash(h: Headers): string {
  const ip = (h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? "").split(",")[0].trim();
  const ua = (h.get("user-agent") ?? "").slice(0, 300);
  const salt = process.env.CLIENT_HASH_SALT ?? "dev-salt";
  return createHash("sha256").update(`${salt}\n${ip}\n${ua}`).digest("hex").slice(0, 32);
}

export const inboxWritesOn = () => (process.env.INBOX_WRITES ?? "on").toLowerCase() !== "off";

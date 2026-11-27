import { promises as fs } from "node:fs";
import path from "node:path";

// One small interface over a Blob store, with a filesystem version for tests and local dev.
export interface ObjectStore {
  list(prefix: string): Promise<{ path: string; size: number }[]>;
  get(path: string): Promise<string | null>;
  put(path: string, body: string): Promise<void>;
  del(path: string): Promise<void>;
}

export class FsStore implements ObjectStore {
  constructor(private root: string) {}

  private abs(p: string): string {
    const full = path.resolve(this.root, p);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error("path escapes store root");
    return full;
  }

  async list(prefix: string) {
    const out: { path: string; size: number }[] = [];
    const walk = async (dir: string) => {
      let entries: import("node:fs").Dirent[];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else {
          const rel = path.relative(this.root, full).split(path.sep).join("/");
          if (rel.startsWith(prefix)) out.push({ path: rel, size: (await fs.stat(full)).size });
        }
      }
    };
    await walk(this.root);
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  async get(p: string) {
    try {
      return await fs.readFile(this.abs(p), "utf8");
    } catch {
      return null;
    }
  }

  async put(p: string, body: string) {
    const full = this.abs(p);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, body);
  }

  async del(p: string) {
    await fs.rm(this.abs(p), { force: true });
  }
}

export class BlobStore implements ObjectStore {
  constructor(private token: string) {}

  async list(prefix: string) {
    const { list } = await import("@vercel/blob");
    const out: { path: string; size: number }[] = [];
    let cursor: string | undefined;
    do {
      const res = await list({ prefix, cursor, token: this.token, limit: 1000 });
      for (const b of res.blobs) out.push({ path: b.pathname, size: b.size });
      cursor = res.hasMore ? res.cursor : undefined;
    } while (cursor);
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  async get(p: string) {
    const { get } = await import("@vercel/blob");
    const res = await get(p, { access: "private", token: this.token, useCache: false });
    if (!res || res.statusCode !== 200) return null;
    return await new Response(res.stream).text();
  }

  async put(p: string, body: string) {
    const { put } = await import("@vercel/blob");
    await put(p, body, {
      access: "private",
      token: this.token,
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
    });
  }

  async del(p: string) {
    const { del } = await import("@vercel/blob");
    await del(p, { token: this.token });
  }
}

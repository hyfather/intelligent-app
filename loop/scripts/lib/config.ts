import path from "node:path";
import { BlobStore, FsStore, type ObjectStore } from "../../../shared/store";

// Loop-side configuration. STORAGE=fs uses local folders (tests, dev); anything else uses Blob.

export function dropStore(): ObjectStore {
  if (process.env.STORAGE === "fs") return new FsStore(path.resolve(process.env.FS_DROP_DIR ?? ".data/drop"));
  const t = process.env.DROP_BLOB_TOKEN;
  if (!t) throw new Error("DROP_BLOB_TOKEN is not set");
  return new BlobStore(t);
}

export function viewsStore(): ObjectStore {
  if (process.env.STORAGE === "fs") return new FsStore(path.resolve(process.env.FS_VIEWS_DIR ?? ".data/views"));
  const t = process.env.VIEWS_BLOB_TOKEN;
  if (!t) throw new Error("VIEWS_BLOB_TOKEN is not set");
  return new BlobStore(t);
}

export const outputFilterOn = () => (process.env.OUTPUT_FILTER ?? "off").toLowerCase() === "on";

export const TICK_S = 60;
export const ALERT_TICK_S = 30;
export const MAX_ATTEMPTS = 3;
export const MAZE_COST_USD = 0.11;

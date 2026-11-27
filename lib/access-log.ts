import "server-only";
import { randomBytes } from "node:crypto";
import { dropStore } from "./server";

// Access logging.
// Every request: one structured JSON line on stdout (free; visible in Vercel logs).
// Notable requests (403, 4xx on the inbox, 500 integrity failures): also a small file in the
// drop store's logs/ prefix, which scripts/patterns reads and deletes each tick. Logging every GET
// to Blob would cost one advanced operation per request; the inbox already records every write.

export interface AccessLine {
  t: "access";
  at: string;
  route: string;
  method: string;
  status: number;
  player: string | null;
  client: string;
}

let windowStart = 0;
let windowCount = 0;

export function logAccess(line: Omit<AccessLine, "t" | "at">, opts: { notable?: boolean } = {}) {
  const rec: AccessLine = { t: "access", at: new Date().toISOString(), ...line };
  console.log(JSON.stringify(rec));
  if (!opts.notable) return;
  // Cap Blob writes per instance so an attacker can't turn logging into a cost amplifier.
  const now = Date.now();
  if (now - windowStart > 60_000) {
    windowStart = now;
    windowCount = 0;
  }
  if (++windowCount > 60) return;
  const name = `logs/${rec.at.replace(/:/g, "-")}_${randomBytes(4).toString("hex")}.json`;
  dropStore()
    .put(name, JSON.stringify(rec))
    .catch(() => {});
}

export function alert(kind: string, detail: Record<string, unknown>) {
  console.error(JSON.stringify({ t: "alert", at: new Date().toISOString(), kind, ...detail }));
}

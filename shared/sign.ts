import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { canonicalJson } from "./canonical";
import type { ViewEnvelope, ViewKind } from "./types";

// Keys travel as base64 DER: pkcs8 for the private key (loop only), spki for the public key (Vercel).

export function loadPublicKey(b64: string): KeyObject {
  return createPublicKey({ key: Buffer.from(b64, "base64"), format: "der", type: "spki" });
}

export function loadPrivateKey(b64: string): KeyObject {
  return createPrivateKey({ key: Buffer.from(b64, "base64"), format: "der", type: "pkcs8" });
}

function payloadOf(env: Omit<ViewEnvelope, "sig">): Buffer {
  const { v, kind, player, run, written_at, data } = env;
  return Buffer.from(canonicalJson({ v, kind, player, run, written_at, data }), "utf8");
}

export function signView<D>(
  key: KeyObject,
  env: Omit<ViewEnvelope<D>, "sig">,
): ViewEnvelope<D> {
  const sig = sign(null, payloadOf(env), key).toString("base64");
  return { ...env, sig };
}

export class ViewIntegrityError extends Error {
  constructor(public reason: string) {
    super(`view integrity: ${reason}`);
  }
}

/**
 * Verify a raw view file. Throws ViewIntegrityError on anything unexpected.
 * There is no fallback: an unsigned or badly signed view must never be served.
 */
export function verifyView<D>(
  key: KeyObject,
  raw: string,
  expect: { kind: ViewKind; player: string },
): ViewEnvelope<D> {
  let env: ViewEnvelope<D>;
  try {
    env = JSON.parse(raw);
  } catch {
    throw new ViewIntegrityError("malformed_json");
  }
  if (!env || typeof env !== "object" || env.v !== 1) throw new ViewIntegrityError("bad_envelope");
  if (typeof env.sig !== "string" || env.sig.length < 80) throw new ViewIntegrityError("missing_signature");
  const allowed = new Set(["v", "kind", "player", "run", "written_at", "data", "sig"]);
  for (const k of Object.keys(env)) if (!allowed.has(k)) throw new ViewIntegrityError("extra_field");
  let ok = false;
  try {
    ok = verify(null, payloadOf(env), key, Buffer.from(env.sig, "base64"));
  } catch {
    ok = false;
  }
  if (!ok) throw new ViewIntegrityError("bad_signature");
  // A valid signature on the wrong file (e.g. another player's view copied here) is still refused.
  if (env.kind !== expect.kind) throw new ViewIntegrityError("kind_mismatch");
  if (env.player !== expect.player) throw new ViewIntegrityError("player_mismatch");
  return env;
}

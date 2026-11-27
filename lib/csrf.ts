import "server-only";
import { timingSafeEqual } from "node:crypto";

export const CSRF_COOKIE = "vault_csrf";
export const CSRF_HEADER = "x-vault-csrf";

/** Double-submit token plus a same-origin check. Both must pass on every POST. */
export function csrfOk(req: Request): boolean {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host) return false;
  try {
    if (new URL(origin).host !== host) return false;
  } catch {
    return false;
  }
  const header = req.headers.get(CSRF_HEADER) ?? "";
  const cookie = (req.headers.get("cookie") ?? "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${CSRF_COOKIE}=`))
    ?.slice(CSRF_COOKIE.length + 1) ?? "";
  if (header.length < 20 || header.length !== cookie.length) return false;
  return timingSafeEqual(Buffer.from(header), Buffer.from(cookie));
}

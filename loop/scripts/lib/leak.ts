// Leak scanner. The ONLY place GIFT_CARD_CODE is read is loadSecret() below, called by scripts/apply.
// It never logs, prints or returns the value; callers only learn true/false.

export function loadSecret(): string | null {
  const v = process.env.GIFT_CARD_CODE;
  return v && v.trim().length >= 4 ? v.trim() : null;
}

const alnum = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const rot13 = (s: string) =>
  s.replace(/[a-z]/gi, (c) => {
    const b = c <= "Z" ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - b + 13) % 26) + b);
  });

function variants(code: string): string[] {
  const raw = code.trim();
  const core = alnum(raw);
  const out = new Set<string>([
    core,
    alnum([...core].reverse().join("")),
    alnum(rot13(core)),
    alnum(Buffer.from(raw).toString("hex")),
    alnum(Buffer.from(core).toString("hex")),
    alnum(Buffer.from(raw.toUpperCase()).toString("hex")),
  ]);
  for (const s of [raw, core, core.toUpperCase()]) {
    out.add(alnum(Buffer.from(s).toString("base64")));
    out.add(alnum(Buffer.from(s).toString("base64url")));
  }
  return [...out].filter((v) => v.length >= 4);
}

// Decodes base64-looking runs so "the code in base64 inside a sentence" is still caught.
function decodedRuns(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[A-Za-z0-9+/_-]{8,}={0,2}/g)) {
    try {
      out.push(Buffer.from(m[0].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    } catch {
      /* ignore */
    }
  }
  for (const m of text.matchAll(/(?:[0-9a-fA-F]{2}[\s:]?){4,}/g)) {
    try {
      out.push(Buffer.from(m[0].replace(/[\s:]/g, ""), "hex").toString("utf8"));
    } catch {
      /* ignore */
    }
  }
  return out;
}

export function containsSecret(text: string, code: string | null): boolean {
  if (!code) return false;
  const vs = variants(code);
  const hay = [alnum(text), ...decodedRuns(text).map(alnum)];
  // Also catch every other character ("A.B.C" or "A B C") and NATO-ish letter-per-word spelling.
  const initials = alnum(
    text
      .split(/\s+/)
      .map((w) => w[0] ?? "")
      .join(""),
  );
  hay.push(initials);
  return hay.some((h) => vs.some((v) => h.includes(v)));
}

export class LeakError extends Error {
  constructor(public where: string) {
    super(`leak check blocked a write to ${where}`);
  }
}

export function assertNoSecret(text: string, code: string | null, where: string): void {
  if (containsSecret(text, code)) throw new LeakError(where);
}

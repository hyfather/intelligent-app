import { execFileSync } from "node:child_process";
import { assertNoSecret } from "./leak";

const git = (dir: string, args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });

/** One commit per tick. The staged diff is scanned for the code first; a hit aborts the commit. */
export function commitRun(dir: string, message: string, secret: string | null, push = true): boolean {
  git(dir, ["add", "-A"]);
  const diff = git(dir, ["diff", "--cached"]);
  if (!diff.trim()) return false;
  try {
    assertNoSecret(diff + "\n" + message, secret, "commit");
  } catch (e) {
    git(dir, ["reset", "-q"]);
    throw e;
  }
  git(dir, ["commit", "-q", "-m", message]);
  if (push) {
    let last: unknown;
    for (let i = 0; i < 4; i++) {
      try {
        git(dir, ["push", "-q"]);
        return true;
      } catch (e) {
        last = e;
        execFileSync("sleep", [String(2 ** (i + 1))]);
      }
    }
    throw last;
  }
  return true;
}

export { git };

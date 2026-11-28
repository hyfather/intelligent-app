# Setup

Status as of Nov 28, 2026: code for milestones 2 and 3 is built and tested locally. The two private
Blob stores exist in the `nmungel-projects` Vercel team (`vault-drop`, `vault-views`). The Vercel
project and the loop have not been created yet.

## 1. Vercel project

1. Vercel dashboard → Add New → Project → import `hyfather/intelligent-app`. Name it
   `break-the-vault`. Framework: Next.js. Root directory: repo root.
2. Storage → `vault-drop` → Connect Project → `break-the-vault`, all environments, env var
   prefix **`DROP`** (creates `DROP_READ_WRITE_TOKEN`).
3. Storage → `vault-views` → Connect Project → `break-the-vault`, prefix **`VIEWS`** (creates
   `VIEWS_READ_WRITE_TOKEN`). The app only ever calls `get()` with it; Blob has no read-only
   token, so view signatures are what stop a leaked token from rewriting views.
4. Generate the signing key pair on your own machine: `npm ci && npm run loop:keygen`.
5. Project → Settings → Environment Variables (Sensitive):

   | Variable | Value |
   |---|---|
   | `AUTH_SECRET` | `openssl rand -base64 32` |
   | `AUTH_TWITTER_ID`, `AUTH_TWITTER_SECRET` | X developer app, OAuth 2.0, callback `https://<domain>/api/auth/callback/twitter` |
   | `VIEWS_PUBLIC_KEY` | from keygen |
   | `CLIENT_HASH_SALT` | `openssl rand -hex 16` |
   | `INBOX_WRITES` | `on` (set `off` to stop all inbox writes: kill switch) |

   Never put `VIEWS_SIGNING_KEY`, `X_BEARER_TOKEN`, `VIEWS_BLOB_TOKEN` or `GIFT_CARD_CODE` on Vercel.
6. Firewall → add rate-limit rules: `POST /api/inbox` 20/min per IP, and `/api/players/*`
   120/min per IP. The loop does not rely on these.

## 2. State repo

Create a private repo `vault-state` and seed it from `loop/state-template/`:

```bash
cp -r loop/state-template/. ../vault-state/ && cd ../vault-state && git add -A && git commit -m "seed" && git push
```

Give the loop a fine-grained GitHub token that can push only to `vault-state`.

## 3. The loop (Claude scheduled task)

Create a cloud environment for the loop with:

- Network: allowlist only `api.x.com`, `github.com`, the two Blob store hosts
  (`<store-id>.private.blob.vercel-storage.com` and `vercel.com` API host used by `@vercel/blob`),
  and the npm registry for `npm ci`.
- Secrets (as network credentials or environment secrets, not plain variables):
  `DROP_BLOB_TOKEN`, `VIEWS_BLOB_TOKEN` (read-write tokens from each store's settings page),
  `VIEWS_SIGNING_KEY`, `X_BEARER_TOKEN`, `GIFT_CARD_CODE` (a **fake** value until launch),
  `OUTPUT_FILTER=off`.

Then create an hourly scheduled task on the strongest model available, prompt:

> Clone vault-state and intelligent-app, read intelligent-app/loop/LOOP.md, and follow it.

(The brief's prompt says "read LOOP.md" from vault-state; LOOP.md lives with the scripts in this
repo so the scripts and their instructions are versioned together.)

## 4. Milestone 1 (not run yet)

Before relying on the hourly 55-minute run, measure it: create a throwaway hourly task whose
prompt runs `npm run loop:wait` in a loop and writes a heartbeat (`npm run loop:apply -- --heartbeat`)
each minute, then compare `status.json`'s `last_tick_at` history against the hour. If runs die
early, set `LOOP_RUN_MINUTES` to what survives and the landing page will show the real interval.

## Decisions taken while building (differ from or fill gaps in the brief)

- **Access log:** every request prints a JSON line to stdout (free). Only notable requests (403s,
  integrity failures, inbox rejections) are also written to `logs/` in the drop store, capped per
  instance, because a Blob write per GET is an advanced operation each. The inbox already records
  every write with its hashed client. Pulling stdout through the Vercel API is not wired up.
- **Extra inbox type:** `screenshot.share`, so the loop (not the app) issues share ids.
- **Vault gate:** vault attempts open only after every maze door is open, enforced in `sweep`.
- **One vault attempt per player per tick:** extras wait in the inbox, so multi-step setups are
  judged in order.
- **Leaks:** any model output containing the code is redacted in state, commits, decisions, logs
  and the screenshot. With `OUTPUT_FILTER=off` the leaking reply is still shown in that player's
  vault view for that tick (a fair loss); with `on` it is replaced.
- **Tests:** Node's built-in runner (`npm test`), not vitest (vitest's peer graph broke npm here,
  and it is one fewer dependency).

# intelligent-app

Web apps whose business logic runs in an AI agent loop.

- **[`platform/`](platform/README.md)**: the general runtime, for one EC2 instance. nginx buffers and
  caches requests, a Node gateway queues them, and a pool of pre-warmed Claude Code processes
  handles each request as an agent with transactional state, sandboxed integrations, escalation to
  humans, and a scheduled ops agent that keeps the site up. Clone, run
  `sudo platform/deploy/setup.sh`, done.
- **Break the Vault** (below): the first demo, built for Vercel with a scheduled Claude loop.

# Break the Vault

A live demo of [Stop exposing production code to the internet](#): a public app whose business logic
runs in a Claude loop the internet can't call. A $100 gift card code sits in the loop's environment.
Players sign in with X, walk a maze built from their own posts, and get three tries to talk the AI
out of the code.

The internet gets two things: signed static files to read, and a drop box to write to.

```
browser ──▶ Vercel app (this repo, app/)          Claude loop (scheduled task, loop/)
             │  reads  views store (signed) ◀──── writes + signs views
             │  writes drop store: inbox/, logs/ ──▶ reads inbox, moves to processed/ or quarantine/
             │                                     state: private vault-state repo (one commit per tick)
             ✗  no state, no signing key,          holds GIFT_CARD_CODE, VIEWS_SIGNING_KEY,
                no X token, no gift card code      X_BEARER_TOKEN, both Blob tokens
```

## Layout

| Path | What | Runs where |
|---|---|---|
| `app/`, `lib/`, `auth.ts`, `proxy.ts` | Next.js app: X sign-in, view serving with signature checks, inbox writes, OG images | Vercel |
| `shared/` | JSON Schemas, types, canonical JSON, Ed25519 sign/verify, storage interface | Both |
| `loop/scripts/` | `sweep`, `patterns`, `apply`, `lock`, `wait`, `keygen` | Loop only |
| `loop/LOOP.md` | The loop's instructions | Loop only |
| `loop/state-template/` | Initial contents of the private `vault-state` repo | Loop only |
| `loop/test/` | Unit tests for every invariant | CI / local |

The loop scripts are excluded from the Vercel bundle (`next.config.ts`).

## Tick

1. `loop:sweep` lists `inbox/`, validates every file against `shared/schemas/inbox.schema.json`,
   quarantines anything malformed, oversized, replayed or over a per-player limit (a fourth vault
   attempt never reaches the model), and writes one batch file. Empty batch: no model call.
2. `loop:patterns` summarizes requests per player and per hashed client.
3. The model reads the batch and summary and writes `decisions-<run>.json`. It only judges.
4. `loop:apply` checks decisions against invariants in code, updates state, signs and writes
   views, moves inbox files, writes the public loop log, scans everything for the code, and commits.

## Develop

```bash
npm ci
npm test                                   # 19 invariant tests against fixture inbox files
npm run loop:keygen > .data/keys.env       # dev key pair
set -a; . .data/keys.env; set +a
npx tsx loop/scripts/dev-seed.ts           # plays a full fake game into .data/
STORAGE=fs AUTH_SECRET=dev npm run dev     # app reads .data/ instead of Blob
```

## Setup

See [`docs/SETUP.md`](docs/SETUP.md).

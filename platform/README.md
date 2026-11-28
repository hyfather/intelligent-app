# intelligent-app platform

A web app whose backend is an AI agent. Every API request becomes a job; a pool
of Claude Code processes works through the jobs, reading and writing the app's
state through a small set of tools, and returns the HTTP response. A second,
scheduled agent watches the metrics and keeps the site up.

It runs on one EC2 instance: nginx, a Node gateway, a Node worker, and SQLite.

```
 Users
   │
 nginx :80 ─────────────── static frontend (site/public)
   │  buffers requests, rate-limits per IP, edge cache for public responses,
   │  collapses concurrent misses, serves stale when the backend is busy
   ▼
 gateway :8080  (backend for frontend, src/gateway.ts)
   │  1. response cache  2. compiled handler  3. coalesce onto an in-flight job  4. enqueue
   │  holds the request open up to 25 s, then 202 + /_ia/jobs/<id> to long-poll
   ▼
 SQLite (WAL) ── jobs queue · app state (kv) · cache · knobs · handlers · escalations · events
   ▲
 worker  (core agentic loop, src/worker.ts)
   │  claims jobs by priority, N in parallel, pre-warmed Claude Code processes,
   │  per-job timeout / turn / USD limits, atomic state commit, conflict re-run
   ├── request agent:  state_get/list/put/delete · http_fetch (allowlist) · escalate · propose_handler
   └── ops agent (every 5 min): metrics · recent_errors · set_knob (bounded) · escalate
```

How the parts map to the architecture sketch:

| Sketch | Here |
|---|---|
| Frontend / App | `site/public/index.html`, served by nginx |
| Backend for frontend | `src/gateway.ts` |
| Queue | `jobs` table, `src/queue.ts` |
| Core agentic loop | `src/worker.ts` + `src/engine/claude.ts` (Claude Agent SDK) |
| DB, "manage all state (R+W)" | `kv` table through transactional tools, `src/state.ts` |
| Observability & analytics | JSON logs (journald), `/_ia/metrics`, `metrics` tool, `sudo ia status` |
| Support portal ("edge cases via email") | `escalate` tool → `escalations` table + `IA_SUPPORT_WEBHOOK_URL` |
| Deployment API ("control operational health") | ops agent + `set_knob`: concurrency, load shedding, cache floor, sync wait |
| Git/CI/Sandbox ("modify source code functions") | `propose_handler` → human review → shadow → active (`src/handlers.ts`) |
| 3rd party APIs (sandboxed) | `http_fetch` with a per-app host allowlist; credentials injected, never shown to the model |

## Deploy on EC2

1. Launch an instance: Amazon Linux 2023 or Ubuntu 24.04, x86_64 or arm64.
   Memory is what limits the agent pool (see Sizing). Security group: 80 (and 443) from
   the internet, 22 from you.
2. On the instance:

   ```bash
   sudo dnf install -y git || sudo apt-get install -y git
   ```

   ```bash
   git clone https://github.com/hyfather/intelligent-app.git && cd intelligent-app
   ```

   ```bash
   sudo ANTHROPIC_API_KEY=sk-ant-... platform/deploy/setup.sh
   ```

   No key yet? `sudo platform/deploy/setup.sh --mock` brings the whole stack up with a
   scripted stand-in for the model, then add credentials later (step 3).
3. Credentials live in `/etc/intelligent-app/env` (mode 600). Instead of an API key you can
   use Amazon Bedrock through the instance role: attach a role with Bedrock access, set
   `CLAUDE_CODE_USE_BEDROCK=1` and `AWS_REGION`, and put your region's Bedrock model ids in
   `site/app.json`. Then `sudo systemctl restart ia-worker`.
4. Open `http://<public-ip>/`.

The script installs nginx and Node 24, creates an `ia` system user, copies `platform/` to
`/opt/intelligent-app`, installs two hardened systemd services (`ia-gateway`, `ia-worker`),
the nginx site, a few kernel network settings, and the `ia` operator command. Data lives in
`/var/lib/intelligent-app`.

**Update:** `git pull && sudo platform/deploy/setup.sh`. The worker drains: running agent
jobs finish (up to 60 s) or go back in the queue; nothing in flight is lost, and clients
holding a job id keep polling across the restart.

**TLS:** for production put an ALB with an ACM certificate in front (health check
`/healthz`), or run `certbot --nginx` on the instance.

## Operate

```bash
sudo ia status            # queue depth, latency p50/p95, error rate, cost/hour, warm ratio, knobs
sudo ia jobs 30           # recent jobs with model, turns, cost, duration, error
sudo ia job <id>          # full request and response of one job
sudo ia knob concurrency 12
sudo ia handlers          # code the agent proposed; `ia handler <id>` to read it
sudo ia promote <id>      # proposed -> shadow -> active
sudo ia escalations       # what the agent handed to humans
sudo ia events            # ops log: knob changes, ops checks, failures
sudo ia ops               # run the ops agent now
journalctl -fu ia-worker -u ia-gateway
```

## Write your app

The app is two files in `site/`, plus the frontend:

- `APP.md`: the business logic in plain language: state layout, endpoints, rules. It becomes
  the request agent's system prompt (keep it stable: it is prompt-cached).
- `app.json`: model and effort (globally and per route), turn limits, priorities, which routes
  are `shared` (same answer for everyone, so identical requests are coalesced), warm `spares`
  for routes with their own model/effort, and the
  `egress` allowlist for third-party APIs:

  ```json
  "egress": [{ "host": "api.weather.example", "auth_env": "WEATHER_API_KEY", "auth_header": "x-api-key" }]
  ```

After editing, re-run `setup.sh` (or edit in `/opt/intelligent-app/site` and
`sudo systemctl reload ia-worker ia-gateway`).

The included example is a guestbook: the agent validates and moderates posts, holds borderline
ones for a human, writes a summary of recent entries, and serves the list.

## Running Claude Code at scale: what this does

An agent run takes seconds and costs money, so the design is about running it as rarely as
possible, and as cheaply and quickly as possible when it must run.

**Run it less**
- *Edge cache:* responses the agent marks `cache: "public"` go out with `Cache-Control`;
  nginx serves them, refreshes them in the background, and serves stale copies on errors.
- *Gateway cache, coherent with state:* the worker stores public responses even when the original
  caller left. Each entry remembers the version of every state namespace its run read, and stops
  being served the moment one of them is written. Routes marked `stale_ok` (expensive answers
  where a minute-old one is fine, like the summary) are cached by TTL only.
- *Read-your-writes at the edge:* a successful write sets a 20-second `ia_fresh` cookie that makes
  nginx skip its cache for that visitor; the fresh copy it fetches also refreshes the cache for
  everyone else.
- *Coalescing:* identical in-flight GETs on shared routes share one job (nginx `proxy_cache_lock`
  plus the gateway's coalesce key). Tested: 30 concurrent cold requests → 1 agent run.
- *Idempotency keys:* a retried POST returns the original job instead of running again.
- *Compiled handlers:* the agent can turn a mechanical route into JavaScript. After review and a
  shadow period with a recorded match rate, the route is answered in about a millisecond with no
  model call. Any handler error falls back to the agent.

**Run it faster**
- *Warm spares:* `startup()` from the Agent SDK pre-starts Claude Code processes (spawn,
  initialize, MCP handshake) so a request goes straight to the model.
- *Lean context:* built-in tools, settings, skills, CLAUDE.md and transcripts are off; the system
  prompt is the app's instructions only and byte-stable, so it is read from the prompt cache.
- *Structured output:* the HTTP response is JSON matching a schema: no "respond" tool turn, no parsing.
- *Per-route model and effort:* the default is Claude Opus 5.5 at low effort. A route that needs
  more thought (summaries) gets `"effort": "medium"`; for very high-volume simple routes you can
  set a smaller model such as `claude-haiku-5-5` in `app.json`.
- *Priorities:* reads outrank writes outrank background work; an ops check jumps the queue.

**Never fall over**
- nginx buffers whole requests (slow clients cost nginx, not Node), rate-limits per IP with a
  tighter limit on writes, caps connections per IP and bodies at 64 KB.
- The gateway answers 202 + a job URL instead of letting proxies time out; a client can always
  come back for its result.
- Bounded queue (503 + `Retry-After`, and nginx then serves stale), per-client in-flight cap (429).
- Per job: wall-clock timeout (504), max turns, max USD (`IA_MAX_BUDGET_USD_PER_JOB`).
- Crash safety: jobs hold 30-second leases that the worker renews while alive. On start, a worker
  re-queues at once the jobs of a worker process that no longer exists (OOM kill, reboot,
  `kill -9`); a restart drains gracefully. Tested both ways with a request in flight.
- Credentials: a missing or rejected API key is logged as `model.auth_failed` with the fix, and
  `/healthz` reports `model_auth_ok: false` (it stays 200 so a load balancer keeps serving cached pages).
- `site/app.json` is validated at start-up with every problem listed, instead of a crash loop.
- State: each run's writes are buffered and committed atomically only if it answers < 500, with
  optimistic concurrency: if another request changed what this run read, the run is repeated.
- The ops agent raises or lowers concurrency, sheds load and sets a cache floor when the queue
  falls behind, and escalates what knobs can't fix. All knob values are range-checked in code.

**Sandboxing.** The agent has no shell, no file access and no web access: Claude Code's built-in
tools are disabled and `permissionMode: "dontAsk"` denies anything not on the allowlist, so the
tools in `src/tools.ts` are its entire reach. The request is passed as data and the system prompt
says so. Third-party calls go only to allowlisted HTTPS hosts, without redirects, with credentials
added outside the model. Agent-written code never serves traffic before a human promotes it, and
`node:vm` (which runs it) is not a security boundary, so review it like any pull request.

## Sizing

Each Claude Code process is mostly waiting on the API, so the pool is limited by memory, not CPU.
The default concurrency is `(RAM − 1 GB) / 400 MB` (max 32), with half as many warm spares.
Throughput for uncached requests is roughly `concurrency / average seconds per agent run`:
16 slots at 8 s per run ≈ 2 requests/second, which is why the caching tiers matter. Watch
`sudo ia status` (queue p95, oldest queued age) and memory (`free -m`) under real traffic,
then set `IA_CONCURRENCY` and `IA_MAX_CONCURRENCY` in `/etc/intelligent-app/env`.

One instance with SQLite is the intended scale. To go wider, the queue and state functions in
`src/queue.ts` and `src/state.ts` are the seam to move to Postgres/SQS, with several worker
instances behind one gateway tier.

## Develop

```bash
cd platform && npm ci
IA_ENGINE=mock npm run dev      # gateway + worker + static files on http://127.0.0.1:8080, no API key
npm run dev                     # same with real Claude Code (ANTHROPIC_API_KEY)
npm test                        # 28 tests: state, queue, cache coherence, gateway, worker, handlers, tools, recovery
npm run typecheck
```

Node ≥ 22.18 runs the TypeScript directly (type stripping); there is no build step.

## What has been verified

- **Real Claude Code, through nginx:** posting, moderation (spam, links, personal data, a prompt
  injection), validation, listing, read-your-writes, the AI summary, the 404 route, the ops agent,
  and a compiled handler proposed by the agent itself going proposed → shadow (2/2 matches) →
  active. Accepted writes take about 8-10 s, rejections about 2.5 s, cached reads under 1 ms.
- **Load (mock engine, 500 ms per run, 16 slots):** 3,000 mixed requests at 200 concurrent, 0 errors,
  648 agent runs (the rest served from cache or coalesced), 302 posts → exactly 302 entries and a
  counter of 302. Gateway and worker stayed around 110-120 MB each.
- **`setup.sh` on Ubuntu** (with a systemctl shim, since the test container has no systemd):
  install, idempotent re-run, services as `ia`, read-only code, the `ia` CLI, the site in Chromium
  at phone width, graceful restart and `kill -9` with a request in flight.
- Not yet run on a real EC2 instance or on Amazon Linux 2023.

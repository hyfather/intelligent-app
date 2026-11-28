import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { cacheGet, cacheKey, cachePut } from "./cache.ts";
import { type AppConfig, type Config, config, loadApp, matchRoute } from "./config.ts";
import { type DB, getKnobs, globalEpoch, knobDefaults, openDb } from "./db.ts";
import { HandlerTable } from "./handlers.ts";
import { log } from "./log.ts";
import { metrics } from "./metrics.ts";
import { depth, enqueue, errorResponse, finishedAmong, getJob, newId, queuedForClient } from "./queue.ts";
import { KvTxn } from "./state.ts";
import type { HttpResponse, JobRow, NormalizedRequest } from "./types.ts";

// The backend-for-frontend. nginx in front of it has already buffered the
// whole request (slow clients never tie up this process), rate-limited it and
// tried its own cache. Here every request takes the cheapest path that can
// answer it:
//
//   1. response cache  (agent said cache: "public")            ~0.1 ms
//   2. active compiled handler (agent-written, human-approved)   ~1 ms
//   3. coalesce onto an identical job already in flight
//   4. new job in the queue for the agent pool                   seconds
//
// For (3) and (4) the connection is held open up to sync_wait_ms; if the agent
// isn't done by then the client gets 202 + a job URL to long-poll, so no
// request ever hits a proxy timeout and a reload never loses work.

// Set on successful writes. nginx bypasses its (TTL-only) cache for requests
// carrying it, so whoever just wrote reads their own write; the fresh response
// nginx fetches for them also refreshes the cached copy for everyone else.
const FRESH_COOKIE = "ia_fresh=1; Max-Age=20; Path=/; HttpOnly; SameSite=Lax";

const JOB_PATH = /^\/_ia\/jobs\/([a-f0-9]{32})$/;

export interface GatewayDeps {
  db: DB;
  cfg: Config;
  app?: AppConfig;
  serveStatic?: boolean; // local dev without nginx: serve site/public too
}

const STATIC_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
};

export function createGateway({ db, cfg, app: initialApp, serveStatic = false }: GatewayDeps) {
  let app = initialApp ?? loadApp(cfg.siteDir).app;
  const handlers = new HandlerTable(db, cfg.handlerTimeoutMs);
  if (cfg.handlersEnabled) handlers.refresh();
  const defaults = knobDefaults(cfg);

  // ---- completion fan-out: one cheap poll for every waiting request ----
  const waiters = new Map<string, Set<(job: JobRow) => void>>();
  const shadows = new Map<string, { handlerId: string; out: HttpResponse | { error: string }; at: number }>();
  const poll = setInterval(() => {
    const ids = [...new Set([...waiters.keys(), ...shadows.keys()])];
    if (ids.length === 0) return;
    for (const job of finishedAmong(db, ids)) {
      const sh = shadows.get(job.id);
      if (sh) {
        shadows.delete(job.id);
        if (job.state === "done" && job.response) handlers.recordShadow(sh.handlerId, sh.out, JSON.parse(job.response));
      }
      const set = waiters.get(job.id);
      if (set) {
        waiters.delete(job.id);
        for (const fn of set) fn(job);
      }
    }
    for (const [id, s] of shadows) if (Date.now() - s.at > 600_000) shadows.delete(id);
  }, 30);
  const refresh = setInterval(() => cfg.handlersEnabled && handlers.refresh(), 2_000);

  function waitFor(id: string, ms: number): Promise<JobRow | null> {
    const now = getJob(db, id);
    if (!now || now.state === "done" || now.state === "failed" || ms <= 0) return Promise.resolve(now);
    return new Promise((resolve) => {
      let set = waiters.get(id);
      if (!set) waiters.set(id, (set = new Set()));
      const fn = (job: JobRow) => (clearTimeout(t), resolve(job));
      const t = setTimeout(() => {
        set!.delete(fn);
        if (set!.size === 0) waiters.delete(id);
        resolve(getJob(db, id));
      }, ms);
      set.add(fn);
    });
  }

  // ---- response writing ----
  function send(res: http.ServerResponse, r: HttpResponse, head: boolean, extra: Record<string, string> = {}) {
    const cc =
      r.cache === "public" && (r.cache_ttl_s ?? 0) > 0
        ? `public, max-age=${r.cache_ttl_s}, stale-while-revalidate=${Math.max(1, Math.floor((r.cache_ttl_s ?? 0) / 2))}`
        : r.cache === "private"
          ? "private, no-cache"
          : "no-store";
    const headers: Record<string, string | string[]> = {
      ...(r.headers ?? {}),
      "content-type": r.content_type,
      "cache-control": cc,
      "x-content-type-options": "nosniff",
      ...extra,
    };
    const cookies = [r.headers?.["set-cookie"], extra["set-cookie"]].filter((c): c is string => !!c);
    if (cookies.length) headers["set-cookie"] = cookies;
    res.writeHead(r.status, headers);
    res.end(head ? undefined : r.body);
  }

  function sendJob(res: http.ServerResponse, job: JobRow | null, head: boolean, path: string) {
    if (!job) return send(res, errorResponse(404, "Unknown job"), head);
    if ((job.state === "done" || job.state === "failed") && job.response) {
      const r = JSON.parse(job.response) as HttpResponse;
      const method = job.kind === "http" ? (JSON.parse(job.request) as NormalizedRequest).method : "GET";
      const wrote = method !== "GET" && method !== "HEAD" && job.state === "done" && r.status < 400;
      return send(res, r, head, { "x-ia-job": job.id, "x-ia-path": path, ...(wrote ? { "set-cookie": FRESH_COOKIE } : {}) });
    }
    const poll = `/_ia/jobs/${job.id}`;
    send(
      res,
      {
        status: 202,
        content_type: "application/json",
        body: JSON.stringify({ status: "pending", job_id: job.id, state: job.state, poll }),
        cache: "none",
      },
      head,
      { location: poll, "retry-after": "1", "x-ia-job": job.id },
    );
  }

  function readBody(req: http.IncomingMessage): Promise<string | null> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const tooLarge = () => Object.assign(new Error("too large"), { status: 413 });
      if (Number(req.headers["content-length"] ?? 0) > cfg.maxBodyBytes) return reject(tooLarge());
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (size > cfg.maxBodyBytes) {
          chunks.length = 0;
          reject(tooLarge()); // keep draining (discarded) so the 413 can be delivered
        } else chunks.push(c);
      });
      req.on("end", () => resolve(size ? Buffer.concat(chunks).toString("utf8") : null));
      req.on("error", reject);
    });
  }

  function clientId(req: http.IncomingMessage): string {
    const ip = (cfg.trustProxy && (req.headers["x-real-ip"] as string)) || req.socket.remoteAddress || "";
    return createHash("sha256")
      .update(`${cfg.clientSalt}|${ip}|${req.headers["user-agent"] ?? ""}`)
      .digest("hex")
      .slice(0, 32);
  }

  function preferWait(req: http.IncomingMessage): number | "async" | null {
    const p = String(req.headers["prefer"] ?? "");
    if (/respond-async/i.test(p)) return "async";
    const m = /wait=(\d+)/i.exec(p);
    return m ? Number(m[1]) * 1000 : null;
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://local");
    const method = (req.method ?? "GET").toUpperCase();
    const head = method === "HEAD";

    // ---- platform endpoints ----
    if (url.pathname === "/_ia/health") {
      const m = metrics(db, 60);
      const ok = m.worker.alive;
      return send(res, { status: ok ? 200 : 503, content_type: "application/json", body: JSON.stringify({ ok, queue: m.queue, worker: m.worker }), cache: "none" }, head);
    }
    if (url.pathname === "/_ia/metrics") {
      const w = Math.min(86_400, Math.max(60, Number(url.searchParams.get("window") ?? 300)));
      return send(res, { status: 200, content_type: "application/json", body: JSON.stringify(metrics(db, w)), cache: "none" }, head);
    }
    const jm = JOB_PATH.exec(url.pathname);
    if (jm) {
      const wait = Math.min(30, Math.max(0, Number(url.searchParams.get("wait") ?? 25))) * 1000;
      return sendJob(res, await waitFor(jm[1], wait), head, "agent");
    }
    if (url.pathname.startsWith("/_ia/")) return send(res, errorResponse(404, "Not found"), head);
    if (serveStatic && !url.pathname.startsWith("/api/") && (method === "GET" || head)) {
      const root = path.join(cfg.siteDir, "public");
      const file = path.resolve(root, "." + (url.pathname === "/" ? "/index.html" : url.pathname));
      if (file.startsWith(root + path.sep)) {
        try {
          const data = await readFile(file);
          res.writeHead(200, { "content-type": STATIC_TYPES[path.extname(file)] ?? "application/octet-stream" });
          return res.end(head ? undefined : data);
        } catch {
          /* not a file: fall through to the app */
        }
      }
    }

    // ---- app request ----
    let body: string | null = null;
    if (method !== "GET" && method !== "HEAD") {
      try {
        body = await readBody(req);
      } catch (e) {
        return send(res, errorResponse((e as { status?: number }).status ?? 400, "Request body too large"), head, { connection: "close" });
      }
    }
    const client = clientId(req);
    const query = Object.fromEntries(url.searchParams);
    const headers: Record<string, string> = {};
    for (const h of cfg.passHeaders) if (typeof req.headers[h] === "string") headers[h] = (req.headers[h] as string).slice(0, 512);
    const nreq: NormalizedRequest = {
      request_id: newId(),
      received_at: new Date().toISOString(),
      method,
      path: url.pathname,
      query,
      headers,
      client,
      body,
    };
    const route = matchRoute(app, method, url.pathname);
    const knobs = getKnobs(db, defaults);
    const ck = method === "GET" || head ? cacheKey(method, url.pathname, query) : null;

    // 1. response cache
    if (ck) {
      const hit = cacheGet(db, ck);
      if (hit) return send(res, hit.response, head, { "x-ia-path": "cache", age: String(hit.age_s) });
    }

    // 2. compiled handler
    const hm = cfg.handlersEnabled ? handlers.match(method, url.pathname) : {};
    if (hm.active) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const kv = new KvTxn(db);
          const out = handlers.run(hm.active, nreq, kv);
          if (out.status < 500 && kv.commit()) continue; // write conflict: run again on fresh state
          if (ck && out.cache === "public") cachePut(db, ck, out, out.cache_ttl_s ?? 0, route?.stale_ok ? {} : kv.deps);
          const fresh: Record<string, string> = !ck && out.status < 400 ? { "set-cookie": FRESH_COOKIE } : {};
          return send(res, out, head, { "x-ia-path": "handler", "x-ia-handler": hm.active.id, ...fresh });
        } catch (e) {
          log.warn("handler.failed", { id: hm.active.id, error: (e as Error).message });
          break; // fall back to the agent
        }
      }
    }

    // 3/4. the agent
    if (knobs.shed_load) {
      return send(res, errorResponse(503, "We're very busy. Please try again shortly."), head, { "retry-after": "10" });
    }
    // Only join a job that started after the latest write, or a reader could get
    // an answer computed before a write it already saw acknowledged.
    const coalesceKey = ck ? `${ck}:${route?.shared ? "*" : client}:${globalEpoch(db)}` : null;
    const idem = req.headers["idempotency-key"];
    const idemKey = typeof idem === "string" && idem.length <= 200 ? createHash("sha256").update(`${client}|${idem}`).digest("hex") : null;

    if (!coalesceKey && !idemKey) {
      // Backpressure only for work that would add a job; coalesced requests are free.
      if (depth(db).queued >= cfg.maxQueue) {
        return send(res, errorResponse(503, "We're very busy. Please try again shortly."), head, { "retry-after": "5" });
      }
      if (queuedForClient(db, client) >= cfg.maxQueuedPerClient) {
        return send(res, errorResponse(429, "Too many requests in progress. Wait for one to finish."), head, { "retry-after": "2" });
      }
    }
    const { id, reused } = enqueue(db, {
      kind: "http",
      priority: route?.priority ?? 5,
      client,
      route: route?.match ?? `${method} ${url.pathname}`,
      request: nreq,
      coalesceKey,
      idemKey,
    });

    if (hm.shadow && !reused) {
      try {
        shadows.set(id, { handlerId: hm.shadow.id, out: handlers.run(hm.shadow, nreq, new KvTxn(db)), at: Date.now() });
      } catch (e) {
        shadows.set(id, { handlerId: hm.shadow.id, out: { error: (e as Error).message }, at: Date.now() });
      }
    }

    const pref = preferWait(req);
    const waitMs = pref === "async" ? 0 : Math.min(60_000, pref ?? route?.sync_wait_ms ?? knobs.sync_wait_ms);
    let closed = false;
    res.on("close", () => (closed = true));
    const job = await waitFor(id, waitMs);
    if (closed) return; // client left; the job still finishes and its result stays fetchable
    sendJob(res, job, head, reused ? "coalesced" : "agent");
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      log.error("gateway.error", { error: (e as Error).stack });
      if (!res.headersSent) send(res, errorResponse(500, "Internal error"), false);
      else res.destroy();
    });
  });
  // Keep upstream connections from nginx alive longer than nginx's keepalive_timeout.
  server.keepAliveTimeout = 75_000;
  server.headersTimeout = 80_000;
  server.requestTimeout = 120_000;

  return {
    server,
    reload() {
      app = loadApp(cfg.siteDir).app;
    },
    close() {
      clearInterval(poll);
      clearInterval(refresh);
      return new Promise<void>((r) => server.close(() => r()));
    },
  };
}

// ---------- entrypoint ----------

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = openDb(config.dataDir);
  const gw = createGateway({ db, cfg: config });
  gw.server.listen(config.port, config.host, () => log.info("gateway.listening", { host: config.host, port: config.port }));
  process.on("SIGHUP", () => gw.reload());
  const shutdown = async () => {
    log.info("gateway.stopping");
    gw.server.closeIdleConnections();
    await Promise.race([gw.close(), new Promise((r) => setTimeout(r, 30_000))]);
    db.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
}

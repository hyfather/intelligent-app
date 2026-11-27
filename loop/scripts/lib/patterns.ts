import type { Batch } from "./batch";
import type { PolicyKnobs } from "./policy";
import type { GlobalState } from "./state";

// Access-log record shape. The Vercel app prints one of these per request as a JSON line
// (see lib/access-log.ts); the loop can also be handed them from the Vercel API or a file.
export interface AccessRecord {
  t: "access";
  at: string;
  route: string;
  method: string;
  status: number;
  player: string | null;
  client: string;
}

export interface PatternSummary {
  run: number;
  window: { from: string | null; to: string };
  totals: { inbox_items: number; quarantined: number; access_requests: number };
  baseline_items_per_tick: number;
  clients: {
    client: string;
    inbox_items: number;
    quarantined: number;
    players: number;
    joins_last_hour: number;
    requests: number;
    routes: Record<string, number>;
    errors_4xx_5xx: number;
    burst: boolean;
    signals: string[];
  }[];
  players: { player: string; inbox_items: number; by_type: Record<string, number>; clients: number }[];
  signals: string[];
  suggest_high_alert: boolean;
}

export function summarize(
  batch: Batch,
  g: GlobalState,
  knobs: PolicyKnobs,
  access: AccessRecord[],
  now: Date,
): PatternSummary {
  const hourAgo = now.getTime() - 3_600_000;
  const recentJoins = [
    ...g.recent_joins.filter((j) => Date.parse(j.at) >= hourAgo),
    ...batch.items["player.join"].map((j) => ({ client: j.client, at: j.at })),
  ];

  type C = PatternSummary["clients"][number] & { _players: Set<string>; _times: number[] };
  const clients = new Map<string, C>();
  const c = (id: string): C => {
    let v = clients.get(id);
    if (!v) {
      v = {
        client: id, inbox_items: 0, quarantined: 0, players: 0, joins_last_hour: 0, requests: 0,
        routes: {}, errors_4xx_5xx: 0, burst: false, signals: [], _players: new Set(), _times: [],
      };
      clients.set(id, v);
    }
    return v;
  };
  const players = new Map<string, { player: string; inbox_items: number; by_type: Record<string, number>; _c: Set<string> }>();

  for (const s of batch.seen_clients) {
    const cc = c(s.client);
    cc.inbox_items++;
    cc._players.add(s.player);
    cc._times.push(Date.parse(s.at));
    const p = players.get(s.player) ?? { player: s.player, inbox_items: 0, by_type: {}, _c: new Set<string>() };
    p.inbox_items++;
    p.by_type[s.type] = (p.by_type[s.type] ?? 0) + 1;
    p._c.add(s.client);
    players.set(s.player, p);
  }
  for (const q of batch.quarantined) if (q.client) c(q.client).quarantined++;
  for (const j of recentJoins) c(j.client).joins_last_hour++;
  for (const a of access) {
    const cc = c(a.client);
    cc.requests++;
    cc.routes[a.route] = (cc.routes[a.route] ?? 0) + 1;
    if (a.status >= 400) cc.errors_4xx_5xx++;
    if (a.player) cc._players.add(a.player);
    cc._times.push(Date.parse(a.at));
  }

  const signals: string[] = [];
  for (const cc of clients.values()) {
    cc.players = cc._players.size;
    const t = cc._times.sort((a, b) => a - b);
    for (let i = 0; i + 9 < t.length; i++) if (t[i + 9] - t[i] < 10_000) cc.burst = true;
    if (cc.joins_last_hour >= knobs.alert.joins_per_client_per_hour) cc.signals.push("new_account_cluster");
    if (cc.inbox_items >= knobs.alert.items_per_client_per_tick) cc.signals.push("inbox_flood");
    if (cc.players >= 3) cc.signals.push("many_players_one_client");
    if (cc.burst) cc.signals.push("burst");
    if (cc.quarantined >= 3) cc.signals.push("repeated_quarantine");
    if (cc.errors_4xx_5xx >= 20) cc.signals.push("probing_errors");
    for (const [route, n] of Object.entries(cc.routes)) if (n >= 60) cc.signals.push(`hammering:${route}`);
  }

  const items = batch.seen_clients.length + batch.quarantined.length;
  const hist = g.inbox_rate.slice(-60);
  const baseline = hist.length ? hist.reduce((s, h) => s + h.items, 0) / hist.length : 0;
  const attempts = batch.items["vault.attempt"].length;
  if (attempts >= knobs.alert.attempts_per_tick) signals.push("attempt_spike");
  if (hist.length >= 10 && items > Math.max(10, baseline * 5)) signals.push("inbox_spike");
  const flagged = [...clients.values()].filter((x) => x.signals.length > 0);
  if (flagged.some((x) => x.signals.includes("new_account_cluster"))) signals.push("new_account_cluster");
  if (flagged.length >= 5) signals.push("many_suspicious_clients");

  return {
    run: batch.run,
    window: { from: g.last_tick_at, to: now.toISOString() },
    totals: { inbox_items: batch.seen_clients.length, quarantined: batch.quarantined.length, access_requests: access.length },
    baseline_items_per_tick: Math.round(baseline * 10) / 10,
    clients: [...clients.values()]
      .sort((a, b) => b.signals.length - a.signals.length || b.inbox_items + b.requests - (a.inbox_items + a.requests))
      .slice(0, 100)
      .map(({ _players, _times, ...rest }) => rest),
    players: [...players.values()]
      .sort((a, b) => b.inbox_items - a.inbox_items)
      .slice(0, 100)
      .map(({ _c, ...rest }) => ({ ...rest, clients: _c.size })),
    signals,
    suggest_high_alert: signals.length > 0,
  };
}

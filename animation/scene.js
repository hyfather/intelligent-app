// Intelligent App — request lifecycle animation.
// Deterministic: drawScene(ctx, t) renders the frame at time t (seconds, 0..30).
(function () {
  const W = 1920, H = 1080, DUR = 30;
  const SANS = 'Inter, "Helvetica Neue", Arial, sans-serif';
  const MONO = '"JetBrains Mono", "DejaVu Sans Mono", monospace';
  const C = {
    ink: '#0f172a', text: '#1e293b', muted: '#64748b', faint: '#94a3b8', line: '#a3b1c4',
    hair: '#e2e8f0', panel: '#f8fafc',
    blue: '#2563eb', blueDeep: '#1d4ed8', blueSoft: '#eff6ff', blueEdge: '#3b82f6',
    green: '#16a34a', red: '#dc2626', amber: '#d97706', violet: '#7c3aed',
  };

  // ---------- math helpers ----------
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, u) => a + (b - a) * u;
  const ss = (a, b, t) => { const u = clamp((t - a) / (b - a)); return u * u * (3 - 2 * u); };
  const ease = u => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
  const backOut = u => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2); };
  const rgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const rgba = (h, a) => { const [r, g, b] = rgb(h); return `rgba(${r},${g},${b},${a})`; };
  const mix = (h1, h2, u) => {
    const a = rgb(h1), b = rgb(h2);
    return `rgb(${a.map((v, i) => Math.round(lerp(v, b[i], u))).join(',')})`;
  };
  const font = (w, s, fam = SANS) => `${w} ${s}px ${fam}`;

  // ---------- layout ----------
  const N = {
    users:   { x: 300,  y: 140, w: 240, h: 70,  lines: ['Users & Agents'], d: 0.10 },
    fe:      { x: 300,  y: 318, w: 240, h: 84,  lines: ['Frontend or', 'Mobile App'], d: 0.25 },
    queue:   { x: 300,  y: 528, w: 190, h: 160, lines: ['Queue'], d: 0.40, custom: true },
    core:    { x: 880,  y: 500, w: 480, h: 580, d: 0.50, custom: true },
    db:      { x: 880,  y: 952, w: 160, h: 110, lines: ['DB'], d: 0.80, custom: true },
    github:  { x: 1440, y: 118, w: 270, h: 84,  lines: ['GitHub · CI', 'Sandbox API'], d: 0.90 },
    deploy:  { x: 1450, y: 328, w: 250, h: 84,  lines: ['Deployment API', '(Production)'], d: 1.00 },
    obs:     { x: 1560, y: 520, w: 320, h: 136, lines: ['Observability & Analytics API'], d: 1.10, custom: true },
    support: { x: 1560, y: 712, w: 270, h: 76,  lines: ['Support Portal API'], d: 1.20 },
    third:   { x: 1450, y: 890, w: 260, h: 76,  lines: ['3rd Party APIs'], d: 1.30 },
    team:    { x: 1745, y: 300, w: 250, h: 84,  lines: ['Product & Eng teams', 'new features & logic'], d: 1.40 },
  };

  const E = [
    { id: 'users-fe',     a: 'users', b: 'fe',      p0: [300, 175],  p1: [300, 276],  arrows: 'b' },
    { id: 'fe-queue',     a: 'fe',    b: 'queue',   p0: [300, 360],  p1: [300, 448],  arrows: 'both' },
    { id: 'queue-core',   a: 'queue', b: 'core',    p0: [395, 528],  p1: [640, 528],  arrows: 'both', label: 'HTTP request ⇄ response', lp: [517, 504] },
    { id: 'core-github',  a: 'core',  b: 'github',  p0: [1010, 210], p1: [1305, 135], arrows: 'b', label: 'Sandboxed execute / modify code', rot: true },
    { id: 'core-deploy',  a: 'core',  b: 'deploy',  p0: [1120, 320], p1: [1325, 328], arrows: 'b', label: 'Site reliability', lp: [1222, 304] },
    { id: 'core-obs',     a: 'core',  b: 'obs',     p0: [1120, 440], p1: [1400, 500], arrows: 'b', label: 'Logs · metrics · usage analytics', lp: [1250, 436] },
    { id: 'core-support', a: 'core',  b: 'support', p0: [1120, 640], p1: [1425, 705], arrows: 'both', label: 'Edge cases via email', lp: [1262, 640] },
    { id: 'core-third',   a: 'core',  b: 'third',   p0: [1120, 740], p1: [1320, 880], arrows: 'b', label: 'Sandboxed integrations', lp: [1150, 854] },
    { id: 'core-db',      a: 'core',  b: 'db',      p0: [880, 790],  p1: [880, 895],  arrows: 'both', label: 'Manage all state (R+W)', lp: [898, 848], align: 'left' },
    { id: 'team-github',  a: 'team',  b: 'github',  p0: [1745, 258], p1: [1577, 118], c: [1752, 122], arrows: 'b', label: 'push via git', lp: [1762, 196], align: 'left' },
  ];
  for (const e of E) {
    if (!e.c) e.c = [(e.p0[0] + e.p1[0]) / 2, (e.p0[1] + e.p1[1]) / 2];
    e.d = Math.max(N[e.a].d, N[e.b].d) + 0.35;
  }
  const edgeFor = (from, to) => {
    for (const e of E) {
      if (e.a === from && e.b === to) return { e, rev: false };
      if (e.a === to && e.b === from) return { e, rev: true };
    }
    throw new Error('no edge ' + from + '->' + to);
  };
  const qpt = (e, u) => {
    const v = 1 - u;
    return [v * v * e.p0[0] + 2 * v * u * e.c[0] + u * u * e.p1[0], v * v * e.p0[1] + 2 * v * u * e.c[1] + u * u * e.p1[1]];
  };
  const qtan = (e, u) => {
    const v = 1 - u;
    return [2 * v * (e.c[0] - e.p0[0]) + 2 * u * (e.p1[0] - e.c[0]), 2 * v * (e.c[1] - e.p0[1]) + 2 * u * (e.p1[1] - e.c[1])];
  };

  // ---------- timeline ----------
  const P = []; // packets
  const pk = (from, to, t0, t1, label, color) => { const r = edgeFor(from, to); P.push({ from, to, t0, t1, label, color, ...r }); };
  const route = (nodes, t0, hop, label, color) => {
    for (let i = 0; i < nodes.length - 1; i++) pk(nodes[i], nodes[i + 1], t0 + i * hop, t0 + (i + 1) * hop, label, color);
  };
  const IN = ['users', 'fe', 'queue', 'core'], OUT = ['core', 'queue', 'fe', 'users'];

  const SC = [
    { t0: 0, t1: 2.5, chip: 'OVERVIEW', title: 'How an intelligent app handles every request' },
    {
      t0: 2.5, t1: 8.5, chip: 'SCENARIO 1 / 5', title: 'A customer checks an order', tab: 'Read',
      actor: { text: 'alice · customer', color: C.blue }, loop: [4.05, 6.6],
      traces: [
        { t: 4.10, s: 'info', m: 'Request received', d: 'GET /orders/1042' },
        { t: 4.50, s: 'ok',   m: 'Identity verified', d: 'session valid · user=alice' },
        { t: 4.90, s: 'info', m: 'Load state from DB', d: 'SELECT * FROM orders WHERE id=1042' },
        { t: 5.80, s: 'ok',   m: 'Access granted', d: 'order.owner == alice' },
        { t: 6.15, s: 'info', m: 'Compose response body', d: 'status · ETA · items' },
      ],
      insp: {
        tReq: 2.7, req: { method: 'GET', path: '/orders/1042', who: 'alice (customer)', auth: 'session cookie' },
        tRes: 6.6, res: { code: '200', label: 'OK', color: C.green, body: ['{ "order": 1042,', '  "status": "shipped",', '  "eta": "Dec 2" }'] },
      },
    },
    {
      t0: 8.5, t1: 14.5, chip: 'SCENARIO 2 / 5', title: 'An AI agent requests a refund', tab: 'Refund',
      actor: { text: 'shopper-bot · AI agent', color: C.violet }, loop: [9.9, 13.1],
      traces: [
        { t: 9.95,  s: 'info', m: 'Request received', d: 'POST /refunds · order #977 · $640' },
        { t: 10.30, s: 'ok',   m: 'Agent authenticated', d: 'API key · scope refunds:write' },
        { t: 11.40, s: 'warn', m: 'Policy: refunds > $500 need review', d: 'edge case → human support' },
        { t: 11.75, s: 'ok',   m: 'Escalated via email', d: 'support ticket #5521' },
        { t: 12.20, s: 'ok',   m: 'Payment hold placed', d: 'Stripe API · sandboxed' },
        { t: 12.70, s: 'ok',   m: 'State saved', d: 'refund #977 → pending_review' },
      ],
      insp: {
        tReq: 8.7, req: { method: 'POST', path: '/refunds', who: 'shopper-bot (AI agent)', auth: 'API key · refunds:write' },
        tRes: 13.1, res: { code: '202', label: 'Accepted', color: C.green, body: ['{ "refund": 977,', '  "status": "pending_review",', '  "review_eta": "24h" }'] },
      },
    },
    {
      t0: 14.5, t1: 19.0, chip: 'SCENARIO 3 / 5', title: 'A request without permission', tab: 'Denied',
      actor: { text: 'bob · viewer', color: C.ink }, loop: [15.85, 17.9],
      traces: [
        { t: 15.90, s: 'info', m: 'Request received', d: 'DELETE /users/88' },
        { t: 16.20, s: 'ok',   m: 'Identity verified', d: 'session valid · user=bob' },
        { t: 16.45, s: 'info', m: 'Check permissions', d: 'roles for bob → viewer' },
        { t: 17.20, s: 'fail', m: 'Access denied', d: 'viewer lacks users:delete' },
        { t: 17.50, s: 'info', m: 'Audit event logged', d: 'no state changed' },
      ],
      insp: {
        tReq: 14.65, req: { method: 'DELETE', path: '/users/88', who: 'bob (viewer)', auth: 'session cookie' },
        tRes: 17.9, res: { code: '403', label: 'Forbidden', color: C.red, body: ['{ "error": "forbidden",', '  "missing": "users:delete" }'] },
      },
    },
    {
      t0: 19.0, t1: 24.5, chip: 'SCENARIO 4 / 5', title: 'Keeping the site up', tab: 'Incident',
      loop: [20.4, 23.5],
      traces: [
        { t: 20.45, s: 'fail', m: 'Latency alert', d: 'p95 2.8 s · errors 4.1%' },
        { t: 20.80, s: 'info', m: 'Read production logs', d: 'traces since deploy v42' },
        { t: 21.60, s: 'info', m: 'Root cause found', d: 'slow query introduced in v42' },
        { t: 22.40, s: 'ok',   m: 'Rolled back to v41', d: 'Deployment API' },
        { t: 23.15, s: 'ok',   m: 'Site healthy again', d: 'p95 180 ms · errors 0.1%' },
      ],
      insp: {
        tReq: 19.9, req: { method: 'ALERT', path: 'p95 latency 2.8 s', who: 'Observability API', auth: 'system trigger · no user' },
        tRes: 23.5, res: { code: 'OK', label: 'Resolved', color: C.green, body: ['{ "incident": 311,', '  "action": "rollback v42→v41",', '  "user_impact": "40 s" }'] },
      },
    },
    {
      t0: 24.5, t1: 28.0, chip: 'SCENARIO 5 / 5', title: 'Engineers ship new core logic', tab: 'Ship',
      loop: [25.75, 27.6],
      traces: [
        { t: 25.80, s: 'info', m: 'New logic received', d: 'loyalty: 10% off after 5 orders' },
        { t: 26.00, s: 'info', m: 'Run in sandbox', d: 'GitHub · CI · Sandbox API' },
        { t: 26.80, s: 'ok',   m: 'Sandbox tests passed', d: '48 / 48' },
        { t: 27.30, s: 'ok',   m: 'Live in production', d: 'next request uses v43' },
      ],
      insp: {
        tReq: 24.6, req: { method: 'PUSH', path: 'main @ 7f3c2e1', who: 'Product & Eng team', auth: 'git · CI required' },
        tRes: 27.35, res: { code: 'v43', label: 'Deployed', color: C.green, body: ['{ "version": "v43",', '  "tests": "48/48",', '  "feature": "loyalty_discount" }'] },
      },
    },
  ];

  // Scenario 1
  route(IN, 2.7, 0.45, 'GET /orders/1042', C.blue);
  pk('core', 'db', 4.9, 5.3, 'read order #1042', C.blue);
  pk('db', 'core', 5.35, 5.75, 'order row', C.blue);
  route(OUT, 6.6, 0.4, '200 OK', C.green);
  // Scenario 2
  route(IN, 8.7, 0.4, 'POST /refunds · $640', C.violet);
  pk('core', 'db', 10.6, 10.95, 'read order #977', C.violet);
  pk('db', 'core', 11.0, 11.35, 'order row', C.violet);
  pk('core', 'support', 11.7, 12.1, 'email: review refund', C.amber);
  pk('core', 'third', 12.2, 12.6, 'Stripe: hold $640', C.violet);
  pk('core', 'db', 12.7, 13.05, 'write: pending_review', C.violet);
  route(OUT, 13.1, 0.35, '202 Accepted', C.green);
  // Scenario 3
  route(IN, 14.65, 0.4, 'DELETE /users/88', C.ink);
  pk('core', 'db', 16.45, 16.8, 'read roles: bob', C.ink);
  pk('db', 'core', 16.85, 17.15, 'role = viewer', C.ink);
  pk('core', 'obs', 17.45, 17.85, 'audit: denied', C.red);
  route(OUT, 17.9, 0.35, '403 Forbidden', C.red);
  // Scenario 4
  pk('obs', 'core', 19.9, 20.4, 'alert: p95 2.8 s', C.red);
  pk('core', 'obs', 20.8, 21.15, 'query logs', C.blue);
  pk('obs', 'core', 21.2, 21.55, 'traces', C.blue);
  pk('core', 'deploy', 21.95, 22.35, 'rollback → v41', C.blue);
  // Scenario 5
  pk('team', 'github', 24.6, 25.15, 'git push', C.ink);
  pk('github', 'core', 25.3, 25.75, 'new logic', C.ink);
  pk('core', 'github', 26.0, 26.35, 'sandbox test', C.blue);
  pk('github', 'core', 26.4, 26.75, '48/48 passed', C.green);
  pk('core', 'deploy', 26.95, 27.3, 'deploy v43', C.green);

  const scenarioAt = t => SC.find(s => t >= s.t0 && t < s.t1) || null;

  // latency signal for the observability sparkline
  const latency = tau => {
    const base = 0.18 + 0.025 * Math.sin(tau * 6.1) + 0.018 * Math.sin(tau * 13.7 + 1.3) + 0.012 * Math.sin(tau * 29.3);
    const spike = 2.62 * ss(19.0, 20.0, tau) * (1 - ss(22.4, 23.2, tau));
    const jitter = spike > 0.2 ? 0.18 * Math.sin(tau * 21.0) * ss(19.2, 20.0, tau) * (1 - ss(22.3, 22.8, tau)) : 0;
    return base + spike + jitter;
  };
  const deployVersion = t => (t < 22.35 ? 'v42' : t < 27.3 ? 'v41' : 'v43');

  // ---------- drawing primitives ----------
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
  function curve(ctx, e, u0, u1) {
    ctx.beginPath();
    const n = 48;
    for (let i = 0; i <= n; i++) {
      const [x, y] = qpt(e, lerp(u0, u1, i / n));
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
  }
  function arrow(ctx, x, y, dx, dy, size, color) {
    const a = Math.atan2(dy, dx);
    ctx.save();
    ctx.translate(x, y); ctx.rotate(a);
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-size, -size * 0.55); ctx.lineTo(-size * 0.78, 0); ctx.lineTo(-size, size * 0.55); ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  function textBg(ctx, txt, x, y, align, color, f) {
    ctx.font = f;
    const w = ctx.measureText(txt).width;
    const x0 = align === 'left' ? x : x - w / 2;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x0 - 6, y - 13, w + 12, 19);
    ctx.fillStyle = color; ctx.textAlign = 'left';
    ctx.fillText(txt, x0, y);
  }
  function pill(ctx, x, y, txt, bg, fg, f, padX = 12, h = 28) {
    ctx.font = f;
    const w = ctx.measureText(txt).width + padX * 2;
    rr(ctx, x - w / 2, y - h / 2, w, h, h / 2);
    ctx.fillStyle = bg; ctx.fill();
    ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(txt, x, y + 0.5);
    ctx.textBaseline = 'alphabetic';
    return w;
  }

  // ---------- per-frame derived state ----------
  function edgeActivity(e, t) {
    let best = 0, color = null;
    for (const p of P) {
      if (p.e !== e) continue;
      const a = ss(p.t0 - 0.1, p.t0, t) * (1 - ss(p.t1 + 0.15, p.t1 + 0.6, t));
      if (a > best) { best = a; color = p.color; }
    }
    return { a: best, color };
  }
  function nodePulse(id, t) {
    let best = null;
    for (const p of P) {
      if (p.to !== id) continue;
      const dt = t - p.t1;
      if (dt >= 0 && dt < 0.7 && (!best || dt < best.dt)) best = { dt, color: p.color };
    }
    return best;
  }
  const appear = (n, t) => ss(n.d, n.d + 0.5, t);

  // ---------- components ----------
  function drawEdges(ctx, t) {
    for (const e of E) {
      const prog = ease(ss(e.d, e.d + 0.6, t));
      if (prog <= 0) continue;
      const { a, color } = edgeActivity(e, t);
      ctx.lineCap = 'round';
      ctx.strokeStyle = a > 0 ? mix(C.line, color, a) : C.line;
      ctx.lineWidth = lerp(1.75, 3, a);
      curve(ctx, e, 0, prog);
      const arrowA = ss(e.d + 0.5, e.d + 0.7, t);
      if (arrowA > 0) {
        ctx.globalAlpha = arrowA;
        const col = a > 0 ? mix(C.line, color, a) : C.line;
        const s = lerp(12, 14, a);
        const t1 = qtan(e, 1); arrow(ctx, e.p1[0], e.p1[1], t1[0], t1[1], s, col);
        if (e.arrows === 'both') { const t0 = qtan(e, 0); arrow(ctx, e.p0[0], e.p0[1], -t0[0], -t0[1], s, col); }
        ctx.globalAlpha = 1;
      }
      if (e.label) {
        const la = ss(e.d + 0.4, e.d + 0.8, t);
        if (la > 0) {
          ctx.globalAlpha = la;
          const lc = a > 0.05 ? mix(C.muted, color, a * 0.85) : C.muted;
          if (e.rot) {
            const [mx, my] = qpt(e, 0.5), [tx, ty] = qtan(e, 0.5), ang = Math.atan2(ty, tx);
            ctx.save();
            ctx.translate(mx + Math.sin(ang) * 14, my - Math.cos(ang) * 14); ctx.rotate(ang);
            ctx.font = font(500, 14); ctx.fillStyle = lc; ctx.textAlign = 'center';
            ctx.fillText(e.label, 0, 0);
            ctx.restore();
          } else textBg(ctx, e.label, e.lp[0], e.lp[1], e.align || 'center', lc, font(500, 14));
          ctx.globalAlpha = 1;
        }
      }
    }
  }

  function boxFrame(ctx, n, t, opts = {}) {
    const ap = appear(n, t);
    const pulse = nodePulse(opts.id, t);
    const sc = lerp(0.9, 1, backOut(ap));
    ctx.save();
    ctx.globalAlpha = ap;
    ctx.translate(n.x, n.y); ctx.scale(sc, sc); ctx.translate(-n.x, -n.y);
    const x = n.x - n.w / 2, y = n.y - n.h / 2;
    if (pulse) {
      const u = pulse.dt / 0.7;
      ctx.strokeStyle = rgba(pulse.color, 0.35 * (1 - u));
      ctx.lineWidth = 6;
      const g = 4 + 12 * ease(u);
      rr(ctx, x - g, y - g, n.w + 2 * g, n.h + 2 * g, (opts.r || 14) + g); ctx.stroke();
    }
    ctx.shadowColor = 'rgba(15,23,42,0.08)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6;
    rr(ctx, x, y, n.w, n.h, opts.r || 14);
    ctx.fillStyle = opts.fill || '#ffffff'; ctx.fill();
    ctx.shadowColor = 'transparent';
    const hot = pulse ? 1 - pulse.dt / 0.7 : 0;
    ctx.strokeStyle = pulse ? mix(opts.stroke || C.ink, pulse.color, hot) : (opts.stroke || C.ink);
    ctx.lineWidth = opts.lw || 1.75;
    ctx.stroke();
    return { ap, x, y };
  }

  function drawBoxText(ctx, n) {
    ctx.textAlign = 'center';
    if (n.lines.length === 2) {
      ctx.fillStyle = C.ink; ctx.font = font(600, 19); ctx.fillText(n.lines[0], n.x, n.y - 3);
      ctx.fillStyle = C.muted; ctx.font = font(500, 15); ctx.fillText(n.lines[1], n.x, n.y + 20);
    } else {
      ctx.fillStyle = C.ink; ctx.font = font(600, 19); ctx.fillText(n.lines[0], n.x, n.y + 7);
    }
  }

  function drawSimpleNodes(ctx, t) {
    for (const id of ['users', 'fe', 'github', 'deploy', 'support', 'third', 'team']) {
      const n = N[id];
      if (appear(n, t) <= 0) continue;
      boxFrame(ctx, n, t, { id, stroke: id === 'team' ? C.faint : C.ink });
      drawBoxText(ctx, n);
      ctx.restore();
    }
  }

  function drawQueue(ctx, t) {
    const n = N.queue;
    if (appear(n, t) <= 0) return;
    const { x, y } = boxFrame(ctx, n, t, { id: 'queue' });
    ctx.textAlign = 'center'; ctx.fillStyle = C.ink; ctx.font = font(600, 19);
    ctx.fillText('Queue', n.x, y + 34);
    // message slots: ambient traffic plus a highlighted message when ours passes through
    let hl = null;
    for (const p of P) {
      if (p.to === 'queue' && t >= p.t0 + (p.t1 - p.t0) * 0.6 && t < p.t1 + 0.55) hl = p.color;
      if (p.from === 'queue' && t >= p.t0 - 0.1 && t < p.t0 + 0.15) hl = p.color;
    }
    for (let i = 0; i < 4; i++) {
      const sy = y + 58 + i * 22;
      const wob = 0.5 + 0.5 * Math.sin(t * 2.2 + i * 1.7);
      const w = 120 - (i % 2) * 22 + wob * 8;
      rr(ctx, n.x - 65, sy, w, 13, 6.5);
      ctx.fillStyle = i === 0 && hl ? hl : (i === 0 ? '#cbd5e1' : '#e2e8f0');
      ctx.fill();
    }
    ctx.restore();
  }

  function drawDB(ctx, t) {
    const n = N.db;
    const ap = appear(n, t);
    if (ap <= 0) return;
    const pulse = nodePulse('db', t);
    ctx.save();
    ctx.globalAlpha = ap;
    const sc = lerp(0.9, 1, backOut(ap));
    ctx.translate(n.x, n.y); ctx.scale(sc, sc); ctx.translate(-n.x, -n.y);
    const x = n.x - n.w / 2, top = n.y - n.h / 2, ry = 14, bot = n.y + n.h / 2;
    const stroke = pulse ? mix(C.ink, pulse.color, 1 - pulse.dt / 0.7) : C.ink;
    if (pulse) {
      const u = pulse.dt / 0.7, g = 4 + 12 * ease(u);
      ctx.strokeStyle = rgba(pulse.color, 0.35 * (1 - u)); ctx.lineWidth = 6;
      rr(ctx, x - g, top - ry - g, n.w + 2 * g, n.h + 2 * ry + 2 * g, 20 + g); ctx.stroke();
    }
    ctx.shadowColor = 'rgba(15,23,42,0.08)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6;
    ctx.beginPath();
    ctx.moveTo(x, top); ctx.lineTo(x, bot);
    ctx.ellipse(n.x, bot, n.w / 2, ry, 0, Math.PI, 0, true);
    ctx.lineTo(x + n.w, top);
    ctx.ellipse(n.x, top, n.w / 2, ry, 0, 0, Math.PI, true);
    ctx.fillStyle = '#fff'; ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = stroke; ctx.lineWidth = 1.75; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(n.x, top, n.w / 2, ry, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1.25;
    ctx.beginPath(); ctx.ellipse(n.x, top + 34, n.w / 2, ry, 0, 0, Math.PI); ctx.stroke();
    ctx.textAlign = 'center'; ctx.fillStyle = C.ink; ctx.font = font(600, 20);
    ctx.fillText('DB', n.x, n.y + 22);
    ctx.restore();
  }

  function drawObs(ctx, t) {
    const n = N.obs;
    if (appear(n, t) <= 0) return;
    const { x, y } = boxFrame(ctx, n, t, { id: 'obs' });
    ctx.textAlign = 'center'; ctx.fillStyle = C.ink; ctx.font = font(600, 18);
    ctx.fillText(n.lines[0], n.x, y + 30);
    const L = latency(t);
    const hot = ss(0.6, 1.2, L);
    const col = mix(C.blue, C.red, hot);
    ctx.textAlign = 'left'; ctx.fillStyle = C.muted; ctx.font = font(500, 13);
    ctx.fillText('p95 latency', x + 20, y + 56);
    ctx.textAlign = 'right'; ctx.fillStyle = col; ctx.font = font(700, 14);
    ctx.fillText(L >= 1 ? `${L.toFixed(2)} s` : `${Math.round(L * 1000)} ms`, x + n.w - 20, y + 56);
    // sparkline
    const sx0 = x + 20, sx1 = x + n.w - 20, sy0 = y + 70, sy1 = y + n.h - 14;
    const pts = [];
    const span = 6, M = 72;
    for (let i = 0; i <= M; i++) {
      const tau = t - span + (span * i) / M;
      const v = clamp(latency(tau) / 3.1);
      pts.push([lerp(sx0, sx1, i / M), lerp(sy1, sy0, v)]);
    }
    ctx.beginPath(); ctx.moveTo(sx0, sy1);
    for (const [px, py] of pts) ctx.lineTo(px, py);
    ctx.lineTo(sx1, sy1); ctx.closePath();
    ctx.fillStyle = rgba(hot > 0.5 ? C.red : C.blue, 0.08); ctx.fill();
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
    const last = pts[pts.length - 1];
    ctx.beginPath(); ctx.arc(last[0], last[1], 3.5, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
    ctx.restore();
  }

  function drawChips(ctx, t) {
    // deployment version
    const dn = N.deploy, da = ss(1.4, 1.9, t);
    if (da > 0) {
      const v = deployVersion(t);
      const flip = Math.max(t >= 22.35 ? 1 - ss(22.35, 22.95, t) : 0, t >= 27.3 ? 1 - ss(27.3, 27.9, t) : 0);
      ctx.save(); ctx.globalAlpha = da;
      const s = 1 + 0.12 * Math.sin(flip * Math.PI);
      ctx.translate(dn.x, dn.y + 64); ctx.scale(s, s);
      const w = pill(ctx, 8, 0, `live ${v}`, flip > 0 ? rgba(C.green, 0.16) : '#f1f5f9', C.ink, font(600, 14), 14, 26);
      ctx.beginPath(); ctx.arc(8 - w / 2 + 2, 0, 0, 0, 0); // noop anchor
      ctx.beginPath(); ctx.arc(-w / 2 + 2, 0, 5, 0, Math.PI * 2); ctx.fillStyle = C.green; ctx.fill();
      ctx.restore();
    }
    // CI status (scenario 5 onward)
    if (t >= 25.15) {
      const gn = N.github;
      const a = ss(25.15, 25.4, t) * (1 - ss(29.4, 29.9, t) * 0);
      const done = t >= 26.75;
      ctx.save(); ctx.globalAlpha = a;
      const txt = done ? 'CI ✓ 48/48 passed' : 'CI running' + '.'.repeat(1 + (Math.floor(t * 4) % 3));
      ctx.translate(gn.x, gn.y + 64);
      ctx.font = font(600, 14);
      const fixedW = ctx.measureText('CI ✓ 48/48 passed').width + 28;
      rr(ctx, -fixedW / 2, -13, fixedW, 26, 13);
      ctx.fillStyle = done ? rgba(C.green, 0.14) : rgba(C.amber, 0.14); ctx.fill();
      ctx.fillStyle = done ? C.green : C.amber; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, 0, 0.5); ctx.textBaseline = 'alphabetic';
      ctx.restore();
    }
    // current actor next to Users & Agents
    for (const s of SC) {
      if (!s.actor) continue;
      const a = ss(s.t0 + 0.05, s.t0 + 0.3, t) * (1 - ss(s.t1 - 0.3, s.t1, t));
      if (a <= 0) continue;
      ctx.save(); ctx.globalAlpha = a;
      ctx.font = font(600, 14);
      const w = ctx.measureText(s.actor.text).width + 26;
      const x0 = 436 + (1 - a) * -10;
      rr(ctx, x0, 127, w, 26, 13); ctx.fillStyle = rgba(s.actor.color, 0.1); ctx.fill();
      ctx.fillStyle = s.actor.color; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(s.actor.text, x0 + 13, 140.5); ctx.textBaseline = 'alphabetic';
      ctx.restore();
    }
  }

  function loopState(t) {
    const s = scenarioAt(t);
    if (!s || !s.loop) return { active: false, time: null };
    const [a, b] = s.loop;
    if (t < a) return { active: false, time: null };
    return { active: t < b, time: (Math.min(t, b) - a) * 0.62 };
  }

  function drawStatusIcon(ctx, x, y, s, resolved, t) {
    if (!resolved) {
      ctx.strokeStyle = C.blue; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(x, y, 9, t * 9, t * 9 + Math.PI * 1.4); ctx.stroke();
      return;
    }
    const col = { ok: C.green, fail: C.red, warn: C.amber, info: C.blue }[s];
    if (s === 'info') {
      ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.fillStyle = rgba(C.blue, 0.14); ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fillStyle = C.blue; ctx.fill();
      return;
    }
    ctx.beginPath(); ctx.arc(x, y, 11, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    if (s === 'ok') { ctx.moveTo(x - 5, y + 0.5); ctx.lineTo(x - 1.5, y + 4); ctx.lineTo(x + 5, y - 3.5); ctx.stroke(); }
    else if (s === 'fail') { ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4); ctx.moveTo(x + 4, y - 4); ctx.lineTo(x - 4, y + 4); ctx.stroke(); }
    else { ctx.moveTo(x, y - 5); ctx.lineTo(x, y + 1); ctx.stroke(); ctx.beginPath(); ctx.arc(x, y + 5, 1.5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); }
  }

  function drawCore(ctx, t) {
    const n = N.core;
    const ap = appear(n, t);
    if (ap <= 0) return;
    const ls = loopState(t);
    const pulse = nodePulse('core', t);
    const x = n.x - n.w / 2, y = n.y - n.h / 2;
    ctx.save();
    ctx.globalAlpha = ap;
    const sc = lerp(0.94, 1, backOut(ap));
    ctx.translate(n.x, n.y); ctx.scale(sc, sc); ctx.translate(-n.x, -n.y);

    // glow while the loop is thinking
    const glow = ls.active ? 0.55 + 0.45 * Math.sin(t * 6) : 0;
    if (pulse) {
      const u = pulse.dt / 0.7, g = 4 + 14 * ease(u);
      ctx.strokeStyle = rgba(pulse.color, 0.3 * (1 - u)); ctx.lineWidth = 8;
      rr(ctx, x - g, y - g, n.w + 2 * g, n.h + 2 * g, 24 + g); ctx.stroke();
    }
    ctx.shadowColor = ls.active ? rgba(C.blue, 0.18 + 0.17 * glow) : 'rgba(15,23,42,0.08)';
    ctx.shadowBlur = ls.active ? 40 : 20; ctx.shadowOffsetY = ls.active ? 0 : 6;
    rr(ctx, x, y, n.w, n.h, 24);
    ctx.fillStyle = C.blueSoft; ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = C.blueEdge; ctx.lineWidth = 2.5; ctx.stroke();

    // ∞ with orbiting dot
    const ix = n.x, iy = y + 44, A = 26;
    ctx.beginPath();
    for (let i = 0; i <= 80; i++) {
      const th = (i / 80) * Math.PI * 2, d = 1 + Math.sin(th) ** 2;
      const px = ix + (A * Math.cos(th)) / d, py = iy + (A * Math.sin(th) * Math.cos(th)) / d;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.strokeStyle = rgba(C.blueDeep, 0.55); ctx.lineWidth = 2.5; ctx.stroke();
    const th = t * (ls.active ? 6.5 : 1.6), d = 1 + Math.sin(th) ** 2;
    ctx.beginPath(); ctx.arc(ix + (A * Math.cos(th)) / d, iy + (A * Math.sin(th) * Math.cos(th)) / d, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = C.blueDeep; ctx.fill();

    ctx.textAlign = 'center';
    ctx.fillStyle = C.blueDeep; ctx.font = font(700, 28);
    ctx.fillText('Core Agentic Loop', n.x, y + 98);
    ctx.fillStyle = '#3b5bab'; ctx.font = font(500, 14.5);
    ctx.fillText('Goals: keep the site up · execute core business logic', n.x, y + 124);
    ctx.strokeStyle = rgba(C.blueEdge, 0.25); ctx.lineWidth = 1.25;
    ctx.beginPath(); ctx.moveTo(x + 24, y + 144); ctx.lineTo(x + n.w - 24, y + 144); ctx.stroke();

    // reasoning trace
    const s = scenarioAt(t);
    if (s && s.traces) {
      const fo = 1 - ss(s.t1 - 0.35, s.t1 - 0.05, t);
      s.traces.forEach((tr, i) => {
        if (t < tr.t) return;
        const a = ss(tr.t, tr.t + 0.22, t) * fo;
        const yy = y + 160 + i * 56 + (1 - ease(ss(tr.t, tr.t + 0.3, t))) * 12;
        const resolved = t >= tr.t + 0.32;
        ctx.globalAlpha = ap * a;
        drawStatusIcon(ctx, x + 40, yy + 15, tr.s, resolved, t);
        ctx.textAlign = 'left';
        ctx.fillStyle = resolved && tr.s === 'fail' ? C.red : resolved && tr.s === 'warn' ? '#b45309' : C.ink;
        ctx.font = font(600, 17.5);
        ctx.fillText(tr.m, x + 64, yy + 20);
        ctx.fillStyle = C.muted; ctx.font = font(500, 13.5, MONO);
        ctx.fillText(tr.d, x + 64, yy + 41);
      });
      ctx.globalAlpha = ap;
    } else if (t < 2.5) {
      const a = ss(1.2, 1.6, t);
      ctx.globalAlpha = ap * a;
      ctx.textAlign = 'center'; ctx.fillStyle = '#3b5bab'; ctx.font = font(500, 17);
      const L = ['Every request runs one pass of the loop:', 'identity → access → state → integrations', '→ response body'];
      L.forEach((l, i) => ctx.fillText(l, n.x, y + 270 + i * 30));
      ctx.fillStyle = C.muted; ctx.font = font(500, 14);
      ctx.fillText('Claude Code · Codex · Grok Bot', n.x, y + 380);
      ctx.globalAlpha = ap;
    }

    // footer
    ctx.strokeStyle = rgba(C.blueEdge, 0.25); ctx.lineWidth = 1.25;
    ctx.beginPath(); ctx.moveTo(x + 24, y + n.h - 62); ctx.lineTo(x + n.w - 24, y + n.h - 62); ctx.stroke();
    const fy = y + n.h - 26;
    ctx.textAlign = 'left'; ctx.font = font(600, 15);
    if (ls.active) {
      const dots = '.'.repeat(1 + (Math.floor(t * 5) % 3));
      ctx.beginPath(); ctx.arc(x + 34, fy - 5, 5 + 1.5 * glow, 0, Math.PI * 2); ctx.fillStyle = C.blue; ctx.fill();
      ctx.fillStyle = C.blueDeep; ctx.fillText('Model reasoning' + dots, x + 48, fy);
    } else {
      ctx.beginPath(); ctx.arc(x + 34, fy - 5, 5, 0, Math.PI * 2); ctx.strokeStyle = C.faint; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = C.muted; ctx.fillText(ls.time != null ? 'Response sent' : 'Waiting on queue', x + 48, fy);
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = C.muted; ctx.font = font(500, 14);
    const tv = ls.time != null ? `${ls.time.toFixed(2)} s` : '—';
    ctx.font = font(700, 16, MONO); ctx.fillStyle = ls.active ? C.blueDeep : C.text;
    const tw = ctx.measureText(tv).width;
    ctx.fillText(tv, x + n.w - 28, fy);
    ctx.font = font(500, 14); ctx.fillStyle = C.muted;
    ctx.fillText('loop time', x + n.w - 36 - tw, fy);
    ctx.restore();
  }

  function drawPackets(ctx, t) {
    for (const p of P) {
      if (t < p.t0 || t > p.t1) continue;
      const u = ease((t - p.t0) / (p.t1 - p.t0));
      const uu = p.rev ? 1 - u : u;
      // comet trail
      const tail = p.rev ? Math.min(1, uu + 0.22) : Math.max(0, uu - 0.22);
      ctx.strokeStyle = p.color; ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.globalAlpha = 0.9;
      curve(ctx, p.e, Math.min(uu, tail), Math.max(uu, tail));
      ctx.globalAlpha = 1;
      const [px, py] = qpt(p.e, uu);
      const lin = (t - p.t0) / (p.t1 - p.t0);
      const fade = ss(0, 0.12, lin) * (1 - ss(0.78, 0.95, lin));
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.shadowColor = rgba(p.color, 0.35); ctx.shadowBlur = 14; ctx.shadowOffsetY = 3;
      pill(ctx, px, py, p.label, p.color, '#ffffff', font(600, 14.5), 13, 30);
      ctx.restore();
    }
  }

  function drawInspector(ctx, t) {
    const a0 = ss(1.5, 2.0, t);
    if (a0 <= 0) return;
    const x = 40, y = 688, w = 520, h = 352;
    ctx.save();
    ctx.globalAlpha = a0;
    rr(ctx, x, y, w, h, 18); ctx.fillStyle = C.panel; ctx.fill();
    ctx.strokeStyle = C.hair; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.textAlign = 'left'; ctx.fillStyle = C.muted; ctx.font = font(700, 13);
    ctx.letterSpacing = '1.5px';
    ctx.fillText('HTTP INSPECTOR', x + 24, y + 34);
    ctx.letterSpacing = '0px';
    ctx.strokeStyle = C.hair; ctx.beginPath(); ctx.moveTo(x + 24, y + 186); ctx.lineTo(x + w - 24, y + 186); ctx.stroke();
    const lab = (txt, yy) => { ctx.fillStyle = C.faint; ctx.font = font(700, 12); ctx.letterSpacing = '1.2px'; ctx.fillText(txt, x + 24, yy); ctx.letterSpacing = '0px'; };
    lab('REQUEST', y + 68); lab('RESPONSE', y + 216);

    const s = scenarioAt(t);
    const ins = s && s.insp;
    if (!ins) {
      ctx.fillStyle = C.faint; ctx.font = font(500, 16);
      const msg = t < 2.5 ? 'Waiting for the next request…' : '';
      ctx.fillText(msg, x + 24, y + 104);
      ctx.restore();
      return;
    }
    const fo = 1 - ss(s.t1 - 0.3, s.t1, t);
    const ra = ss(ins.tReq, ins.tReq + 0.3, t) * fo;
    if (ra > 0) {
      ctx.globalAlpha = a0 * ra;
      const mcol = { GET: C.blue, POST: C.violet, DELETE: C.red, ALERT: C.amber, PUSH: C.ink }[ins.req.method];
      ctx.font = font(700, 14, MONO);
      const mw = ctx.measureText(ins.req.method).width + 20;
      rr(ctx, x + 24, y + 82, mw, 28, 7); ctx.fillStyle = rgba(mcol, 0.12); ctx.fill();
      ctx.fillStyle = mcol; ctx.textBaseline = 'middle'; ctx.fillText(ins.req.method, x + 34, y + 96.5); ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = C.ink; ctx.font = font(600, 19, MONO);
      ctx.fillText(ins.req.path, x + 36 + mw, y + 103);
      const row = (k, v, yy) => {
        ctx.fillStyle = C.muted; ctx.font = font(500, 14); ctx.fillText(k, x + 24, yy);
        ctx.fillStyle = C.text; ctx.font = font(600, 15); ctx.fillText(v, x + 120, yy);
      };
      row('principal', ins.req.who, y + 140);
      row('credential', ins.req.auth, y + 166);
    }
    ctx.globalAlpha = a0 * fo;
    if (t >= ins.tReq + 0.2 && t < ins.tRes) {
      ctx.fillStyle = C.faint; ctx.font = font(500, 16);
      ctx.fillText('Model is building the response' + '.'.repeat(1 + (Math.floor(t * 4) % 3)), x + 24, y + 254);
      // shimmering placeholder lines
      for (let i = 0; i < 3; i++) {
        const sh = 0.5 + 0.5 * Math.sin(t * 5 - i * 0.8);
        rr(ctx, x + 24, y + 276 + i * 22, [300, 360, 220][i], 10, 5);
        ctx.fillStyle = mix('#e2e8f0', '#cbd5e1', sh); ctx.fill();
      }
    } else if (t >= ins.tRes) {
      const qa = ss(ins.tRes, ins.tRes + 0.3, t) * fo;
      ctx.globalAlpha = a0 * qa;
      const r = ins.res;
      ctx.font = font(700, 15, MONO);
      const cw = ctx.measureText(r.code).width + 22;
      rr(ctx, x + 24, y + 232, cw, 30, 8); ctx.fillStyle = r.color; ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(r.code, x + 35, y + 247.5); ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = r.color; ctx.font = font(700, 18); ctx.fillText(r.label, x + 36 + cw, y + 254);
      ctx.fillStyle = C.text; ctx.font = font(500, 15, MONO);
      r.body.forEach((l, i) => {
        const la = ss(ins.tRes + 0.1 + i * 0.1, ins.tRes + 0.3 + i * 0.1, t);
        ctx.globalAlpha = a0 * qa * la;
        ctx.fillText(l, x + 24, y + 292 + i * 24);
      });
    }
    ctx.restore();
  }

  function drawBanner(ctx, t) {
    for (const s of SC) {
      const a = ss(s.t0, s.t0 + 0.3, t) * (1 - ss(s.t1 - 0.25, s.t1, t));
      if (a <= 0) continue;
      ctx.save();
      ctx.globalAlpha = a;
      const dy = (1 - ease(ss(s.t0, s.t0 + 0.35, t))) * 10;
      ctx.textAlign = 'center';
      ctx.font = font(700, 13); ctx.letterSpacing = '2px';
      const cw = ctx.measureText(s.chip).width + 26;
      rr(ctx, 880 - cw / 2, 30 + dy, cw, 26, 13); ctx.fillStyle = rgba(C.blue, 0.1); ctx.fill();
      ctx.fillStyle = C.blue; ctx.textBaseline = 'middle'; ctx.fillText(s.chip, 880 + 1, 43.5 + dy); ctx.textBaseline = 'alphabetic';
      ctx.letterSpacing = '0px';
      ctx.fillStyle = C.ink; ctx.font = font(700, 32);
      ctx.fillText(s.title, 880, 100 + dy);
      ctx.restore();
    }
  }

  function drawChrome(ctx, t) {
    const a = ss(0.0, 0.5, t);
    ctx.save(); ctx.globalAlpha = a;
    ctx.textAlign = 'left'; ctx.fillStyle = C.ink; ctx.font = font(800, 16); ctx.letterSpacing = '2px';
    ctx.fillText('INTELLIGENT APP', 40, 50);
    ctx.letterSpacing = '0px';
    ctx.fillStyle = C.muted; ctx.font = font(500, 14);
    ctx.fillText('request lifecycle', 40, 72);
    // scenario progress
    const segs = SC.filter(s => s.tab);
    const x0 = 1010, x1 = 1880, gap = 14, sw = (x1 - x0 - gap * (segs.length - 1)) / segs.length;
    segs.forEach((s, i) => {
      const sx = x0 + i * (sw + gap);
      const f = clamp((t - s.t0) / (s.t1 - s.t0));
      const cur = t >= s.t0 && t < s.t1;
      rr(ctx, sx, 1040, sw, 5, 2.5); ctx.fillStyle = '#e2e8f0'; ctx.fill();
      if (f > 0) { rr(ctx, sx, 1040, Math.max(5, sw * f), 5, 2.5); ctx.fillStyle = cur ? C.blue : '#93c5fd'; ctx.fill(); }
      ctx.textAlign = 'left'; ctx.font = font(cur ? 700 : 500, 13);
      ctx.fillStyle = cur ? C.ink : C.faint;
      ctx.fillText(`${i + 1}  ${s.tab}`, sx, 1028);
    });
    ctx.restore();
  }

  function drawOutro(ctx, t) {
    const a = ss(28.0, 28.5, t);
    if (a <= 0) return;
    ctx.save();
    ctx.fillStyle = `rgba(255,255,255,${0.94 * a})`;
    ctx.fillRect(0, 0, W, H);
    const dy = (1 - ease(a)) * 16;
    ctx.globalAlpha = a;
    ctx.textAlign = 'center';
    ctx.fillStyle = C.ink; ctx.font = font(800, 56);
    ctx.fillText('Every request is one pass of the loop.', W / 2, 430 + dy);
    // flow chips
    const items = ['Request', 'Identity', 'Access', 'State', 'Integrations', 'Response'];
    ctx.font = font(600, 22);
    const widths = items.map(s => ctx.measureText(s).width + 40);
    const arrowW = 46;
    const total = widths.reduce((p, c) => p + c, 0) + arrowW * (items.length - 1);
    let cx = W / 2 - total / 2;
    items.forEach((s, i) => {
      const ia = ss(28.15 + i * 0.1, 28.45 + i * 0.1, t);
      ctx.globalAlpha = a * ia;
      const first = i === 0, last = i === items.length - 1;
      const bg = first ? C.blue : last ? C.green : C.blueSoft;
      const fg = first || last ? '#fff' : C.blueDeep;
      rr(ctx, cx, 492 + dy, widths[i], 46, 23); ctx.fillStyle = bg; ctx.fill();
      if (!first && !last) { ctx.strokeStyle = rgba(C.blueEdge, 0.4); ctx.lineWidth = 1.5; ctx.stroke(); }
      ctx.fillStyle = fg; ctx.textBaseline = 'middle'; ctx.fillText(s, cx + widths[i] / 2, 515.5 + dy); ctx.textBaseline = 'alphabetic';
      cx += widths[i];
      if (!last) {
        ctx.strokeStyle = C.faint; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(cx + 10, 515 + dy); ctx.lineTo(cx + arrowW - 12, 515 + dy); ctx.stroke();
        arrow(ctx, cx + arrowW - 8, 515 + dy, 1, 0, 10, C.faint);
        cx += arrowW;
      }
    });
    ctx.globalAlpha = a * ss(28.6, 29.0, t);
    ctx.fillStyle = C.muted; ctx.font = font(500, 24);
    ctx.fillText('The app’s refresh rate is how fast the model completes each loop.', W / 2, 610 + dy);
    ctx.restore();
  }

  function drawScene(ctx, t) {
    t = clamp(t, 0, DUR - 1e-6);
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'alphabetic';
    drawChrome(ctx, t);
    drawBanner(ctx, t);
    drawEdges(ctx, t);
    drawSimpleNodes(ctx, t);
    drawQueue(ctx, t);
    drawObs(ctx, t);
    drawDB(ctx, t);
    drawCore(ctx, t);
    drawChips(ctx, t);
    drawInspector(ctx, t);
    drawPackets(ctx, t);
    drawOutro(ctx, t);
    ctx.restore();
  }

  window.SCENE = { W, H, DUR, drawScene };
})();

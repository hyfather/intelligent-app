// The Intelligent App — a hand-drawn explainer.
// Deterministic: drawScene(ctx, t) renders the frame at time t (seconds).
// The diagram is revealed piece by piece: basic request path first, then each
// surrounding system is introduced with its own short example. People build the
// product; the loop runs the site and keeps it safe.
(function () {
  'use strict';
  const W = 1920, H = 1080;
  const HAND = 'Excalifont, "Segoe Print", "Comic Sans MS", cursive';
  const SERIF = '"Instrument Serif", Georgia, "Times New Roman", serif';
  const C = {
    ink: '#1e1e1e', soft: '#495057', faint: '#868e96',
    blue: '#1971c2', blueFill: '#a5d8ff', green: '#2f9e44', red: '#e03131', orange: '#e8590c',
  };
  const ANCHOR_Y = 455; // screen y the camera centres on (leaves room for captions)

  // ---------- math ----------
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, u) => a + (b - a) * u;
  const ss = (a, b, t) => { const u = clamp((t - a) / (b - a)); return u * u * (3 - 2 * u); };
  const ease = u => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
  const prog = (t, t0, d) => clamp((t - t0) / d);
  const rgba = (h, a) => { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };

  function mulberry(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  let SEED = 20261128;
  const nextRng = () => { SEED = (Math.imul(SEED, 1664525) + 1013904223) >>> 0; return mulberry(SEED); };
  function noise1(r) {
    const tab = Array.from({ length: 64 }, () => r() * 2 - 1);
    return x => {
      const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
      return lerp(tab[((i % 64) + 64) % 64], tab[(((i + 1) % 64) + 64) % 64], u);
    };
  }

  // ---------- sketchy strokes ----------
  // A stroke is a polyline with cumulative lengths so any leading fraction can be drawn ("pen on paper").
  function mkStroke(pts) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, cum, total: cum[cum.length - 1] };
  }
  function drawStroke(ctx, s, f0, f1) {
    if (f1 <= f0 || s.total === 0) return;
    const a = f0 * s.total, b = f1 * s.total;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < s.pts.length - 1; i++) {
      const l0 = s.cum[i], l1 = s.cum[i + 1];
      if (l1 < a || l1 === l0) continue;
      if (l0 > b) break;
      const ua = clamp((a - l0) / (l1 - l0)), ub = clamp((b - l0) / (l1 - l0));
      const p = s.pts[i], q = s.pts[i + 1];
      if (!started) { ctx.moveTo(lerp(p[0], q[0], ua), lerp(p[1], q[1], ua)); started = true; }
      ctx.lineTo(lerp(p[0], q[0], ub), lerp(p[1], q[1], ub));
    }
    ctx.stroke();
  }
  // A shape is several strokes, each drawn during its own slice [a, b] of the shape's progress.
  function drawShape(ctx, shape, p) {
    if (p <= 0) return;
    for (const part of shape.parts) drawStroke(ctx, part.s, 0, clamp((p - part.a) / (part.b - part.a)));
  }
  // Displace a polyline along its normals with smooth noise: the hand wobble.
  function wobble(pts, r, amp, wl = 95) {
    const n1 = noise1(r), n2 = noise1(r), ph1 = r() * 50, ph2 = r() * 50;
    const ox = (r() * 2 - 1) * 0.7, oy = (r() * 2 - 1) * 0.7;
    let s = 0;
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let tx = b[0] - a[0], ty = b[1] - a[1];
      const l = Math.hypot(tx, ty) || 1;
      tx /= l; ty /= l;
      if (i > 0) s += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
      const d = amp * (n1(s / wl + ph1) + 0.35 * n2(s / (wl * 0.27) + ph2));
      out.push([p[0] - ty * d + ox, p[1] + tx * d + oy]);
    }
    return mkStroke(out);
  }
  function quadPts(a, c, b, n) {
    const out = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n, v = 1 - u;
      out.push([v * v * a[0] + 2 * v * u * c[0] + u * u * b[0], v * v * a[1] + 2 * v * u * c[1] + u * u * b[1]]);
    }
    return out;
  }
  function twoPass(mk) { return { parts: [{ s: mk(), a: 0, b: 0.72 }, { s: mk(), a: 0.28, b: 1 }] }; }
  function roughCurve(a, c, b, amp = 1.3) {
    const r = nextRng();
    const n = Math.max(6, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 7));
    const j = () => (r() * 2 - 1) * 1.3;
    return twoPass(() => wobble(quadPts([a[0] + j(), a[1] + j()], [c[0] + j() * 2, c[1] + j() * 2], [b[0] + j(), b[1] + j()], n), r, amp));
  }
  const roughLine = (a, b, amp = 1.1) => roughCurve(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b, amp);
  function loopFrom(pts, startFrac, overshoot) {
    const n = pts.length, s = Math.floor(startFrac * n), out = [];
    for (let k = 0; k < n + overshoot; k++) out.push(pts[(s + k) % n]);
    return out;
  }
  function rectPts(x, y, w, h, rad) {
    const pts = [], step = 6;
    const line = (x0, y0, x1, y1) => { const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / step)); for (let i = 0; i < n; i++) pts.push([lerp(x0, x1, i / n), lerp(y0, y1, i / n)]); };
    const arc = (cx, cy, a0) => { const n = Math.max(3, Math.round((rad * Math.PI / 2) / step)); for (let i = 0; i < n; i++) { const a = a0 + (i / n) * Math.PI / 2; pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]); } };
    line(x + rad, y, x + w - rad, y); arc(x + w - rad, y + rad, -Math.PI / 2);
    line(x + w, y + rad, x + w, y + h - rad); arc(x + w - rad, y + h - rad, 0);
    line(x + w - rad, y + h, x + rad, y + h); arc(x + rad, y + h - rad, Math.PI / 2);
    line(x, y + h - rad, x, y + rad); arc(x + rad, y + rad, Math.PI);
    return pts;
  }
  function roughRect(x, y, w, h, rad, amp = 1.7) {
    const r = nextRng(), base = rectPts(x, y, w, h, rad);
    let k = 0;
    return twoPass(() => wobble(loopFrom(base, k++ ? 0.42 + r() * 0.2 : r() * 0.12, 3), r, amp));
  }
  function ellipsePts(cx, cy, rx, ry, a0, a1) {
    const n = Math.max(8, Math.round((Math.abs(a1 - a0) * Math.max(rx, ry)) / 5)), out = [];
    for (let i = 0; i <= n; i++) { const a = lerp(a0, a1, i / n); out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
    return out;
  }
  function roughEllipse(cx, cy, rx, ry, amp = 1.2, a0 = -Math.PI * 0.6, sweep = Math.PI * 2.08) {
    const r = nextRng();
    return twoPass(() => { const s = a0 + (r() - 0.5) * 0.5; return wobble(ellipsePts(cx, cy, rx, ry, s, s + sweep), r, amp, 60); });
  }
  function arrowHead(tip, ang, size = 19) {
    const r = nextRng(), parts = [];
    for (const da of [0.44, -0.44]) {
      const from = [tip[0] - size * Math.cos(ang + da), tip[1] - size * Math.sin(ang + da)];
      parts.push({ s: wobble(quadPts(from, [(from[0] + tip[0]) / 2, (from[1] + tip[1]) / 2], tip, 4), r, 0.5), a: parts.length * 0.4, b: 0.6 + parts.length * 0.4 });
    }
    return { parts };
  }
  function polyShape(points, amp = 0.8) { // connected strokes, e.g. a tick
    const r = nextRng(), parts = [], n = points.length - 1;
    for (let i = 0; i < n; i++) {
      const a = points[i], b = points[i + 1];
      parts.push({ s: wobble(quadPts(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b, 5), r, amp, 40), a: i / n, b: (i + 1) / n });
    }
    return { parts };
  }

  // ---------- layout (world coordinates) ----------
  const NODES = {
    users:   { x: 330,  y: 150,  w: 300, h: 86,  lines: ['Users & Agents'] },
    fe:      { x: 330,  y: 380,  w: 300, h: 110, lines: ['Frontend or', 'Mobile App'] },
    queue:   { x: 330,  y: 640,  w: 230, h: 200, lines: ['Queue'], labelDy: -38 },
    core:    { x: 960,  y: 580,  w: 460, h: 560, core: true },
    db:      { x: 960,  y: 1010, w: 170, h: 120, lines: ['DB'], db: true },
    support: { x: 1790, y: 790,  w: 320, h: 96,  lines: ['Support Portal API'] },
    third:   { x: 1650, y: 1000, w: 300, h: 96,  lines: ['3rd Party APIs'] },
    obs:     { x: 1810, y: 580,  w: 340, h: 110, lines: ['Observability &', 'Analytics API'] },
    deploy:  { x: 1720, y: 370,  w: 320, h: 110, lines: ['Deployment API', '(Production)'] },
    github:  { x: 1640, y: 150,  w: 320, h: 110, lines: ['GitHub, CI,', 'Sandbox API'] },
    team:    { x: 2130, y: 150,  w: 330, h: 110, lines: ['Product & Engineering', 'teams'] },
  };
  const EDGES = {
    'users-fe':     { from: 'users', to: 'fe',      a: [330, 198],  b: [330, 320],  bend: 7,   arrows: 'b' },
    'fe-queue':     { from: 'fe',    to: 'queue',   a: [330, 440],  b: [330, 535],  bend: -5,  arrows: 'both' },
    'queue-core':   { from: 'queue', to: 'core',    a: [450, 640],  b: [725, 640],  bend: 9,   arrows: 'both' },
    'core-db':      { from: 'core',  to: 'db',      a: [960, 865],  b: [960, 943],  bend: 0,   arrows: 'both', label: ['Manage all state (R+W)'], lp: [990, 912], align: 'left' },
    'support-core': { from: 'support', to: 'core',  a: [1625, 786], b: [1195, 740], bend: 14,  arrows: 'b', label: ['Pull reports of site instability'], lp: [1412, 816] },
    'core-third':   { from: 'core',  to: 'third',   a: [1195, 830], b: [1495, 986], bend: -12, arrows: 'b', label: ['Sandboxed integrations'], lp: [1262, 970] },
    'core-obs':     { from: 'core',  to: 'obs',     a: [1195, 560], b: [1635, 580], bend: -10, arrows: 'b', label: ['See production logs and metrics,', 'business indicators, usage analytics'], lp: [1415, 514] },
    'core-deploy':  { from: 'core',  to: 'deploy',  a: [1195, 440], b: [1555, 386], bend: -8,  arrows: 'b', label: ['Site Reliability'], lp: [1362, 376] },
    'core-github':  { from: 'core',  to: 'github',  a: [1110, 295], b: [1475, 192], bend: -16, arrows: 'b', label: ['Sandboxed execute/modify', 'code functions'], lp: [1196, 164] },
    'team-github':  { from: 'team',  to: 'github',  a: [1960, 150], b: [1805, 150], bend: 6,   arrows: 'b', label: ['git push'], lp: [1882, 124] },
  };
  const edgeBetween = (from, to) => {
    for (const id in EDGES) {
      const e = EDGES[id];
      if (e.from === from && e.to === to) return { e, rev: false };
      if (e.from === to && e.to === from) return { e, rev: true };
    }
    throw new Error(`no edge ${from} -> ${to}`);
  };
  const qpt = (e, u) => { const v = 1 - u; return [v * v * e.a[0] + 2 * v * u * e.c[0] + u * u * e.b[0], v * v * e.a[1] + 2 * v * u * e.c[1] + u * u * e.b[1]]; };

  // ---------- timeline ----------
  const TOK = [], PARK = [], THOUGHT = [], CAPS = [], ACTORS = [], MARKS = [], CAM = [];
  for (const id in NODES) NODES[id].t0 = Infinity;
  for (const id in EDGES) EDGES[id].t0 = Infinity;
  const node = (id, t) => { NODES[id].t0 = t; };
  const edge = (id, t) => { EDGES[id].t0 = t; };
  const cap = (t, text, dur = 3.6) => { const last = CAPS[CAPS.length - 1]; if (last && last.t1 > t - 0.25) last.t1 = t - 0.25; CAPS.push({ t0: t, t1: t + dur, text }); };
  const cam = (t, shot) => CAM.push({ t, x: shot[0], y: shot[1], z: shot[2] });
  const send = (from, to, t0, dur, text, color) => { const r = edgeBetween(from, to); TOK.push({ ...r, from, to, t0, t1: t0 + dur, text, color }); return t0 + dur; };
  const requestIn = (t, hop, text, color = C.blue, park = 0.6) => {
    let x = send('users', 'fe', t, hop, text, color);
    x = send('fe', 'queue', x + 0.2, hop, text, color);
    PARK.push({ t0: x, t1: x + park, text, color });
    return send('queue', 'core', x + park, hop, text, color);
  };
  const responseOut = (t, hop, text, color) => {
    let x = send('core', 'queue', t, hop, text, color);
    x = send('queue', 'fe', x + 0.2, hop, text, color);
    return send('fe', 'users', x + 0.2, hop, text, color);
  };
  const think = (slot, t, q, o = {}) => { const th = { slot, t, q, out: Infinity, ...o }; THOUGHT.push(th); return th; };
  const clearThoughts = t => { for (const th of THOUGHT) if (th.out === Infinity) th.out = t; };
  const actor = (kind, lines, t) => ACTORS.push({ kind, lines, t0: t, out: Infinity });
  const actorOut = t => { ACTORS[ACTORS.length - 1].out = t; };
  const UNDER = []; // hand-drawn underline beneath whichever goal is in play
  const underline = (goal, t) => UNDER.push({ goal, t0: t, out: Infinity });
  const underlineOut = t => { for (const u of UNDER) if (u.out === Infinity) u.out = t; };

  // camera shots: [world x, world y, zoom]
  const SHOT = {
    users:  [400, 250, 1.3],
    left:   [470, 420, 1.0],
    basic:  [640, 600, 0.84],
    path:   [560, 425, 1.18],
    think:  [900, 655, 1.06],
    vendor: [1440, 720, 0.97],
    git:    [1600, 430, 0.92],
    watch:  [1465, 520, 1.0],
    all:    [1172, 588, 0.81],
  };
  const drift = (s, k) => [s[0], s[1], s[2] * k];
  let goalsT = Infinity, sparkT = [Infinity, Infinity, Infinity], deployOkT = Infinity, ambientT = Infinity, creditT = Infinity, endT = Infinity;

  (function script() {
    // --- the basic path draws itself ---
    cam(4.6, SHOT.users); cam(8.4, drift(SHOT.users, 1.03));
    node('users', 5.0);
    cap(5.4, 'Every visit begins with a request, from a person or an AI agent.', 3.4);
    edge('users-fe', 6.8); node('fe', 7.3);
    edge('fe-queue', 8.8); node('queue', 9.3);
    cam(11.6, SHOT.left);
    cap(9.4, 'The app passes each request into a queue.', 3.4);
    edge('queue-core', 11.8); node('core', 12.4);
    cam(12.4, drift(SHOT.left, 1.0)); cam(16.2, SHOT.basic);
    cap(13.3, 'At the center, a model runs in a loop.', 3.5);
    goalsT = 16.6;
    cap(17.2, 'It has two jobs: keep the site up, and carry out the business logic.', 3.9);
    edge('core-db', 20.6); node('db', 21.1);
    cap(21.6, 'It reads and writes all of the app\u2019s state in one database.', 3.4);
    cam(25.4, drift(SHOT.basic, 1.02));

    // --- 1: Alice reads her order (goal 2: execute the business logic) ---
    actor('person', ['alice'], 25.2);
    cap(25.4, 'Alice wants to see her order.', 3.2);
    cam(25.6, drift(SHOT.basic, 1.02)); cam(28.4, SHOT.path);
    let x = requestIn(27.4, 1.2, 'GET /orders/1042');                          // reaches the core ≈ 31.8
    cap(29.6, 'Her request waits its turn, then reaches the loop.', 3.4);
    cam(x - 1.4, drift(SHOT.path, 1.02)); cam(x + 1.6, SHOT.think);
    underline(2, x + 0.3);
    think(0, x + 0.6, 'who is asking?', { a: 'alice', ta: x + 1.6, mark: 'ok', tm: x + 2.1 });
    cap(x + 1.5, 'First, the model works out who is asking.', 3.4);
    think(1, x + 3.9, 'is it her order?', { a: 'yes', ta: x + 6.5, mark: 'ok', tm: x + 6.9 });
    send('core', 'db', x + 4.5, 0.8, null, C.blue); send('db', 'core', x + 5.5, 0.8, null, C.blue);
    cap(x + 5.3, 'It reads the order, and checks that it is hers.', 3.5);
    think(2, x + 8.1, 'write the reply');
    cap(x + 9.3, 'Then it writes the HTTP response itself.', 3.5);
    cam(x + 9.6, drift(SHOT.think, 1.02)); cam(x + 12.4, SHOT.path);
    x = responseOut(x + 9.9, 1.2, '200 OK', C.green);
    cap(x - 0.6, 'A request comes in. A response goes out.', 3.4);
    clearThoughts(x + 0.8); actorOut(x + 2.6);
    let T = x + 3.6;

    // --- 2: keeping it safe: Alice's login, but from an unfamiliar IP ---
    actor('person', ['alice?', 'unknown IP'], T);
    cap(T + 0.2, 'Running a site also means keeping it safe.', 3.4);
    cam(T + 0.2, drift(SHOT.path, 1.02));
    x = requestIn(T + 1.6, 1.0, 'POST /account/email', C.blue, 0.5);
    cap(T + 3.9, 'A request arrives with Alice\u2019s login, asking to change her email.', 3.8);
    cam(x - 1.2, drift(SHOT.path, 1.03)); cam(x + 1.6, SHOT.think);
    think(0, x + 0.4, 'who is asking?', { a: 'alice', ta: x + 1.2, mark: 'ok', tm: x + 1.6 });
    think(1, x + 2.8, 'from where?', { a: 'unknown IP', ta: x + 5.1, mark: 'warn', tm: x + 5.5 });
    send('core', 'db', x + 3.3, 0.7, null, C.blue); send('db', 'core', x + 4.2, 0.7, null, C.blue);
    cap(x + 2.8, 'The login is valid. But the call comes from an unfamiliar IP address.', 4.0);
    think(2, x + 6.3, 'her usual country?', { a: 'no', ta: x + 7.2, mark: 'fail', tm: x + 7.6 });
    cap(x + 7.2, 'It is not where she usually signs in from.', 3.3);
    think(3, x + 8.6, 'ask for proof first');
    cap(x + 10.8, 'So the loop asks for proof, and changes nothing.', 3.6);
    cam(x + 9.6, drift(SHOT.think, 1.02)); cam(x + 12.4, SHOT.path);
    x = responseOut(x + 10.0, 1.0, '401 verify it is you', C.orange);
    clearThoughts(x + 0.9); actorOut(x + 1.4);
    T = x + 2.4;

    // --- 3: vendors, behind sandboxed integrations ---
    cap(T, 'Some requests need services outside the app.', 3.5);
    cam(T + 0.3, drift(SHOT.path, 1.02)); cam(T + 3.5, SHOT.vendor);
    edge('core-third', T + 2.4); node('third', T + 3.0);
    cap(T + 4.2, 'It reaches those vendors through sandboxed integrations.', 3.7);
    cap(T + 8.4, 'A shopping agent places an order.', 3.2);
    x = send('queue', 'core', T + 8.8, 1.3, 'POST /orders  (agent)', C.blue);
    think(0, x + 0.4, 'who is asking?', { a: 'an agent', ta: x + 1.2, mark: 'ok', tm: x + 1.7 });
    think(1, x + 2.5, 'may it buy?', { a: 'yes', ta: x + 4.6, mark: 'ok', tm: x + 5.0 });
    send('core', 'db', x + 2.9, 0.7, null, C.blue); send('db', 'core', x + 3.8, 0.7, null, C.blue);
    cap(x + 2.0, 'The loop checks what the agent is allowed to do.', 3.5);
    think(2, x + 5.8, 'charge the card', { mark: 'ok', tm: x + 8.9 });
    send('core', 'third', x + 6.3, 1.3, 'charge $48', C.blue); send('third', 'core', x + 7.9, 0.8, null, C.green);
    cap(x + 6.0, 'It charges the card through a payment vendor.', 3.5);
    think(3, x + 9.5, 'save the order', { mark: 'ok', tm: x + 10.6 });
    send('core', 'db', x + 9.7, 0.7, null, C.blue);
    cap(x + 9.9, 'Then it saves the order, and answers.', 3.4);
    x = send('core', 'queue', x + 11.2, 1.3, '201 Created', C.green);
    clearThoughts(x + 0.6);
    cam(x + 0.8, drift(SHOT.vendor, 1.02));
    T = x + 1.6;

    // --- 4: people build the product; the loop only runs it ---
    underlineOut(T);
    cap(T, 'The loop does not build the product. People do.', 3.7);
    cam(T + 0.4, drift(SHOT.vendor, 1.02)); cam(T + 3.6, SHOT.git);
    node('team', T + 2.2); node('github', T + 3.0); edge('team-github', T + 3.9);
    cap(T + 4.2, 'Product and engineering teams push new features and new logic through git.', 4.3);
    send('team', 'github', T + 5.8, 1.2, 'new feature', C.ink);
    edge('core-github', T + 8.2);
    cap(T + 9.0, 'The loop only runs that code, inside a sandbox.', 3.7);
    send('core', 'github', T + 10.2, 0.9, null, C.blue); send('github', 'core', T + 11.3, 0.9, null, C.blue);
    cam(T + 12.8, drift(SHOT.git, 1.02));
    T = T + 13.2;

    // --- 5: goal 1, keep the site up ---
    cap(T, 'Its other job is to keep the site up.', 3.4);
    underline(1, T + 0.5);
    cam(T + 3.4, SHOT.watch);
    edge('core-obs', T + 1.8); node('obs', T + 2.4);
    cap(T + 3.9, 'It watches the logs, the metrics and the business numbers.', 3.8);
    sparkT = [T + 4.4, T + 6.2, T + 19.9];
    send('obs', 'core', T + 7.4, 0.9, null, C.red);
    think(0, T + 8.5, 'errors are rising', { mark: 'warn', tm: T + 9.2 });
    node('support', T + 8.8); edge('support-core', T + 9.6);
    cap(T + 8.6, 'It also pulls in reports of trouble from the support portal.', 4.0);
    send('support', 'core', T + 11.2, 1.5, 'checkout is failing', C.orange);
    send('support', 'core', T + 12.4, 1.5, 'cannot pay', C.orange);
    think(1, T + 13.0, 'people report it too', { mark: 'warn', tm: T + 14.0 });
    cap(T + 13.2, 'Both point to the latest release.', 3.2);
    think(2, T + 14.8, 'began with the last release');
    edge('core-deploy', T + 15.8); node('deploy', T + 16.4);
    cap(T + 16.8, 'So it rolls production back, and the site recovers.', 3.9);
    think(3, T + 17.6, 'roll it back', { mark: 'ok', tm: T + 19.6 });
    send('core', 'deploy', T + 18.1, 1.3, 'roll back', C.blue);
    deployOkT = T + 19.5;
    clearThoughts(T + 22.2);
    cam(T + 22.0, drift(SHOT.watch, 1.02));
    T = T + 22.4;

    // --- finale: pull back to the whole picture ---
    cam(T + 5.0, SHOT.all);
    underline(2, T + 4.2);
    ambientT = T + 3.2;
    cap(T + 3.0, 'People build the product. The loop runs the site and keeps it safe.', 4.5);
    cap(T + 8.1, 'The faster the model thinks, the faster the app responds.', 4.2);
    creditT = T + 8.5;
    endT = T + 12.8;
    cam(endT + 1, drift(SHOT.all, 0.985));
  })();
  const DUR = Math.ceil((endT + 1.1) * 10) / 10;

  // ambient traffic for the wide shot
  (function ambient() {
    const sides = [['db', true], ['third', false], ['obs', false], ['support', true], ['db', true], ['deploy', false], ['github', true], ['db', true]];
    let i = 0;
    for (let s = ambientT; s < DUR - 2.6; s += 0.85, i++) {
      let x = send('users', 'fe', s, 0.5, null, C.blue);
      x = send('fe', 'queue', x, 0.5, null, C.blue);
      x = send('queue', 'core', x, 0.5, null, C.blue);
      const [dst, back] = sides[i % sides.length];
      x = send('core', dst, x + 0.05, 0.5, null, C.blue);
      if (back) x = send(dst, 'core', x + 0.05, 0.5, null, C.blue);
      x = send('core', 'queue', x + 0.05, 0.5, null, C.green);
      x = send('queue', 'fe', x, 0.5, null, C.green);
      send('fe', 'users', x, 0.5, null, C.green);
    }
  })();

  // ---------- build all shapes once (needs fonts for measuring notes) ----------
  let built = false;
  const MARKSHAPE = {};
  function build(ctx) {
    built = true;
    for (const id in NODES) {
      const n = NODES[id], x = n.x - n.w / 2, y = n.y - n.h / 2;
      if (n.db) {
        const top = y + 15, bot = y + n.h - 15, rx = n.w / 2, r = nextRng();
        const e1 = roughEllipse(n.x, top, rx, 15, 1.0);
        const side = (sx) => wobble(quadPts([sx, top], [sx, (top + bot) / 2], [sx, bot], 12), r, 1.0);
        const arc = () => wobble(ellipsePts(n.x, bot, rx, 15, 0, Math.PI), r, 1.0, 60);
        n.shape = { parts: [
          { s: e1.parts[0].s, a: 0, b: 0.35 }, { s: e1.parts[1].s, a: 0.1, b: 0.45 },
          { s: side(x), a: 0.35, b: 0.6 }, { s: side(x + n.w), a: 0.4, b: 0.65 },
          { s: arc(), a: 0.6, b: 0.9 }, { s: arc(), a: 0.7, b: 1 },
        ] };
      } else {
        n.shape = roughRect(x, y, n.w, n.h, n.core ? 38 : 22, n.core ? 2.2 : 1.7);
      }
      if (n.core) {
        // marker-style colouring-in: one long zigzag, clipped to the box
        const r = nextRng(), pts = [];
        let row = 0;
        for (let yy = y - 30; yy < y + n.h + 60; yy += 36, row++) {
          const j = () => (r() * 2 - 1) * 7;
          const L = [x - 50 + j(), yy + 16 + j()], R = [x + n.w + 50 + j(), yy - 16 + j()];
          if (row % 2 === 0) pts.push(L, R); else pts.push(R, L);
        }
        n.fillStroke = mkStroke(pts);
        // ∞
        const inf = [], A = 30, cx = n.x, cy = y + 52;
        for (let i = 0; i <= 90; i++) { const th = (i / 90) * Math.PI * 2 + Math.PI / 2, d = 1 + Math.sin(th) ** 2; inf.push([cx + (A * Math.cos(th)) / d, cy + (A * Math.sin(th) * Math.cos(th)) / d]); }
        const ri = nextRng();
        n.inf = twoPass(() => wobble(inf, ri, 0.8, 50));
        n.divider = roughLine([x + 40, y + 300], [x + n.w - 40, y + 300], 0.9);
      }
    }
    for (const id in EDGES) {
      const e = EDGES[id];
      const mx = (e.a[0] + e.b[0]) / 2, my = (e.a[1] + e.b[1]) / 2, dx = e.b[0] - e.a[0], dy = e.b[1] - e.a[1], l = Math.hypot(dx, dy);
      e.c = [mx - (dy / l) * e.bend, my + (dx / l) * e.bend];
      e.shape = roughCurve(e.a, e.c, e.b, 1.2);
      e.headB = arrowHead(e.b, Math.atan2(e.b[1] - e.c[1], e.b[0] - e.c[0]));
      if (e.arrows === 'both') e.headA = arrowHead(e.a, Math.atan2(e.a[1] - e.c[1], e.a[0] - e.c[0]));
    }
    // underlines for the two goals
    ctx.font = `25px ${HAND}`;
    for (const u of UNDER) {
      const c = NODES.core, w = ctx.measureText(u.goal === 1 ? '1. Keep the site up' : '2. Execute core business logic').width;
      const yy = c.y - c.h / 2 + (u.goal === 1 ? 245 : 279);
      u.shape = roughLine([c.x - w / 2 - 4, yy], [c.x + w / 2 + 4, yy + 1], 0.9);
    }
    // notes carried along the arrows
    ctx.font = `25px ${HAND}`;
    const noteCache = {};
    for (const k of [...TOK, ...PARK]) {
      if (!k.text) continue;
      if (!noteCache[k.text]) { const w = ctx.measureText(k.text).width + 36; noteCache[k.text] = { w, shape: roughRect(-w / 2, -22, w, 44, 12, 1.0) }; }
      k.note = noteCache[k.text];
    }
    // ticks, crosses, exclamation marks for the model's notes
    for (const th of THOUGHT) {
      if (th.mark === 'ok') th.markShape = polyShape([[0, 2], [7, 10], [21, -9]]);
      else if (th.mark === 'fail') th.markShape = { parts: [...polyShape([[2, -8], [18, 9]]).parts.map(p => ({ ...p, a: 0, b: 0.5 })), ...polyShape([[18, -8], [2, 9]]).parts.map(p => ({ ...p, a: 0.5, b: 1 }))] };
      else if (th.mark === 'warn') th.markShape = { parts: [...polyShape([[10, -11], [10, 3]]).parts.map(p => ({ ...p, a: 0, b: 0.6 })), ...polyShape([[10, 9], [10.5, 10.5]]).parts.map(p => ({ ...p, a: 0.6, b: 1 }))] };
    }
    // actors beside "Users & Agents"
    for (const a of ACTORS) {
      if (a.kind === 'person') {
        const r = nextRng();
        a.shape = { parts: [
          ...roughEllipse(100, 112, 15, 15, 0.7).parts.map((p, i) => ({ s: p.s, a: i * 0.1, b: 0.45 + i * 0.1 })),
          { s: wobble(ellipsePts(100, 172, 30, 30, Math.PI, Math.PI * 2), r, 0.9, 50), a: 0.5, b: 0.9 },
          { s: wobble(ellipsePts(100, 172, 30, 30, Math.PI, Math.PI * 2), r, 0.9, 50), a: 0.6, b: 1 },
        ] };
        a.nameY = 206;
      } else {
        const head = roughRect(77, 100, 46, 38, 9, 0.9);
        a.shape = { parts: [
          ...head.parts.map((p, i) => ({ s: p.s, a: i * 0.1, b: 0.5 + i * 0.1 })),
          ...polyShape([[100, 100], [100, 84]]).parts.map(p => ({ s: p.s, a: 0.6, b: 0.75 })),
          ...polyShape([[90, 128], [110, 128]]).parts.map(p => ({ s: p.s, a: 0.8, b: 1 })),
        ] };
        a.dots = [[100, 81, 3.2], [90, 115, 2.6], [110, 115, 2.6]];
        a.nameY = 168;
      }
    }
    // error-rate sparkline under the observability box
    const r = nextRng(), nz = noise1(r);
    const calm = [], spike = [], rec = [];
    for (let xx = 1650; xx <= 1772; xx += 6) calm.push([xx, 699 + nz(xx / 14) * 3.5]);
    for (let xx = 1772; xx <= 1866; xx += 6) { const u = (xx - 1772) / 94; spike.push([xx, 699 - 44 * u * u * (3 - 2 * u) + nz(xx / 7) * 7 * u]); }
    for (let xx = 1866; xx <= 1974; xx += 6) { const u = Math.min(1, (xx - 1866) / 40); rec.push([xx, 655 + 44 * u * u * (3 - 2 * u) + nz(xx / 14) * 3.5]); }
    spike[0] = calm[calm.length - 1]; rec[0] = spike[spike.length - 1];
    MARKSHAPE.calm = mkStroke(calm); MARKSHAPE.spike = mkStroke(spike); MARKSHAPE.rec = mkStroke(rec);
    MARKSHAPE.deployOk = polyShape([[1890, 318], [1899, 330], [1920, 300]], 0.9);
    // title ∞
    const tin = [], A = 70;
    for (let i = 0; i <= 120; i++) { const th = (i / 120) * Math.PI * 2 + Math.PI / 2, d = 1 + Math.sin(th) ** 2; tin.push([960 + (A * Math.cos(th)) / d, 392 + (A * Math.sin(th) * Math.cos(th)) / d]); }
    const rt = nextRng();
    MARKSHAPE.titleInf = twoPass(() => wobble(tin, rt, 1.2, 70));
  }

  // ---------- text ----------
  // Handwriting appears left to right, as if being written.
  function hand(ctx, txt, x, y, size, color, align = 'center', p = 1) {
    ctx.font = `${size}px ${HAND}`;
    const w = ctx.measureText(txt).width;
    if (p <= 0) return w;
    const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    ctx.save();
    if (p < 1) { ctx.beginPath(); ctx.rect(x0 - 6, y - size * 1.15, (w + 12) * p, size * 1.7); ctx.clip(); }
    ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(txt, x0, y);
    ctx.restore();
    return w;
  }

  // ---------- drawing the world ----------
  function tokensOn(e, t) { // strongest ink tint for an arrow
    let best = 0, color = null;
    for (const k of TOK) {
      if (k.e !== e) continue;
      const a = ss(k.t0 - 0.15, k.t0 + 0.1, t) * (1 - ss(k.t1 + 0.1, k.t1 + 0.9, t));
      if (a > best) { best = a; color = k.color; }
    }
    return { a: best, color };
  }
  function arrival(id, t) {
    let best = null;
    for (const k of TOK) {
      if (k.to !== id) continue;
      const dt = t - k.t1;
      if (dt >= 0 && dt < 1.0 && (!best || dt < best.dt)) best = { dt, color: k.color, strong: !!k.text };
    }
    return best;
  }

  function drawEdges(ctx, t) {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const id in EDGES) {
      const e = EDGES[id];
      if (t < e.t0) continue;
      const p = ease(prog(t, e.t0, 0.9)), ph = ease(prog(t, e.t0 + 0.8, 0.35));
      ctx.strokeStyle = C.ink; ctx.lineWidth = 2.3;
      drawShape(ctx, e.shape, p);
      drawShape(ctx, e.headB, ph);
      if (e.headA) drawShape(ctx, e.headA, ph);
      const act = tokensOn(e, t);
      if (act.a > 0.01) {
        ctx.save();
        ctx.globalAlpha = act.a * 0.9; ctx.strokeStyle = act.color; ctx.lineWidth = 3.2;
        drawShape(ctx, e.shape, 1); drawShape(ctx, e.headB, 1); if (e.headA) drawShape(ctx, e.headA, 1);
        ctx.restore();
      }
      if (e.label) e.label.forEach((ln, i) => hand(ctx, ln, e.lp[0], e.lp[1] + i * 28, 22, C.ink, e.align || 'center', prog(t, e.t0 + 1.0 + i * 0.45, 0.7)));
    }
  }

  function drawNodes(ctx, t) {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const id in NODES) {
      const n = NODES[id];
      if (t < n.t0 || n.core) continue;
      ctx.strokeStyle = C.ink; ctx.lineWidth = 2.4;
      drawShape(ctx, n.shape, ease(prog(t, n.t0, 1.1)));
      const hit = arrival(id, t);
      if (hit) {
        ctx.save();
        ctx.globalAlpha = (1 - hit.dt) * (hit.strong ? 0.95 : 0.5); ctx.strokeStyle = hit.color; ctx.lineWidth = 3.4;
        drawShape(ctx, n.shape, 1);
        ctx.restore();
      }
      const two = n.lines.length === 2, size = two ? 27 : 30;
      const base = n.y + (n.labelDy || 0) + (n.db ? 22 : two ? -7 : 10);
      n.lines.forEach((ln, i) => hand(ctx, ln, n.x, base + i * 35, size, C.ink, 'center', prog(t, n.t0 + 0.6 + i * 0.4, 0.7)));
    }
  }

  // how much "thinking" has happened by time t: drives the dot that circles the ∞
  const thinkSpans = () => { const s = []; for (const th of THOUGHT) { const last = s[s.length - 1]; if (last && th.t <= last[1] + 0.01) last[1] = Math.max(last[1], th.out); else s.push([th.t, th.out]); } return s; };
  let SPANS = null;
  function loopPhase(t) {
    if (!SPANS) SPANS = thinkSpans();
    let ph = 0.9 * t;
    for (const [a, b] of SPANS) ph += 3.6 * Math.max(0, Math.min(t, b) - a);
    return ph;
  }

  function drawCore(ctx, t) {
    const n = NODES.core;
    if (t < n.t0) return;
    const x = n.x - n.w / 2, y = n.y - n.h / 2;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const pf = prog(t, n.t0 + 0.7, 1.7);
    if (pf > 0) {
      ctx.save();
      ctx.beginPath(); ctx.roundRect(x + 2, y + 2, n.w - 4, n.h - 4, 36); ctx.clip();
      ctx.strokeStyle = C.blueFill; ctx.lineWidth = 60;
      drawStroke(ctx, n.fillStroke, 0, ease(pf));
      ctx.restore();
    }
    ctx.strokeStyle = C.blue; ctx.lineWidth = 2.7;
    drawShape(ctx, n.shape, ease(prog(t, n.t0, 1.3)));
    const hit = arrival('core', t);
    if (hit && hit.strong) { ctx.save(); ctx.globalAlpha = (1 - hit.dt) * 0.9; ctx.strokeStyle = hit.color; ctx.lineWidth = 4; drawShape(ctx, n.shape, 1); ctx.restore(); }

    const pi = prog(t, n.t0 + 1.7, 0.9);
    ctx.strokeStyle = C.blue; ctx.lineWidth = 2.6;
    drawShape(ctx, n.inf, ease(pi));
    if (pi >= 1) {
      const th = loopPhase(t) + Math.PI / 2, d = 1 + Math.sin(th) ** 2;
      ctx.beginPath(); ctx.arc(n.x + (30 * Math.cos(th)) / d, y + 52 + (30 * Math.sin(th) * Math.cos(th)) / d, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = C.blue; ctx.fill();
    }
    hand(ctx, 'Core Agentic Loop', n.x, y + 112, 36, C.blue, 'center', prog(t, n.t0 + 2.2, 0.9));
    hand(ctx, '(Claude Code, Codex, Grok Bot)', n.x, y + 146, 19, C.blue, 'center', prog(t, n.t0 + 2.9, 0.8));
    hand(ctx, 'Goals:', n.x, y + 200, 25, C.blue, 'center', prog(t, goalsT, 0.5));
    hand(ctx, '1. Keep the site up', n.x, y + 236, 25, C.blue, 'center', prog(t, goalsT + 0.6, 0.8));
    hand(ctx, '2. Execute core business logic', n.x, y + 270, 25, C.blue, 'center', prog(t, goalsT + 1.5, 1.0));

    for (const u of UNDER) {
      if (t < u.t0) continue;
      const ua = 1 - ss(u.out, u.out + 0.7, t);
      if (ua <= 0) continue;
      ctx.save(); ctx.globalAlpha = ua; ctx.strokeStyle = C.blue; ctx.lineWidth = 2.6;
      drawShape(ctx, u.shape, ease(prog(t, u.t0, 0.7)));
      ctx.restore();
    }

    // the model's working notes
    let any = false;
    for (const th of THOUGHT) {
      if (t < th.t) continue;
      const alpha = 1 - ss(th.out, th.out + 0.7, t);
      if (alpha <= 0) continue;
      any = true;
      ctx.save();
      ctx.globalAlpha = alpha;
      const yy = y + 352 + th.slot * 50, x0 = x + 34;
      let cx = x0 + hand(ctx, th.q, x0, yy, 25, C.blue, 'left', prog(t, th.t, 0.7)) + 14;
      if (th.wait && t >= th.wait[0] && t < th.wait[1]) {
        const k = 1 + (Math.floor((t - th.wait[0]) * 2.2) % 3);
        ctx.fillStyle = C.blue;
        for (let i = 0; i < k; i++) { ctx.beginPath(); ctx.arc(cx + 2 + i * 12, yy - 4, 2.6, 0, Math.PI * 2); ctx.fill(); }
      }
      if (th.a && t >= th.ta) cx += hand(ctx, th.a, cx, yy, 25, C.ink, 'left', prog(t, th.ta, 0.45)) + 12;
      if (th.markShape && t >= th.tm) {
        ctx.translate(cx, yy - 8);
        ctx.strokeStyle = { ok: C.green, fail: C.red, warn: C.orange }[th.mark]; ctx.lineWidth = 3.2;
        drawShape(ctx, th.markShape, prog(t, th.tm, 0.4));
      }
      ctx.restore();
    }
    void any;
    const pd = prog(t, goalsT + 2.6, 0.7);
    if (pd > 0) { ctx.save(); ctx.setLineDash([7, 9]); ctx.strokeStyle = rgba(C.blue, 0.6); ctx.lineWidth = 1.8; drawStroke(ctx, n.divider.parts[0].s, 0, ease(pd)); ctx.restore(); }
  }

  function drawActors(ctx, t) {
    for (const a of ACTORS) {
      if (t < a.t0) continue;
      const alpha = 1 - ss(a.out, a.out + 0.7, t);
      if (alpha <= 0) continue;
      ctx.save();
      ctx.globalAlpha = alpha; ctx.strokeStyle = C.ink; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
      const p = prog(t, a.t0, 0.9);
      drawShape(ctx, a.shape, p);
      if (a.dots && p > 0.7) { ctx.fillStyle = C.ink; for (const [dx, dy, r] of a.dots) { ctx.beginPath(); ctx.arc(dx, dy, r, 0, Math.PI * 2); ctx.fill(); } }
      a.lines.forEach((ln, i) => hand(ctx, ln, 100, a.nameY + i * 25, 23, C.ink, 'center', prog(t, a.t0 + 0.6 + i * 0.3, 0.5)));
      ctx.restore();
    }
  }

  function drawMarks(ctx, t) {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (t >= sparkT[0]) {
      hand(ctx, 'errors', 1650, 672, 19, C.faint, 'left', prog(t, sparkT[0], 0.5));
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = C.blue; drawStroke(ctx, MARKSHAPE.calm, 0, prog(t, sparkT[0], 1.0));
      ctx.strokeStyle = C.red; drawStroke(ctx, MARKSHAPE.spike, 0, prog(t, sparkT[1], 1.0));
      ctx.strokeStyle = C.green; drawStroke(ctx, MARKSHAPE.rec, 0, prog(t, sparkT[2], 1.2));
    }
    if (t >= deployOkT) { ctx.strokeStyle = C.green; ctx.lineWidth = 3.6; drawShape(ctx, MARKSHAPE.deployOk, prog(t, deployOkT, 0.45)); }
    if (t >= creditT) {
      ctx.save(); ctx.globalAlpha = ss(creditT, creditT + 1, t);
      ctx.font = '500 21px Inter, "Helvetica Neue", Arial, sans-serif'; ctx.fillStyle = C.blue; ctx.textAlign = 'right';
      ctx.fillText('engmanager.substack.com', 2296, 1072);
      ctx.restore();
    }
  }

  function drawNote(ctx, x, y, k, alpha, scale, rot) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot); ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    ctx.beginPath(); ctx.roundRect(-k.note.w / 2, -22, k.note.w, 44, 12); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.strokeStyle = k.color; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
    drawShape(ctx, k.note.shape, 1);
    ctx.font = `25px ${HAND}`; ctx.fillStyle = k.color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(k.text, 0, 1);
    ctx.restore();
  }
  function drawTokens(ctx, t) {
    for (const k of PARK) { // a request waiting its turn inside the queue
      if (t < k.t0 - 0.05 || t > k.t1 + 0.05) continue;
      const a = ss(k.t0 - 0.05, k.t0 + 0.15, t) * (1 - ss(k.t1 - 0.15, k.t1 + 0.05, t));
      drawNote(ctx, NODES.queue.x, NODES.queue.y + 36, k, a, 0.86, 0.02 * Math.sin(t * 2));
    }
    for (const k of TOK) {
      if (t < k.t0 || t > k.t1) continue;
      const lin = (t - k.t0) / (k.t1 - k.t0), u = ease(lin), uu = k.rev ? 1 - u : u;
      const [px, py] = qpt(k.e, uu);
      const a = ss(0, 0.16, lin) * (1 - ss(0.78, 0.98, lin));
      if (k.text) drawNote(ctx, px, py, k, a, lerp(0.8, 1, ss(0, 0.2, lin)), 0.035 * Math.sin(t * 2.3 + k.t0));
      else {
        ctx.save(); ctx.globalAlpha = a;
        ctx.beginPath(); ctx.arc(px, py, 7.5, 0, Math.PI * 2); ctx.fillStyle = k.color; ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.2; ctx.stroke();
        ctx.restore();
      }
    }
  }

  // ---------- screen-space layers ----------
  function camAt(t) {
    if (t <= CAM[0].t) return CAM[0];
    for (let i = 0; i < CAM.length - 1; i++) {
      const a = CAM[i], b = CAM[i + 1];
      if (t <= b.t) {
        const u = ease((t - a.t) / (b.t - a.t));
        return { x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), z: Math.exp(lerp(Math.log(a.z), Math.log(b.z), u)) };
      }
    }
    return CAM[CAM.length - 1];
  }

  function drawTitle(ctx, t) {
    const out = 1 - ss(3.8, 4.5, t);
    if (out <= 0) return;
    ctx.save();
    ctx.globalAlpha = out;
    ctx.strokeStyle = C.blue; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    drawShape(ctx, MARKSHAPE.titleInf, ease(prog(t, 0.4, 1.3)));
    hand(ctx, 'The Intelligent App', W / 2, 566, 104, C.ink, 'center', ease(prog(t, 1.0, 1.4)));
    ctx.globalAlpha = out * ss(2.2, 3.0, t);
    ctx.font = `italic 46px ${SERIF}`; ctx.fillStyle = C.soft; ctx.textAlign = 'center';
    ctx.fillText('a web app with an agent at its core', W / 2, 676);
    ctx.restore();
  }

  function drawCaptions(ctx, t) {
    // soft white floor so the drawing never collides with the words
    const g = ctx.createLinearGradient(0, 868, 0, 948);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,1)');
    ctx.fillStyle = g; ctx.fillRect(0, 868, W, 80);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 948, W, H - 948);
    for (const c of CAPS) {
      const a = ss(c.t0, c.t0 + 0.55, t) * (1 - ss(c.t1 - 0.45, c.t1, t));
      if (a <= 0) continue;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = `46px ${SERIF}`; ctx.fillStyle = C.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(c.text, W / 2, 1006 + (1 - ease(ss(c.t0, c.t0 + 0.6, t))) * 8);
      ctx.restore();
    }
  }

  function drawScene(ctx, t) {
    if (!built) build(ctx);
    t = clamp(t, 0, DUR - 1e-6);
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    if (t < 4.6) drawTitle(ctx, t);
    if (t >= 4.5) {
      const cam = camAt(t);
      ctx.save();
      ctx.translate(W / 2, ANCHOR_Y); ctx.scale(cam.z, cam.z); ctx.translate(-cam.x, -cam.y);
      drawEdges(ctx, t);
      drawCore(ctx, t);
      drawNodes(ctx, t);
      drawActors(ctx, t);
      drawMarks(ctx, t);
      drawTokens(ctx, t);
      ctx.restore();
      drawCaptions(ctx, t);
    }
    const f = ss(endT, endT + 1.0, t);
    if (f > 0) { ctx.fillStyle = `rgba(255,255,255,${f})`; ctx.fillRect(0, 0, W, H); }
    ctx.restore();
  }

  window.SCENE = { W, H, DUR, drawScene, captions: CAPS };
})();

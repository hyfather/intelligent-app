// The Intelligent App — flat motion-graphics film.
// Deterministic: drawScene(ctx, t) renders the frame at time t (seconds).
// Visual rules: solid shapes, one accent colour, one idea on screen at a time,
// and no on-screen text smaller than 40px.
(function () {
  'use strict';
  const W = 1920, H = 1080, DUR = 148.8;
  const FONT = '"Bricolage Grotesque", "Inter Display", Inter, "Helvetica Neue", Arial, sans-serif';
  const C = { ink: '#12131a', blue: '#2443ff', track: '#dde2ff', red: '#ff4a2b', grey: '#d5d8e2', soft: '#eef0f6', mid: '#b9bdcc' };

  // ---------- helpers ----------
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, u) => a + (b - a) * u;
  const A = (t, a, b) => clamp((t - a) / (b - a));
  const eio = u => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
  const eo = u => 1 - Math.pow(1 - u, 3);
  const back = u => { const c1 = 1.70158, c3 = c1 + 1; return u <= 0 ? 0 : u >= 1 ? 1 : 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2); };
  const fade = (t, i0, i1, o0, o1) => eio(A(t, i0, i1)) * (1 - eio(A(t, o0, o1)));
  const pulse = (t, t0, d) => (t < t0 || t > t0 + d ? 0 : Math.sin(Math.PI * A(t, t0, t0 + d)));
  const font = (w, s) => `${w} ${s}px ${FONT}`;
  const mix = (h1, h2, u) => {
    const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const a = p(h1), b = p(h2);
    return `rgb(${a.map((v, i) => Math.round(lerp(v, b[i], u))).join(',')})`;
  };
  // piecewise keyframes: [[t, v...], ...] with easing between neighbours
  function kf(t, keys, ease = eio) {
    if (t <= keys[0][0]) return keys[0].slice(1);
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i], b = keys[i + 1];
      if (t <= b[0]) { const u = ease(A(t, a[0], b[0])); return a.slice(1).map((v, j) => lerp(v, b[j + 1], u)); }
    }
    return keys[keys.length - 1].slice(1);
  }
  const arcPt = (p0, p1, u, lift) => [lerp(p0[0], p1[0], u), lerp(p0[1], p1[1], u) - lift * Math.sin(Math.PI * u)];

  // ---------- drawing primitives ----------
  function text(ctx, str, x, y, o = {}) {
    ctx.save();
    ctx.globalAlpha *= o.alpha == null ? 1 : o.alpha;
    ctx.font = font(o.weight || 700, o.size || 48);
    ctx.fillStyle = o.color || C.ink; ctx.textAlign = o.align || 'left'; ctx.textBaseline = o.base || 'alphabetic';
    ctx.fillText(str, x, y);
    ctx.restore();
  }
  // a line of type that rises into place
  function rise(ctx, str, x, y, t, t0, o = {}) {
    const p = eo(A(t, t0, t0 + (o.dur || 0.45)));
    if (p <= 0) return;
    text(ctx, str, x, y + (1 - p) * (o.dist || 36), { ...o, alpha: p * (o.alpha == null ? 1 : o.alpha) });
  }
  function person(ctx, x, y, s, color, o = {}) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(s * (o.sx || 1), s * (o.sy || 1));
    ctx.globalAlpha *= o.alpha == null ? 1 : o.alpha;
    const shape = () => {
      ctx.beginPath(); ctx.arc(0, -78, 36, 0, Math.PI * 2);
      ctx.roundRect(-62, -28, 124, 120, [62, 62, 14, 14]);
    };
    if (o.outline) { shape(); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.lineWidth = 9; ctx.strokeStyle = color; ctx.stroke(); }
    else { shape(); ctx.fillStyle = color; ctx.fill(); }
    ctx.restore();
  }
  function agent(ctx, x, y, s, color, o = {}) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(s, s * (o.sy || 1));
    ctx.globalAlpha *= o.alpha == null ? 1 : o.alpha;
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.roundRect(-46, -118, 92, 80, 20); ctx.fill();
    ctx.beginPath(); ctx.roundRect(-58, -26, 116, 118, [26, 26, 14, 14]); ctx.fill();
    ctx.fillRect(-4, -142, 8, 26);
    ctx.beginPath(); ctx.arc(0, -146, 10, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(-18, -80, 9, 0, Math.PI * 2); ctx.arc(18, -80, 9, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function disc(ctx, x, y, r, fill, glyph, o = {}) {
    const a = o.alpha == null ? 1 : o.alpha;
    if (a <= 0 || r <= 0) return;
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill();
    if (glyph === 'check') {
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = r * 0.24; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(x - r * 0.42, y + r * 0.04); ctx.lineTo(x - r * 0.1, y + r * 0.36); ctx.lineTo(x + r * 0.46, y - r * 0.32); ctx.stroke();
    } else if (glyph) {
      ctx.font = font(800, r * 1.32); ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(glyph, x, y + r * 0.06);
    }
    ctx.restore();
  }
  // a disc travelling between two points during [t0, t1]
  function fly(ctx, t, t0, t1, p0, p1, r, fill, glyph, lift = 0) {
    if (t < t0 || t > t1) return;
    const lin = A(t, t0, t1), [x, y] = arcPt(p0, p1, eio(lin), lift);
    disc(ctx, x, y, r * lerp(0.6, 1, eo(A(lin, 0, 0.18))), fill, glyph, { alpha: eio(A(lin, 0, 0.12)) * (1 - eio(A(lin, 0.9, 1))) });
  }
  // speech bubble; (tx, ty) is the tip of its tail. dir: 'up' sits above the tip, 'down' below, 'none' has no tail.
  function bubble(ctx, tx, ty, str, o = {}) {
    const p = o.p == null ? 1 : o.p, a = o.alpha == null ? 1 : o.alpha;
    if (p <= 0 || a <= 0) return;
    const size = o.size || 50, dir = o.dir || 'up';
    ctx.save();
    ctx.font = font(700, size);
    const w = ctx.measureText(str).width + 72, h = size + 46, off = o.off == null ? 60 : o.off;
    ctx.translate(tx, ty); ctx.scale(back(p), back(p)); ctx.globalAlpha *= a * clamp(p * 3);
    const left = dir === 'none' ? 0 : -off, top = dir === 'up' ? -26 - h : dir === 'down' ? 26 : -h / 2;
    ctx.fillStyle = o.fill || C.ink;
    ctx.beginPath(); ctx.roundRect(left, top, w, h, 26); ctx.fill();
    if (dir !== 'none') {
      const by = dir === 'up' ? -27 : 27;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-4, by); ctx.lineTo(40, by); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(str, left + 36, top + h / 2 + 2);
    ctx.restore();
  }

  // ---------- the loop: a ring that turns once per request ----------
  const RING_POS = [
    [19.3, 960, 440, 210], [25.4, 960, 440, 210], [26.6, 380, 470, 160], [29.5, 380, 470, 160],
    [30.9, 760, 430, 180], [53.5, 760, 430, 180], [54.6, 900, 430, 160], [76.0, 900, 430, 160],
    [77.2, 800, 430, 170], [94.0, 800, 430, 170], [95.2, 1000, 430, 180], [109.9, 1000, 430, 180],
    [111.0, 1040, 400, 150], [130.5, 1040, 400, 150], [132.0, 960, 420, 250], [142.4, 960, 420, 250], [143.5, 960, 300, 92],
  ];
  // how far round the turn is (1 = complete, at rest)
  const RING_FILL = [[0, 1],
    [22.3, 1], [22.45, 0], [24.0, 1],                                                  // scene 2 demo
    [33.6, 1], [33.9, 0], [37.4, 0], [38.1, 1 / 3], [41.0, 1 / 3], [41.7, 2 / 3], [44.6, 2 / 3], [45.3, 1],   // Alice
    [58.6, 1], [58.9, 0], [61.0, 0], [61.7, 1 / 3], [64.4, 1 / 3], [65.1, 2 / 3], [74.8, 2 / 3], [75.5, 1],   // unfamiliar place
    [79.4, 1], [79.7, 0], [80.7, 0.5], [87.3, 0.5], [87.9, 1],                          // vendor
    [102.5, 1], [102.6, 0], [103.3, 1], [104.9, 1], [105.0, 0], [105.7, 1], [107.3, 1], [107.4, 0], [108.1, 1],   // following the rules
    [123.2, 1], [123.35, 0], [124.7, 1],                                               // undoing the release
  ];
  function ringState(t) {
    const [x, y, r] = kf(t, RING_POS);
    const shake = pulse(t, 68.2, 0.7) * Math.sin(t * 70) * 10;
    const bump = 1 + 0.05 * (pulse(t, 45.3, 0.5) + pulse(t, 24.0, 0.5) + pulse(t, 87.9, 0.5) + pulse(t, 124.7, 0.5));
    return { x: x + shake, y, r: r * back(A(t, 19.3, 20.1)) * bump, w: r * 0.26 };
  }
  function drawRing(ctx, t) {
    if (t < 19.3) return;
    const s = ringState(t);
    if (s.r <= 1) return;
    const frac = kf(t, RING_FILL)[0];
    const redness = fade(t, 68.2, 68.6, 74.6, 75.4);
    const spin = fade(t, 132.0, 132.7, 142.0, 142.6);
    ctx.save();
    ctx.lineWidth = s.w * (s.r / kf(t, RING_POS)[2] || 1); ctx.lineCap = 'butt';
    ctx.strokeStyle = C.track;
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = mix(C.blue, C.red, redness);
    if (spin > 0) {
      const a0 = (t - 132) * 4.2;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, a0, a0 + Math.PI * 2 * lerp(1, 0.7, spin)); ctx.stroke();
    } else if (frac > 0.001) {
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(frac, 0.9999) + (frac >= 1 ? 0.001 : 0)); ctx.stroke();
      if (frac >= 1) { ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.stroke(); }
    }
    ctx.restore();
  }

  // one large question, then its answer, then both leave
  function qa(ctx, t, x, q, o) {
    const out = eio(A(t, o.out, o.out + 0.4));
    if (t < o.tq || out >= 1) return;
    ctx.save();
    ctx.globalAlpha = 1 - out; ctx.translate(0, -50 * out);
    const pq = eo(A(t, o.tq, o.tq + 0.45));
    text(ctx, q, x + (1 - pq) * 50, 395, { size: o.qs || 78, weight: 600, alpha: pq });
    (o.a || []).forEach((line, i) => {
      const t0 = o.ta + i * 0.35, pa = back(A(t, t0, t0 + 0.45));
      if (pa <= 0) return;
      ctx.save();
      ctx.translate(x, 510 + Math.max(0, (o.as || 92) - 92) * 0.62 + i * (o.as || 92) * 1.08); ctx.scale(lerp(0.9, 1, pa), lerp(0.9, 1, pa));
      text(ctx, line, 0, 0, { size: o.as || 92, weight: 800, color: o.color || C.blue, alpha: clamp(pa * 2) });
      ctx.restore();
    });
    ctx.restore();
  }

  // ---------- captions ----------
  const CAPS = [
    [0.8, 5.2, 'All day, an app does one thing.'],
    [5.6, 11.2, 'Someone asks. It answers.'],
    [12.8, 18.4, 'Usually, every answer is planned in advance, in code.'],
    [19.6, 25.2, 'Here, a model reads each request and decides.'],
    [30.8, 35.2, 'Alice wants to see her order.'],
    [35.6, 40.6, 'The loop asks three things.'],
    [46.2, 51.6, 'Then it writes the reply itself.'],
    [54.6, 59.9, 'The same login arrives from the other side of the world.'],
    [60.3, 65.7, 'A simple permission check would let it through.'],
    [69.4, 75.4, 'The loop notices, and asks for proof.'],
    [76.4, 80.7, 'Not every visitor is a person.'],
    [81.2, 87.4, 'To take payment, the loop reaches an outside vendor through a narrow window.'],
    [87.8, 93.2, 'The vendor sees only what it needs.'],
    [94.5, 100.3, 'The loop does not decide what the product is. People do.'],
    [100.8, 109.4, 'They write the rules of the business. The loop carries them out.'],
    [110.5, 115.1, 'Its other job is to keep the site running.'],
    [115.5, 121.5, 'Errors climb. Customers start writing in.'],
    [121.9, 129.8, 'Both began with the latest release, so the loop undoes it.'],
    [132.4, 136.6, 'People build the product.'],
    [137.0, 142.0, 'The loop runs the site, and keeps it safe.'],
  ];
  function wrap(ctx, str, max) {
    if (ctx.measureText(str).width <= max) return [str];
    const words = str.split(' ');
    let best = null;
    for (let i = 1; i < words.length; i++) { // most even two-line split
      const l1 = words.slice(0, i).join(' '), l2 = words.slice(i).join(' ');
      const w = Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width);
      if (!best || w < best.w) best = { w, lines: [l1, l2] };
    }
    return best.lines;
  }
  function drawCaptions(ctx, t) {
    for (const [t0, t1, str] of CAPS) {
      const a = fade(t, t0, t0 + 0.45, t1 - 0.35, t1);
      if (a <= 0) continue;
      ctx.font = font(600, 50);
      const lines = wrap(ctx, str, 1640), dy = (1 - eo(A(t, t0, t0 + 0.5))) * 22;
      lines.forEach((ln, i) => text(ctx, ln, 120, 990 - (lines.length - 1 - i) * 64 + dy, { size: 50, weight: 600, alpha: a }));
    }
  }

  // ---------- scene 1: one request ----------
  function scene1(ctx, t) {
    if (t > 12.3) return;
    const out = eio(A(t, 11.3, 12.2));
    const P0 = [585, 440], P1 = [1345, 440];
    const trips = [[3.0, 4.6, 6.4, 8.0, 46], [8.7, 9.08, 9.14, 9.52, 30], [9.6, 9.98, 10.04, 10.42, 30], [10.5, 10.88, 10.94, 11.32, 30]];
    let flash = 0, hop = 0;
    for (const [a0, a1, b0, b1] of trips) { flash = Math.max(flash, 1 - A(t, a1, a1 + 0.5) - (t < a1 ? 1 : 0)); hop = Math.max(hop, pulse(t, b1, 0.4)); }
    // the visitor
    const pp = back(A(t, 0.3, 0.95));
    person(ctx, 430 - out * 520, 480, 1.25 * pp, C.ink, { sy: 1 + 0.06 * hop, alpha: 1 - out });
    // the app, as a door
    const dp = back(A(t, 0.7, 1.35));
    ctx.save();
    ctx.globalAlpha = 1 - out;
    ctx.translate(1490 + out * 520, 470); ctx.scale(dp, dp);
    ctx.fillStyle = mix(C.ink, C.blue, clamp(flash));
    ctx.beginPath(); ctx.roundRect(-118, -210, 236, 420, 28); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(-66, 14, 15, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    text(ctx, 'the app', 1490 + out * 520, 756, { size: 52, weight: 700, align: 'center', alpha: eo(A(t, 1.3, 1.8)) * (1 - out) });
    for (const [a0, a1, b0, b1, r] of trips) {
      fly(ctx, t, a0, a1, P0, P1, r, C.blue, '?', 70);
      fly(ctx, t, b0, b1, P1, P0, r, C.ink, '!', -70);
    }
  }

  // ---------- scene 2: planned paths, then the loop ----------
  const MAZE = (() => {
    const xs = [140, 430, 770, 1110, 1730], segs = [], nodes = [], exits = [];
    (function rec(level, x0, y, spread) {
      const x1 = xs[level + 1];
      segs.push([x0, y, x1, y]);
      if (level === 3) { exits.push([x1, y]); return; }
      nodes.push([x1, y]);
      for (const s of [-1, 1]) { segs.push([x1, y, x1, y + s * spread]); rec(level + 1, x1, y + s * spread, spread / 2); }
    })(0, 140, 440, 200);
    const path = [[40, 440], [430, 440], [430, 240], [770, 240], [770, 340], [1110, 340], [1110, 390], [1730, 390]];
    const cum = [0];
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    return { segs, nodes, exits, path, cum };
  })();
  function mazePoint(d) {
    const { path, cum } = MAZE;
    for (let i = 1; i < path.length; i++) if (d <= cum[i]) { const u = (d - cum[i - 1]) / (cum[i] - cum[i - 1]); return [lerp(path[i - 1][0], path[i][0], u), lerp(path[i - 1][1], path[i][1], u), i]; }
    return [...path[path.length - 1], path.length - 1];
  }
  function scene2(ctx, t) {
    if (t >= 12.2 && t < 19.6) {
      const collapse = eio(A(t, 18.5, 19.5));
      ctx.save();
      ctx.globalAlpha = 1 - collapse;
      ctx.translate(960, 440); ctx.scale(1 - 0.8 * collapse, 1 - 0.8 * collapse); ctx.translate(-960, -440);
      ctx.beginPath(); ctx.rect(0, 0, W * eo(A(t, 12.3, 13.6)), H); ctx.clip();
      ctx.strokeStyle = C.grey; ctx.lineWidth = 12; ctx.lineCap = 'round';
      for (const [x0, y0, x1, y1] of MAZE.segs) { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); }
      // the route this request takes
      const total = MAZE.cum[MAZE.cum.length - 1], d = total * eio(A(t, 13.9, 17.3));
      const [px, py, idx] = mazePoint(d);
      if (t >= 13.9) {
        ctx.strokeStyle = C.ink; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(MAZE.path[0][0], MAZE.path[0][1]);
        for (let i = 1; i < idx; i++) ctx.lineTo(MAZE.path[i][0], MAZE.path[i][1]);
        ctx.lineTo(px, py); ctx.stroke();
      }
      for (const [x, y] of MAZE.nodes) { ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4); ctx.fillStyle = C.ink; ctx.fillRect(-13, -13, 26, 26); ctx.restore(); }
      for (const [x, y] of MAZE.exits) {
        const chosen = y === 390, hit = chosen ? back(A(t, 17.2, 17.7)) : 0;
        ctx.fillStyle = C.mid; ctx.beginPath(); ctx.roundRect(x - 22, y - 22, 44, 44, 10); ctx.fill();
        if (hit > 0) disc(ctx, x, y, 46 * hit, C.ink, '!');
      }
      if (t >= 13.9 && t < 17.25) disc(ctx, px, py, 46, C.blue, '?');
      ctx.restore();
    }
    // the ring handles one request
    fly(ctx, t, 21.0, 22.35, [150, 440], [750, 440], 46, C.blue, '?');
    fly(ctx, t, 24.0, 25.3, [1170, 440], [1790, 440], 46, C.ink, '!');
    // title
    if (t > 25.8 && t < 30.4) {
      const out = eio(A(t, 29.5, 30.2));
      ctx.save();
      ctx.globalAlpha = 1 - out; ctx.translate(-80 * out, 0);
      ['The Intelligent', 'App'].forEach((line, i) => {
        const t0 = 26.3 + i * 0.3, p = eo(A(t, t0, t0 + 0.6)), y = 450 + i * 160;
        ctx.save();
        ctx.beginPath(); ctx.rect(600, y - 150, 1300, 190); ctx.clip();
        text(ctx, line, 620, y + (1 - p) * 170, { size: 152, weight: 800 });
        ctx.restore();
      });
      ctx.restore();
    }
  }

  // ---------- scene 3: Alice's order ----------
  function scene3(ctx, t) {
    if (t < 30.2 || t > 54.3) return;
    const inn = eo(A(t, 30.3, 31.0)), out = eio(A(t, 53.3, 54.1));
    const ax = 250 - (1 - inn) * 460 - out * 460;
    person(ctx, ax, 470, 1, C.ink, { sy: 1 + 0.06 * pulse(t, 48.2, 0.4) });
    text(ctx, 'Alice', ax, 628, { size: 56, weight: 700, align: 'center' });
    bubble(ctx, ax + 40, 318, 'My order?', { p: A(t, 31.3, 31.75), alpha: 1 - eio(A(t, 33.2, 33.6)), off: 50 });
    fly(ctx, t, 32.3, 33.65, [350, 450], [575, 430], 44, C.blue, '?', 30);
    qa(ctx, t, 1040, 'Who is asking?', { tq: 36.0, ta: 37.4, out: 39.3, a: ['Alice.'] });
    qa(ctx, t, 1040, 'Is it hers to see?', { tq: 39.8, ta: 41.0, out: 42.9, a: ['Yes.'] });
    qa(ctx, t, 1040, 'What does she need?', { tq: 43.4, ta: 44.6, out: 46.5, a: ['Her order.', 'Arriving Tuesday.'], as: 84 });
    fly(ctx, t, 46.9, 48.25, [575, 430], [350, 450], 44, C.ink, '!', 30);
    bubble(ctx, ax + 40, 318, 'Arriving Tuesday.', { p: A(t, 48.3, 48.75), alpha: 1 - eio(A(t, 52.5, 52.9)), fill: C.blue, off: 170, size: 46 });
  }

  // ---------- scene 4: the same login, from somewhere new ----------
  function scene4(ctx, t) {
    if (t < 54.2 || t > 76.3) return;
    const pop = back(A(t, 54.6, 55.4)), out = eio(A(t, 75.3, 76.1));
    const gx = 380, gy = 430, R = 275;
    ctx.save();
    ctx.globalAlpha = 1 - out;
    ctx.translate(gx - out * 300, gy); ctx.scale(pop, pop); ctx.translate(-gx, -gy);
    // a flat globe
    ctx.save();
    ctx.beginPath(); ctx.arc(gx, gy, R, 0, Math.PI * 2); ctx.fillStyle = C.soft; ctx.fill(); ctx.clip();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 7;
    for (const [dy, ry] of [[0, 88], [-150, 60], [150, 60]]) { ctx.beginPath(); ctx.ellipse(gx, gy + dy, R * (dy ? 0.84 : 1), ry, 0, 0, Math.PI * 2); ctx.stroke(); }
    ctx.beginPath(); ctx.ellipse(gx, gy, 110, R, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    // where Alice always is
    person(ctx, 265, 350, 0.44, C.ink);
    text(ctx, 'Alice', 265, 440, { size: 44, weight: 700, align: 'center' });
    // where this request comes from
    const fp = back(A(t, 56.0, 56.6));
    if (fp > 0) {
      const dash = eio(A(t, 56.3, 57.1));
      ctx.save();
      ctx.strokeStyle = C.ink; ctx.lineWidth = 6; ctx.setLineDash([16, 14]); ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i <= 40 * dash; i++) { const u = i / 40, v = 1 - u; const x = v * v * 320 + 2 * v * u * 520 + u * u * 470, y = v * v * 370 + 2 * v * u * 330 + u * u * 520; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
      ctx.restore();
      person(ctx, 500, 570, 0.44 * fp, C.red, { outline: true });
      text(ctx, 'Alice?', 500, 662, { size: 44, weight: 700, align: 'center', color: C.red, alpha: clamp(fp) });
    }
    ctx.restore();
    fly(ctx, t, 57.3, 58.65, [560, 560], [735, 440], 42, C.red, '?', 40);
    qa(ctx, t, 1120, 'Who is asking?', { tq: 59.6, ta: 61.0, out: 62.8, a: ['Alice’s login.'], qs: 74, as: 82 });
    qa(ctx, t, 1120, 'From where?', { tq: 63.1, ta: 64.4, out: 66.3, a: ['Somewhere new.'], color: C.red, qs: 74, as: 82 });
    qa(ctx, t, 1120, 'Does that fit?', { tq: 66.7, ta: 68.2, out: 70.5, a: ['No.'], color: C.red, qs: 74, as: 150 });
    fly(ctx, t, 70.8, 72.15, [735, 440], [560, 560], 42, C.ink, '?', -40);
    bubble(ctx, 500 - out * 300, 690, 'Prove it’s you.', { dir: 'down', p: A(t, 72.2, 72.65), alpha: 1 - out, fill: C.red, off: 70, size: 48 });
  }

  // ---------- scene 5: an agent, and a vendor behind a wall ----------
  function scene5(ctx, t) {
    if (t < 76.0 || t > 94.3) return;
    const inn = eo(A(t, 76.2, 76.9)), out = eio(A(t, 93.2, 94.1));
    const ax = 250 - (1 - inn) * 460 - out * 460;
    agent(ctx, ax, 480, 1, C.ink, { sy: 1 + 0.06 * pulse(t, 92.4, 0.4) });
    text(ctx, 'AI agent', ax, 632, { size: 52, weight: 700, align: 'center' });
    bubble(ctx, ax + 20, 318, 'An order, please.', { p: A(t, 77.0, 77.45), alpha: 1 - eio(A(t, 78.8, 79.2)), off: 70, size: 46 });
    fly(ctx, t, 78.0, 79.4, [350, 450], [625, 430], 44, C.blue, '?', 30);
    // the wall with one narrow window
    const wall = eo(A(t, 80.9, 81.8)), side = out * 600;
    if (wall > 0) {
      ctx.save();
      ctx.globalAlpha = 1 - out; ctx.fillStyle = C.ink;
      const yEnd = lerp(110, 770, wall);
      ctx.fillRect(1250 + side, 110, 40, Math.min(yEnd, 386) - 110);
      if (yEnd > 474) ctx.fillRect(1250 + side, 474, 40, yEnd - 474);
      ctx.restore();
    }
    // the vendor
    const vp = back(A(t, 81.6, 82.3));
    if (vp > 0) {
      ctx.save();
      ctx.globalAlpha = 1 - out;
      ctx.translate(1590 + side, 440); ctx.scale(vp, vp);
      ctx.fillStyle = mix(C.ink, C.blue, pulse(t, 85.2, 0.7));
      ctx.beginPath(); ctx.moveTo(-130, -60); ctx.lineTo(0, -140); ctx.lineTo(130, -60); ctx.closePath(); ctx.fill();
      ctx.fillRect(-120, 78, 240, 30);
      for (const dx of [-90, -30, 30, 90]) ctx.fillRect(dx - 17, -44, 34, 110);
      ctx.restore();
      text(ctx, 'payment company', 1590 + side, 606, { size: 44, weight: 700, align: 'center', alpha: clamp(vp) * (1 - out) });
    }
    fly(ctx, t, 83.2, 85.2, [975, 430], [1480, 430], 36, C.blue, '$');
    fly(ctx, t, 85.9, 87.3, [1480, 430], [975, 430], 36, C.ink, 'check');
    // everything else stays inside
    [[250, 88.3], [585, 88.65], [690, 89.0]].forEach(([y, t0]) => {
      if (t < t0 || t > 91.2) return;
      const go = eo(A(t, t0, t0 + 0.8)), bounce = Math.sin(Math.PI * A(t, t0 + 0.8, t0 + 1.25)) * 34;
      const x = lerp(990, 1214, go) - bounce, yy = lerp(430, y, eo(A(t, t0, t0 + 0.6)));
      disc(ctx, x, yy, 34, C.mid, null, { alpha: A(t, t0, t0 + 0.15) * (1 - eio(A(t, 90.5, 91.1))) });
    });
    fly(ctx, t, 91.0, 92.4, [625, 430], [350, 450], 44, C.ink, '!', 30);
  }

  // ---------- the page of rules (scenes 6 and 7) ----------
  function page(ctx, x, y, s, o = {}) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(o.rot || 0); ctx.scale(s, s);
    ctx.globalAlpha *= o.alpha == null ? 1 : o.alpha;
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = o.stroke || C.ink; ctx.lineWidth = 8;
    ctx.beginPath(); ctx.roundRect(-135, -180, 270, 360, 20); ctx.fill(); ctx.stroke();
    ctx.font = font(800, 46); ctx.fillStyle = C.ink; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('RULES', -100, -106);
    [190, 150, 200, 120, 170].forEach((w, i) => {
      ctx.fillStyle = o.hot === i ? C.blue : C.grey;
      ctx.beginPath(); ctx.roundRect(-100, -70 + i * 44, w, 18, 9); ctx.fill();
    });
    if (o.tag) {
      ctx.fillStyle = o.stroke || C.blue;
      ctx.beginPath(); ctx.roundRect(40, -214, 130, 62, 31); ctx.fill();
      ctx.font = font(800, 40); ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('NEW', 105, -181);
    }
    ctx.restore();
  }
  const PAGE_POS = [[96.0, 310, 250, 0.62], [97.4, 310, 250, 0.62], [99.2, 1440, 430, 1], [109.9, 1440, 430, 1], [111.0, 1480, 400, 0.9], [130.0, 1480, 400, 0.9], [131.0, 2200, 400, 0.9]];

  // ---------- scene 6: people build the product ----------
  function scene6(ctx, t) {
    if (t < 94.0 || t > 110.3) return;
    const inn = eo(A(t, 94.3, 95.0)), out = eio(A(t, 100.0, 100.8));
    const tx = -(1 - inn) * 560 - out * 560;
    if (out < 1) {
      [[190, 506], [430, 506], [310, 476]].forEach(([x, y]) => person(ctx, x + tx, y, 0.72, C.ink));
      text(ctx, 'the team', 310 + tx, 628, { size: 52, weight: 700, align: 'center' });
    }
    const cycles = [101.6, 104.0, 106.4];
    let hot = -1;
    cycles.forEach((c, i) => {
      fly(ctx, t, c, c + 0.9, [90, 430], [815, 430], 40, C.blue, '?');
      fly(ctx, t, c + 1.75, c + 2.5, [815, 430], [90, 430], 40, C.ink, '!');
      if (t >= c + 0.9 && t < c + 1.9) {
        hot = [1, 3, 0][i];
        // the loop reads a line of the page
        const a = pulse(t, c + 0.9, 1.0);
        ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = C.blue; ctx.lineWidth = 8; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(1205, 430); ctx.lineTo(1296, 430 - 70 + hot * 44 + 9); ctx.stroke(); ctx.restore();
      }
    });
    if (t >= 96.0) {
      const [px, py, ps] = kf(t, PAGE_POS);
      const lift = t > 97.4 && t < 99.2 ? 190 * Math.sin(Math.PI * A(t, 97.4, 99.2)) : 0;
      page(ctx, px, py - lift, ps * back(A(t, 96.0, 96.5)), { hot, rot: t > 97.4 && t < 99.2 ? 0.12 * Math.sin(Math.PI * A(t, 97.4, 99.2)) : 0 });
    }
  }

  // ---------- scene 7: keeping the site running ----------
  const CHART = (() => {
    const pts = [], sm = u => u * u * (3 - 2 * u);
    for (let x = 140; x <= 760; x += 4) {
      const wob = Math.sin(x * 0.13) * 5 + Math.sin(x * 0.047) * 4;
      let y = 520;
      if (x > 400 && x <= 600) y = 520 - 300 * sm((x - 400) / 200);
      else if (x > 600 && x <= 690) y = 220;
      else if (x > 690) y = 220 + 300 * sm(Math.min(1, (x - 690) / 46));
      pts.push([x, y + wob * (y < 400 ? 1.6 : 1)]);
    }
    return pts;
  })();
  function scene7(ctx, t) {
    if (t < 110.2 || t > 131.2) return;
    const out = eio(A(t, 130.0, 130.9)), ox = -out * 900;
    // the rules page, then a new release on top of it
    const [px, py, ps] = kf(t, PAGE_POS);
    page(ctx, px, py, ps);
    if (t >= 112.8 && t < 126.7) {
      const inn = eo(A(t, 112.8, 114.0)), blamed = t >= 125.3, gone = eio(A(t, 125.8, 126.6));
      const shake = pulse(t, 125.3, 0.5) * Math.sin(t * 60) * 8;
      page(ctx, lerp(1760, px + 18, inn) + shake + gone * 420, lerp(-260, py - 18, inn) - gone * 620, ps, { tag: true, stroke: blamed ? C.red : null, rot: (1 - inn) * 0.3 + gone * 0.5 });
    }
    ctx.save();
    ctx.globalAlpha = 1 - out; ctx.translate(ox, 0);
    // error chart
    const ca = eo(A(t, 110.8, 111.4));
    text(ctx, 'errors', 140, 150, { size: 52, weight: 700, alpha: ca });
    ctx.globalAlpha = (1 - out) * ca;
    ctx.fillStyle = C.ink; ctx.fillRect(140, 566, 640, 6);
    const front = kf(t, [[111.0, 140], [112.2, 360], [116.0, 400], [118.6, 600], [126.6, 690], [128.4, 760]], u => u)[0];
    ctx.lineWidth = 12; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    let last = CHART[0];
    for (let i = 1; i < CHART.length && CHART[i][0] <= front; i++) {
      const p = CHART[i - 1], q = CHART[i];
      ctx.strokeStyle = (p[1] + q[1]) / 2 < 440 ? C.red : C.ink;
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
      last = q;
    }
    disc(ctx, last[0], last[1], 13, last[1] < 440 ? C.red : C.ink);
    ctx.globalAlpha = 1 - out;
    // customers writing in
    [['Can’t check out', 118.9, 127.2], ['Payment failed', 119.7, 127.6], ['Is the site down?', 120.5, 128.0]].forEach(([str, t0, t1], i) =>
      bubble(ctx, 140, 650 + i * 92, str, { dir: 'none', p: A(t, t0, t0 + 0.4), alpha: 1 - eio(A(t, t1, t1 + 0.45)), size: 40, fill: C.ink }));
    ctx.restore();
    // the loop holds the two side by side, then points at the release
    const link = eio(A(t, 122.2, 123.2)) , la = 1 - eio(A(t, 126.2, 126.8));
    if (link > 0 && la > 0) {
      ctx.save(); ctx.globalAlpha = la; ctx.strokeStyle = C.ink; ctx.lineWidth = 7; ctx.lineCap = 'round';
      for (const [a, b] of [[[645, 235], [900, 355]], [[560, 742], [925, 500]]]) {
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(lerp(a[0], b[0], link), lerp(a[1], b[1], link)); ctx.stroke();
      }
      const blame = eio(A(t, 124.7, 125.3));
      if (blame > 0) { ctx.strokeStyle = C.red; ctx.beginPath(); ctx.moveTo(1205, 400); ctx.lineTo(lerp(1205, 1345, blame), 400); ctx.stroke(); }
      ctx.restore();
    }
  }

  // ---------- scene 8: many requests, one loop ----------
  function scene8(ctx, t) {
    if (t < 131.2) return;
    const fa = fade(t, 131.9, 133.0, 141.6, 142.6);
    if (fa > 0) {
      const s = ringState(t), N = 13, K = 9, trip = 5.2;
      const bez = (p0, c1, c2, p1, w) => { const m = 1 - w; return [m * m * m * p0[0] + 3 * m * m * w * c1[0] + 3 * m * w * w * c2[0] + w * w * w * p1[0], m * m * m * p0[1] + 3 * m * m * w * c1[1] + 3 * m * w * w * c2[1] + w * w * w * p1[1]]; };
      for (let i = 0; i < N; i++) {
        const v = i / (N - 1), ang = lerp(-1.05, 1.05, v), y0 = lerp(40, 820, v);
        const inEnd = [s.x - s.r * Math.cos(ang), s.y + s.r * Math.sin(ang)], outStart = [s.x + s.r * Math.cos(ang), s.y + s.r * Math.sin(ang)];
        for (let k = 0; k < K; k++) {
          const u = ((t / trip + k / K + ((i * 5) % N) / N / K) % 1 + 1) % 1;
          let p, col, edge;
          if (u < 0.5) { p = bez([-40, y0], [460, y0], [inEnd[0] - 300, inEnd[1]], inEnd, u * 2); col = C.blue; edge = 1 - A(u, 0.46, 0.5); }
          else { p = bez(outStart, [outStart[0] + 300, outStart[1]], [W - 460, y0], [W + 40, y0], (u - 0.5) * 2); col = C.ink; edge = A(u, 0.5, 0.54); }
          disc(ctx, p[0], p[1], 11, col, null, { alpha: fa * edge });
        }
      }
    }
    // end card
    ['How fast it thinks', 'is how fast the app feels.'].forEach((line, i) => rise(ctx, line, W / 2, 560 + i * 112, t, 143.4 + i * 0.3, { size: 92, weight: 800, align: 'center', dur: 0.6, dist: 50 }));
  }

  function drawScene(ctx, t) {
    t = clamp(t, 0, DUR - 1e-6);
    ctx.save();
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    scene1(ctx, t);
    scene2(ctx, t);
    scene8(ctx, t);
    scene4(ctx, t);
    scene7(ctx, t);
    drawRing(ctx, t);
    scene3(ctx, t);
    scene5(ctx, t);
    scene6(ctx, t);
    drawCaptions(ctx, t);
    const f = Math.max(1 - A(t, 0, 0.5), A(t, 147.7, 148.6));
    if (f > 0) { ctx.fillStyle = `rgba(255,255,255,${f})`; ctx.fillRect(0, 0, W, H); }
    ctx.restore();
  }

  window.SCENE = { W, H, DUR, drawScene, captions: CAPS };
})();

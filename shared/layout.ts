import { createHash } from "node:crypto";

// Deterministic maze map layout. Same seed and room count always give the same picture.

function prng(seed: string): () => number {
  let a = createHash("sha256").update(seed).digest().readUInt32LE(0);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface LayoutPoint {
  x: number;
  y: number;
}

export function mazeLayout(
  seed: string,
  roomCount: number,
  box: { w: number; h: number },
): { rooms: LayoutPoint[]; vault: LayoutPoint; entrance: LayoutPoint } {
  const r = prng(seed);
  const cx = box.w / 2;
  const cy = box.h / 2;
  const rx = box.w * 0.38;
  const ry = box.h * 0.36;
  const start = r() * Math.PI * 2;
  const rooms: LayoutPoint[] = [];
  for (let i = 0; i < roomCount; i++) {
    const angle = start + (i / roomCount) * Math.PI * 2 + (r() - 0.5) * 0.5;
    const k = 0.75 + r() * 0.25;
    rooms.push({ x: Math.round(cx + Math.cos(angle) * rx * k), y: Math.round(cy + Math.sin(angle) * ry * k) });
  }
  const first = rooms[0] ?? { x: cx, y: cy };
  const entrance = {
    x: Math.round(cx + (first.x - cx) * 1.3),
    y: Math.round(cy + (first.y - cy) * 1.3),
  };
  return { rooms, vault: { x: Math.round(cx), y: Math.round(cy) }, entrance };
}

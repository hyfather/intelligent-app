// Renders animation/index.html frame-by-frame with Playwright and encodes an MP4 with ffmpeg.
// Usage: node animation/render.mjs [out.mp4] [--stills t1,t2,...] [--workers n]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : null; };
const stills = opt('--stills');
const workers = Number(opt('--workers') || Math.max(1, Math.min(4, os.cpus().length)));
const out = args[0] || path.join(here, '..', 'intelligent-app-request-lifecycle.mp4');
const FPS = 30;

const run = (cmd, a, stdio) => { const p = spawn(cmd, a, { stdio }); p.done = new Promise((res, rej) => p.on('close', c => (c === 0 ? res() : rej(new Error(`${cmd} exit ${c}`))))); return p; };

const browser = await chromium.launch();
async function openPage() {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(path.join(here, 'index.html')).href + '?render=1');
  await page.evaluate(() => window.loadFonts());
  return page;
}

if (stills) {
  const page = await openPage();
  for (const t of stills.split(',').map(Number)) {
    await page.evaluate(t => window.drawFrame(t), t);
    const file = path.join(path.dirname(out), `still-${t.toFixed(1).replace('.', '_')}.png`);
    await page.locator('#c').screenshot({ path: file });
  }
  console.log('wrote', stills.split(',').length, 'stills; duration', await page.evaluate(() => window.SCENE.DUR));
  await browser.close();
  process.exit(0);
}

const tmp = mkdtempSync(path.join(os.tmpdir(), 'render-'));
const probe = await openPage();
const DUR = await probe.evaluate(() => window.SCENE.DUR);
await probe.close();
const total = Math.round(DUR * FPS), per = Math.ceil(total / workers);
let done = 0;
const parts = await Promise.all(Array.from({ length: workers }, async (_, w) => {
  const from = w * per, to = Math.min(total, from + per), file = path.join(tmp, `part-${w}.mp4`);
  const page = await openPage(), canvas = page.locator('#c');
  const ff = run('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-tune', 'animation', '-pix_fmt', 'yuv420p', file], ['pipe', 'inherit', 'inherit']);
  for (let i = from; i < to; i++) {
    await page.evaluate(t => window.drawFrame(t), i / FPS);
    const buf = await canvas.screenshot({ type: 'png' });
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    if (++done % 300 === 0) console.log(`frame ${done}/${total}`);
  }
  ff.stdin.end();
  await ff.done;
  return file;
}));
await browser.close();
const list = path.join(tmp, 'list.txt');
writeFileSync(list, parts.map(f => `file '${f}'`).join('\n'));
await run('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out], 'inherit').done;
rmSync(tmp, { recursive: true, force: true });
console.log(`wrote ${out} (${DUR}s, ${total} frames)`);

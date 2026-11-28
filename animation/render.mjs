// Renders animation/index.html frame-by-frame with Playwright and encodes an MP4 with ffmpeg.
// Usage: node animation/render.mjs [out.mp4] [--stills t1,t2,...]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const stillsIdx = args.indexOf('--stills');
const stills = stillsIdx >= 0 ? args[stillsIdx + 1].split(',').map(Number) : null;
const out = (stillsIdx === 0 ? null : args[0]) || path.join(here, '..', 'intelligent-app-request-lifecycle.mp4');
const FPS = 30;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(path.join(here, 'index.html')).href + '?render=1');
await page.evaluate(async () => {
  await Promise.all(['400', '500', '600', '700', '800'].map(w => document.fonts.load(`${w} 20px Inter`)));
  await document.fonts.load('500 20px "JetBrains Mono"');
  await document.fonts.load('700 20px "JetBrains Mono"');
  await document.fonts.ready;
});
const canvas = page.locator('#c');

if (stills) {
  for (const t of stills) {
    await page.evaluate(t => window.drawFrame(t), t);
    const file = path.join(path.dirname(out || '.'), `still-${String(t).replace('.', '_')}.png`);
    await canvas.screenshot({ path: file });
    console.log('wrote', file);
  }
  await browser.close();
  process.exit(0);
}

const { DUR } = await page.evaluate(() => window.SCENE);
const total = Math.round(DUR * FPS);
const ff = spawn('ffmpeg', [
  '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-tune', 'animation',
  '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out,
], { stdio: ['pipe', 'inherit', 'inherit'] });

for (let i = 0; i < total; i++) {
  await page.evaluate(t => window.drawFrame(t), i / FPS);
  const buf = await canvas.screenshot({ type: 'png' });
  if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
  if (i % 90 === 0) console.log(`frame ${i}/${total}`);
}
ff.stdin.end();
await new Promise((res, rej) => ff.on('close', c => (c === 0 ? res() : rej(new Error('ffmpeg exit ' + c)))));
await browser.close();
console.log('wrote', out);

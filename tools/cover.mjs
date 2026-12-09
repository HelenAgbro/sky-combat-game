/**
 * Sky Combat — render cover.png from the real game.
 *
 * start.ng shows a 16:10 cover picture on the game's card, and the docs ask for it
 * to look like the game with the title on it. So this renders the actual scene at
 * 1600x1000 just as the fighter approaches the jet on the runner course.
 *
 *   node tools/cover.mjs
 */
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARG_SETS, launch } from '../tests/smoke.mjs';
import { serve } from './serve.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = join(ROOT, 'public', 'cover.png');

const TITLE_OVERLAY = `
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;z-index:50;pointer-events:none;' +
    'background:linear-gradient(0deg,rgba(4,8,16,.94) 0%,rgba(4,8,16,0) 47%)';
  const copy = document.createElement('div');
  copy.style.cssText = 'position:fixed;left:64px;bottom:58px;z-index:51;' +
    'font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#eef2f8';
  copy.innerHTML =
    '<div style="display:inline-block;background:#d8fd71;color:#11150b;font-weight:900;' +
    'letter-spacing:.18em;font-size:19px;padding:8px 14px;border-radius:10px;margin-bottom:16px">START.NG</div>' +
    '<div style="font-weight:900;font-style:italic;font-size:132px;line-height:.86;letter-spacing:-.03em;' +
    'text-transform:uppercase;text-shadow:0 10px 50px rgba(0,0,0,.6)">SKY <span style="color:#d8fd71">COMBAT</span></div>';
  document.body.append(overlay, copy);
`;

async function main() {
  const server = await serve(join(ROOT, 'dist'), 0);
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser = null;

  try {
    for (const set of ARG_SETS) {
      browser = await launch(set.args);
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
      page.on('pageerror', (error) => console.error('[pageerror]', error.message));
      await page.route('https://start.ng/**', (route) => route.abort());

      try {
        await page.goto(`${base}/?cover`, { waitUntil: 'load' });
        await page.waitForFunction(() => window.__sky?.ready, null, { timeout: 60000 });

        await page.getByRole('button', { name: 'Start runner course' }).click();
        await page.waitForFunction(() => window.__sky.telemetry().coins === 7);
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() => {
          const game = window.__sky.game;
          if (game.aircraft.controller.distance < 437) return false;
          game.pause();
          document.getElementById('ui').style.visibility = 'hidden';
          return true;
        });

        await page.evaluate(TITLE_OVERLAY);

        await page.screenshot({ path: OUTPUT, type: 'png' });
        const size = statSync(OUTPUT).size;
        console.log(`cover.png written: ${(size / 1024).toFixed(0)} KB at 1600x1000 (16:10)`);

        mkdirSync(join(ROOT, 'dist'), { recursive: true });
        copyFileSync(OUTPUT, join(ROOT, 'dist', 'cover.png'));
        console.log('Copied to dist/cover.png so the built game ships it.');
        break;
      } catch (error) {
        console.error(`Cover render failed with "${set.name}": ${error.message}`);
        await browser.close();
        browser = null;
      }
    }
    if (!browser) process.exitCode = 1;
  } finally {
    await browser?.close();
    server.close();
  }
}

await main();

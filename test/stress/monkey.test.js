'use strict';

/**
 * Somebody who taps everything, in every state of the season, while the network fails, the phone turns,
 * goes offline and sleeps. SEED=1-20 runs many. Needs Google Chrome, like test/web.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMock } = require('../web/mock-server');
let chromium;
try { ({ chromium } = require('playwright-core')); } catch { /* reported below */ }

const dice = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const STEPS = Number(process.env.STEPS || 120);
const JUNK = ['', ' ', '7', '-1', '999999', 'BOXBOX22', '\u{1F3CE}\uFE0F'.repeat(9), '<img src=x onerror=window.pwned=1>', 'W'.repeat(80), "O'Neil \u202e abc", '\u0645\u0631\u062d\u0628\u0627'];
const HASHES = ['home', 'predict', 'picks', 'live', 'standings', 'standings/drivers', 'standings/constructors', 'standings/season/2026', 'standings/round/australian', 'calendar', 'grid', 'rules', 'history', 'more', 'profile', 'profile/badges', 'profile/settings', 'profile/5', 'profile/999', 'admin', 'join', 'nothing', 'profile/%F0', 'standings/season/abc', '%', ''];

async function monkey(seed, t) {
  const roll = dice(seed * 101); const any = list => list[Math.floor(roll() * list.length)];
  const mock = createMock(); await new Promise(resolve => mock.server.listen(0, resolve));
  const base = `http://localhost:${mock.server.address().port}`;
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(async () => { await browser.close(); mock.server.closeAllConnections(); mock.server.close(); });
  Object.assign(mock.state, { scenario: any(['open', 'open', 'locked', 'live', 'complete']), country: any([null, 'bh', 'be', 'jp', 'sa', 'zz']), isAdmin: roll() < 0.6, member: roll() < 0.85, playing: roll() < 0.8, newcomer: roll() < 0.3, closed: roll() < 0.3, forecast: roll() < 0.4, nextMs: 700 });
  const context = await browser.newContext({ viewport: { width: any([320, 390, 768, 1280]), height: 740 }, colorScheme: any(['light', 'dark']), locale: any(['en-GB', 'en-US', 'hi-IN', 'de-DE', 'ar-EG', 'ja-JP']), timezoneId: any(['Asia/Kolkata', 'America/Los_Angeles', 'Pacific/Auckland', 'UTC']), hasTouch: roll() < 0.5, reducedMotion: any(['reduce', 'no-preference']) });
  const page = await context.newPage(); page.setDefaultTimeout(2500);
  const history = []; const problems = [];
  const note = text => problems.push(`${text} | after: ${history.slice(-7).join(' > ')}`);
  page.on('pageerror', error => note(`page error: ${error.stack?.split('\n').slice(0, 3).join(' ')}`));
  page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource|ERR_|net::/.test(message.text())) note(`console: ${message.text().slice(0, 300)}`); });
  page.on('dialog', dialog => { note(`native dialog: ${dialog.message()}`); dialog.dismiss().catch(() => {}); });
  await page.goto(`${base}/`); await page.waitForTimeout(500);

  const actions = {
    tap: async () => {
      const found = await page.evaluateHandle(pick => {
        const scope = document.querySelector('dialog[open]') || document;
        const list = [...scope.querySelectorAll('button, a[href], summary, input[type=radio], select')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height && !e.disabled && !/^https?:|\/auth\/|privacy/.test(e.getAttribute('href') || '') && !/Sign out|Google/.test(e.textContent); });
        return list[Math.floor(pick * list.length)] || null;
      }, roll());
      const element = found.asElement(); if (!element) return 'nothing to tap';
      const label = await element.evaluate(e => (e.getAttribute('aria-label') || e.textContent || e.name).trim().slice(0, 30));
      if (await element.evaluate(e => e.tagName === 'SELECT')) { const values = await element.evaluate(e => [...e.options].map(o => o.value)); await element.selectOption(any(values)).catch(() => {}); } else await element.click({ timeout: 1200, noWaitAfter: true }).catch(() => {});
      return label;
    },
    type: async () => { const fields = await page.$$('dialog[open] input:not([type=radio]):not([type=checkbox]), dialog[open] textarea, main input:not([type=radio]):not([type=checkbox]), main textarea'); if (!fields.length) return ''; const text = any(JUNK); await any(fields).fill(text).catch(() => {}); return text.slice(0, 12); },
    go: async () => { const to = any(HASHES); await page.evaluate(hash => { location.hash = `#/${hash}`; }, to); return to; },
    key: async () => { const key = any(['Escape', 'Tab', 'Enter', 'Tab', ' ']); await page.keyboard.press(key); return key; },
    back: async () => { await page.evaluate(() => history.back()); },
    forward: async () => { await page.evaluate(() => history.forward()); },
    reload: async () => { await page.reload({ waitUntil: 'commit' }).catch(() => {}); await page.waitForTimeout(250); },
    turn: async () => { await page.setViewportSize({ width: any([320, 390, 740, 768, 899, 900, 1280]), height: any([360, 700, 844]) }); },
    network: async () => { const state = any([{ fail: null, slow: 0 }, { fail: null, slow: 0 }, { fail: '/api/' }, { fail: '/api/next-race' }, { fail: '/api/players' }, { fail: '/api/me' }, { slow: 1200 }, { hang: 1 }, { failPost: '/api/draft-picks' }, { failPost: '/predict' }, { failPost: '/api/profile' }]); Object.assign(mock.state, { fail: null, slow: 0, hang: 0, failPost: null }, state); return JSON.stringify(state); },
    offline: async () => { await context.setOffline(true); await page.waitForTimeout(200); if (roll() < 0.5) await context.setOffline(false); },
    online: async () => { await context.setOffline(false); },
    sleep: async () => { await page.evaluate(() => { let hidden = true; const real = Date.now; Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden }); document.dispatchEvent(new Event('visibilitychange')); Date.now = () => real() + 90_000; hidden = false; document.dispatchEvent(new Event('visibilitychange')); Date.now = real; }); },
    season: async () => { const scenario = any(['open', 'locked', 'live', 'complete']); mock.state.scenario = scenario; return scenario; },
    storage: async () => { const what = any(['clear', 'break', 'full']); await page.evaluate(kind => { if (kind === 'clear') localStorage.clear(); else if (kind === 'break') Object.keys(localStorage).forEach(key => localStorage.setItem(key, '{broken')); else { try { localStorage.setItem('filler', 'x'.repeat(5_100_000)); } catch { /* full */ } } }, what); return what; }
  };
  const bag = Object.entries({ tap: 26, type: 6, go: 9, key: 4, back: 3, forward: 1, reload: 2, turn: 2, network: 4, offline: 1, online: 3, sleep: 2, season: 2, storage: 1 }).flatMap(([name, weight]) => Array(weight).fill(name));

  for (let step = 0; step < STEPS && !page.isClosed(); step += 1) {
    const name = any(bag); history.push(name);
    const detail = await actions[name]().catch(error => { if (/closed|crash/i.test(error.message)) note(error.message.slice(0, 200)); return `(${error.message.slice(0, 40)})`; });
    if (detail) history[history.length - 1] += `:${String(detail).replace(/\s+/g, ' ')}`;
    await page.waitForTimeout(any([0, 30, 120]));
    if (step % 4) continue;
    const look = await page.evaluate(() => ({
      text: document.body.innerText, wide: document.documentElement.scrollWidth - innerWidth, empty: !document.querySelector('main')?.textContent.trim() && !document.querySelector('main .skeleton'), pwned: window.pwned,
      out: [...document.querySelectorAll('dialog[open]')].some(d => d.getBoundingClientRect().right > innerWidth + 1), at: location.hash, foreign: location.protocol !== 'http:'
    })).catch(() => null);
    if (!look) continue;
    if (look.foreign) { await context.setOffline(false); await page.goto(`${base}/`); continue; } // reloaded without a connection before the app was stored: the browser's own page
    const odd = /\b(undefined|NaN|null|\[object)\b|Invalid Date/.exec(look.text);
    if (odd) note(`shows "${look.text.slice(Math.max(0, odd.index - 60), odd.index + 30).replace(/\s+/g, ' ')}" at ${look.at}`);
    if (look.wide > 1) note(`${look.wide}px too wide at ${look.at} ${JSON.stringify(page.viewportSize())}`);
    if (look.empty) { await page.waitForTimeout(400); if (await page.evaluate(() => !document.querySelector('main')?.textContent.trim() && !document.querySelector('main .skeleton'))) note(`empty page at ${look.at}`); }
    if (look.pwned) note('foreign code ran'); if (look.out) note(`a dialog sticks out at ${look.at}`);
  }
  // Whatever happened: with the network back, the app must work again without help.
  await context.setOffline(false); Object.assign(mock.state, { fail: null, slow: 0, hang: 0, failPost: null });
  await page.goto(`${base}/#/home`); await page.reload();
  await page.locator('.hero h1').waitFor({ timeout: 6000 }).catch(() => note('the app does not come back'));
  return [...new Set(problems)];
}

const [from, to] = (process.env.SEED || '1-3').split('-').map(Number);
for (let seed = from; seed <= (to || from); seed += 1) {
  test(`tapping everything, sequence ${seed}`, { skip: !chromium && 'playwright-core is not installed', timeout: 90_000 }, async t => { assert.deepEqual((await monkey(seed, t)).map(line => line.slice(0, 700)).slice(0, 6), []); });
}

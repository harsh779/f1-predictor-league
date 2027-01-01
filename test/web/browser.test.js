'use strict';
// Needs Google Chrome and playwright-core. Set SHOTS=<folder> to save screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMock } = require('./mock-server');
let chromium;
try { ({ chromium } = require('playwright-core')); } catch { /* reported below */ }
const PORT = Number(process.env.WEB_TEST_PORT || 4510);
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;

test('web app in Chrome', { skip: !chromium && 'playwright-core is not installed' }, async t => {
  const mock = createMock();
  await new Promise(r => mock.server.listen(PORT, r));
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(async () => { await browser.close(); mock.server.closeAllConnections(); mock.server.close(); });
  // WEB_PART=2/4 runs every fourth step, starting with the second, so that parts can run side by side.
  const [part, parts] = (process.env.WEB_PART || '1/1').split('/').map(Number);
  const everyStep = t.test.bind(t); let steps = 0;
  t.test = (...step) => ((steps += 1) % parts === part % parts ? everyStep(...step) : null);
  const initial = { ...mock.state };
  const ready = page => page.waitForFunction(() => !document.querySelector('.boot, main .skeleton'), null, { timeout: 8000 });
  const open = async (hash = '#/home', set = {}, { width = 390, query = '', userAgent, before, colorScheme = 'light' } = {}) => {
    Object.assign(mock.state, initial, { predictions: null, draft: null, seasonPicks: {}, posts: [] }, set);
    const context = await browser.newContext({ viewport: { width, height: width < 900 ? 844 : 900 }, colorScheme, ...(userAgent && { userAgent }) });
    await before?.(context);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.problems = [];
    page.on('console', m => { if (m.type() === 'error' && !/status of (401|403|500)|ERR_INTERNET|ERR_FAILED|flagcdn|fonts\.g/.test(m.text() + m.location().url)) page.problems.push(m.text()); });
    page.on('pageerror', e => page.problems.push(e.message));
    await page.goto(`${BASE}/${query}${hash}`);
    await ready(page);
    return page;
  };
  const go = async (page, id) => { await page.evaluate(h => { location.hash = h; }, `#/${id}`); await page.waitForSelector(`.screen-${id.split('/')[0]}`); await ready(page); };
  const shot = async (page, name, fullPage = true) => { if (SHOTS) { await page.waitForTimeout(200); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage }); } };
  const text = page => page.locator('main').innerText();
  const choose = (page, name) => page.locator('.option', { hasText: name }).click();

  await t.test('a pick is drafted, survives a reload, and can be submitted', async () => {
    const page = await open('#/predict');
    await page.click('#pick-p1');
    await shot(page, 'picker-390', false);
    await choose(page, 'George Russell');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'pick-p1');
    await page.getByText(/Draft saved/).waitFor();
    assert.equal(mock.state.draft.p1, 'George Russell');
    await page.reload();
    await page.waitForSelector('#pick-p1.is-set');
    assert.match(await page.innerText('#pick-p1'), /George Russell/);
    assert.match(await text(page), /1 of 15 chosen/);
    await page.click('#pick-p2');
    assert.equal(await page.locator('.option', { hasText: 'George Russell' }).isDisabled(), true);
    await page.keyboard.press('Escape');
    for (const id of ['p2', 'p3', 'p10', 'p11', 'p21', 'p22', 'c1', 'c2', 'c5', 'c6', 'c11', 'w_race_loser', 'w_sprint_gainer', 'w_sprint_loser']) {
      await page.click(`#pick-${id}`); await page.locator('.option:not(:disabled)').first().click();
    }
    await page.getByRole('button', { name: 'Submit picks' }).click();
    await page.getByRole('button', { name: 'Submitted' }).waitFor();
    assert.equal(mock.state.predictions.w_race_loser, mock.state.predictions.w_sprint_gainer, 'one driver may fill two wildcards');
    await page.click('#pick-p1');
    const other = page.locator('.option:not(:disabled):not([aria-pressed=true])').first();
    const changed = await other.locator('.option-name').innerText(); await other.click();
    await page.getByRole('button', { name: 'Submit changes' }).waitFor();
    await page.getByText(/Draft saved/).waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'Submit changes' }).waitFor();
    assert.match(await page.innerText('#pick-p1'), new RegExp(changed), 'unsent changes to submitted picks are kept');
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('leaving straight after a pick still saves the draft', async () => {
    const page = await open('#/predict');
    await page.click('#pick-p3'); await choose(page, 'Oscar Piastri');
    await go(page, 'home'); await page.waitForTimeout(300);
    assert.equal(mock.state.draft?.p3, 'Oscar Piastri');
    await page.context().close();
  });

  await t.test('driver names open career details, and focus returns', async () => {
    const page = await open('#/picks', { scenario: 'locked' }, { width: 1440 });
    const link = page.locator('.table-picks .text-btn').first();
    await link.click();
    await page.getByText('Career totals as of March 2026').waitFor();
    await shot(page, 'driver-1440', false);
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog', { state: 'detached' });
    assert.equal(await link.evaluate(el => el === document.activeElement), true);
    await page.context().close();
  });

  await t.test('live telemetry opens, streams, and closes its stream', async () => {
    const page = await open('#/live', { scenario: 'live', streams: 0 });
    await page.getByRole('button', { name: 'Charles Leclerc, live details' }).click();
    await page.getByText('Live telemetry').waitFor();
    assert.match(await page.innerText('.gauges'), /287/);
    await shot(page, 'telemetry-live-390', false);
    assert.equal(mock.state.streams, 1);
    await page.getByRole('button', { name: 'Close' }).click(); await page.waitForTimeout(300);
    assert.equal(mock.state.streams, 0);
    await page.context().close();
  });

  await t.test('the live screen keeps what did not change and shows what did', async () => {
    const page = await open('#/live', { scenario: 'live' });
    await page.getByText('TRACK LIMITS: CAR 4 WARNING').waitFor();
    assert.match(await text(page), /1 stop/);
    await page.getByText('+9.876').waitFor({ timeout: 8000 });
    const shown = await text(page);
    assert.match(shown, /TRACK LIMITS: CAR 4 WARNING/); assert.match(shown, /1 stop/); assert.match(shown, /1:31\.204/); assert.match(shown, /\+2\.800/);
    await page.context().close();
  });

  await t.test('an overtake moves the driver, the space shows the gap, and a safety car ends the fights', async () => {
    const page = await open('#/live', { scenario: 'live' });
    const row = name => page.locator('.table-live tbody tr', { hasText: name });
    const space = name => row(name).evaluate(el => Number.parseInt(el.style.getPropertyValue('--space'), 10));
    await row('NOR').waitFor();
    await row('NOR').evaluate(el => { el.keptFromBefore = true; });
    assert.equal(await page.locator('.is-fight').count(), 0);
    mock.state.overtake = true;
    await page.waitForFunction(() => document.querySelector('.table-live tbody tr:nth-child(2)')?.textContent.includes('NOR'));
    assert.ok(await row('NOR').evaluate(el => el.keptFromBefore && el.getAnimations({ subtree: true }).some(a => a.effect.getKeyframes().some(k => /translateY/.test(k.transform)))), 'the same row slides to its new place');
    assert.match(await row('NOR').getAttribute('class'), /is-fight/);
    assert.equal(await space('NOR'), 0); assert.equal(await space('HAD'), 55, 'twelve seconds behind');
    await shot(page, 'live-overtake-390', false);
    mock.state.flag = 'SCDeployed';
    await page.getByText('Safety car').waitFor();
    assert.equal(await page.locator('.is-fight').count(), 0);
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('your picks are compared with the race, and only in the race', async () => {
    const page = await open('#/live', { scenario: 'live', predictions: { ...pickAll, p1: 'Max Verstappen', p2: 'Oscar Piastri', p21: 'Valtteri Bottas' } });
    const mine = page.locator('.mine');
    await mine.getByText('1 of 7 exact').waitFor();
    await mine.locator('summary').click();
    assert.match(await mine.innerText(), /Verstappen\s+Exact/); assert.match(await mine.innerText(), /Piastri\s+Now P4, 2 off/); assert.match(await mine.innerText(), /Bottas\s+Out, 1 off/);
    await shot(page, 'live-mine-390', false);
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('the app wears the colours of the race, on every screen, in light and dark', async () => {
    const page = await open('#/rules', { country: 'gb' });
    const colour = name => page.evaluate(n => document.documentElement.style.getPropertyValue(n), name);
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--race') === '#012169');
    const day = await colour('--bg');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(before => document.documentElement.style.getPropertyValue('--bg') !== before, day);
    mock.state.country = 'be';
    await go(page, 'home');
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--race') === '#fdda24');
    assert.equal(await page.locator('meta[name=theme-color]').getAttribute('content'), '#fdda24');
    assert.equal(await page.locator('.hero .edge-blocks').count(), 1);
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('screens show what is saved at once, then what is new, and a wrong copy never stays', async () => {
    const page = await open('#/standings');
    await go(page, 'calendar'); await go(page, 'home');
    // The server is slow now. What was seen before must be there without waiting. The answer takes far longer than a slow
    // test computer can stall, so only the saved copy can be early enough: a stall is not mistaken for waiting.
    mock.state.slow = 6000;
    for (const [id, what] of [['standings', '.table-league'], ['calendar', '.calendar'], ['home', '.hero h1']]) {
      const started = Date.now();
      await page.evaluate(h => { location.hash = h; }, `#/${id}`);
      await page.locator(`.screen-${id} ${what}`).waitFor();
      assert.ok(Date.now() - started < 4000, `${id} took ${Date.now() - started} ms`);
    }
    // The answer takes far longer than a slow test computer needs to start the app: only the saved copy can be this early.
    mock.state.slow = 6000;
    const started = Date.now();
    await page.reload(); await page.locator('.hero h1').waitFor();
    assert.ok(Date.now() - started < 4000, `the app opened after ${Date.now() - started} ms`);
    mock.state.slow = 1500;
    // A draft from another device replaces the saved answer. The hero is drawn once more, with one countdown.
    mock.state.draft = { p1: 'George Russell' };
    await page.reload(); await page.getByText('1 of 15 chosen, not submitted yet.').waitFor();
    assert.equal(await page.locator('.countdown').count(), 1);
    // Signed out on the server meanwhile: the saved league does not stay on the screen.
    mock.state.signedIn = false;
    await page.reload(); await page.locator('.auth').waitFor();
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('league:last:/api/me')).length), 0);
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('Predict opens at once and in place, and neither a slow answer nor another device costs a pick', async () => {
    const page = await open('#/predict', { draft: { p1: 'Max Verstappen', p2: 'Lando Norris' }, seasonPicks: { season_driver: 'Max Verstappen', season_constructor: 'McLaren' } });
    await go(page, 'home');
    mock.state.slow = 5000; // far longer than a stall, and still inside the eight seconds a step waits
    // Meanwhile another device changed the draft.
    mock.state.draft = { season: 2027, p1: 'George Russell', p2: 'Oscar Piastri', saved_at: new Date().toISOString() };
    mock.state.posts = [];
    await page.evaluate(() => { window.jumps = 0; new PerformanceObserver(list => list.getEntries().forEach(e => { window.jumps += e.value; })).observe({ type: 'layout-shift' }); });
    const started = Date.now();
    await page.evaluate(() => { location.hash = '#/predict'; });
    await page.locator('#pick-p1.is-set').waitFor();
    assert.ok(Date.now() - started < 4000, `Predict took ${Date.now() - started} ms`);
    assert.equal(await page.locator('.submit-bar button').isDisabled(), true, 'nothing is submitted before the server answered');
    await page.click('#pick-p1'); await choose(page, 'Charles Leclerc');
    assert.match(await page.innerText('#pick-p1'), /Charles Leclerc/);
    await page.click('#pick-p3'); // this list is still open when the answer comes
    await page.waitForFunction(() => /Oscar Piastri/.test(document.querySelector('#pick-p2').textContent));
    await choose(page, 'Lewis Hamilton');
    await page.getByText(/Draft saved/).waitFor();
    assert.deepEqual(['p1', 'p2', 'p3'].map(id => mock.state.draft[id]), ['Charles Leclerc', 'Oscar Piastri', 'Lewis Hamilton'], 'the choice made here, on top of the other device');
    assert.equal(await page.locator('.submit-bar button').isDisabled(), false);
    assert.ok(await page.evaluate(() => window.jumps) < 0.02, `the page jumped by ${await page.evaluate(() => window.jumps)}`);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.screen-predict h1, .card-champions h2')].map(e => e.tagName)), ['H2', 'H1'], 'the open champion picks come first');
    // Gone before the answer: the choice waits on this device and is saved next time.
    await go(page, 'home');
    await page.evaluate(() => { location.hash = '#/predict'; }); await page.locator('#pick-p10').click(); await choose(page, 'Pierre Gasly');
    await page.evaluate(() => { location.hash = '#/rules'; }); await page.waitForTimeout(100);
    mock.state.slow = 0;
    await go(page, 'predict'); await page.getByText(/Draft saved/).waitFor();
    assert.equal(mock.state.draft.p10, 'Pierre Gasly'); assert.equal(mock.state.draft.p1, 'Charles Leclerc');
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('speed limits: nothing moves, nothing is asked twice, and coming back keeps the place', async () => {
    const page = await open('#/home');
    const asked = [];
    page.on('request', request => { const path = new URL(request.url()).pathname; if (/^\/(api|predict)/.test(path)) asked.push(`${request.method()} ${path}`); });
    const counted = () => { const twice = asked.filter((path, i) => asked.indexOf(path) !== i); const list = [...asked]; asked.length = 0; return { twice, list }; };
    await page.waitForTimeout(2500); // the other tabs get ready
    await page.evaluate(() => localStorage.setItem('league:notifications-dismissed', '1'));
    asked.length = 0;

    await page.reload(); await page.locator('.hero h1').waitFor(); await page.waitForTimeout(1000);
    const start = counted();
    assert.deepEqual(start.twice, [], 'opening asks for everything once');
    assert.deepEqual(start.list.filter(path => path.startsWith('POST')), [], 'opening writes nothing');
    assert.ok(start.list.length <= 10, start.list.join(', '));

    await page.evaluate(() => { window.moved = []; new PerformanceObserver(list => list.getEntries().forEach(e => window.moved.push([location.hash, e.value]))).observe({ type: 'layout-shift' }); });
    for (const id of ['predict', 'live', 'standings', 'calendar', 'more', 'home']) {
      await page.evaluate(h => { location.hash = h; }, `#/${id}`);
      await page.waitForFunction(name => document.querySelector(`.screen-${name}`), id);
      assert.equal(await page.locator('main .skeleton').count(), 0, `${id} is there at once, although it was never opened`);
      await page.waitForTimeout(500);
      assert.deepEqual(counted().twice, [], id);
    }
    const moved = await page.evaluate(() => window.moved.filter(([, by]) => by > 0.02));
    assert.deepEqual(moved, []);

    // Back after a while in the background: the same place, without a jump.
    await go(page, 'standings');
    await page.evaluate(() => window.scrollTo(0, 300));
    const places = await page.evaluate(async () => {
      let hidden = true; const real = Date.now;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event('visibilitychange'));
      Date.now = () => real() + 120_000; hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      Date.now = real;
      const seen = new Set(); const end = performance.now() + 1500;
      while (performance.now() < end) { await new Promise(requestAnimationFrame); seen.add(Math.round(window.scrollY)); }
      return [...seen];
    });
    assert.deepEqual(places, [300]);

    // Several quick choices are one request.
    await go(page, 'predict'); await page.waitForTimeout(300); asked.length = 0;
    await page.click('#pick-p1'); await choose(page, 'George Russell');
    await page.click('#pick-p2'); await choose(page, 'Max Verstappen');
    await page.getByText(/Draft saved/).waitFor();
    assert.ok(asked.filter(path => path === 'POST /api/draft-picks').length <= 2);
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('an old copy on one device never replaces newer picks from another', async () => {
    const page = await open('#/predict', { predictions: { ...pickAll } });
    await go(page, 'home');
    // The laptop submits other picks. The phone still shows the old ones while it waits, one is changed, and the screen is left.
    const newer = { ...pickAll, p1: 'Lewis Hamilton', p2: 'Oscar Piastri', p3: 'Lando Norris', w_race_loser: 'Max Verstappen' };
    mock.state.predictions = { ...newer, submitted_at: new Date().toISOString() };
    mock.state.slow = 1500;
    await page.evaluate(() => { location.hash = '#/predict'; }); await page.click('#pick-p10'); await choose(page, 'Carlos Sainz');
    await page.evaluate(() => { location.hash = '#/rules'; }); await page.waitForTimeout(200);
    mock.state.slow = 0;
    await go(page, 'predict'); await page.waitForFunction(() => /Lewis Hamilton/.test(document.querySelector('#pick-p1')?.textContent));
    assert.match(await page.innerText('#pick-p10'), /Carlos Sainz/);
    await page.getByRole('button', { name: 'Submit changes' }).click(); await page.getByRole('button', { name: 'Submitted' }).waitFor();
    assert.deepEqual(Object.fromEntries(Object.keys(newer).map(key => [key, mock.state.predictions[key]])), { ...newer, p10: 'Carlos Sainz' });
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('league:pending')).length), 0);
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('champion picks made on a slow line are saved, also when the screen is left at once', async () => {
    const page = await open('#/predict'); await go(page, 'home');
    mock.state.slow = 1500;
    await page.evaluate(() => { location.hash = '#/predict'; });
    await page.click('#pick-season_driver'); await choose(page, 'Lando Norris'); await page.click('#pick-season_constructor'); await choose(page, 'McLaren');
    assert.match(await page.innerText('.card-champions'), /Saving/); assert.doesNotMatch(await page.innerText('.card-champions'), /Choose both/);
    await page.evaluate(() => { location.hash = '#/rules'; }); await page.waitForTimeout(200); mock.state.slow = 0;
    assert.equal(mock.state.seasonPicks.season_driver, undefined);
    await go(page, 'predict'); await page.getByText('Saved. You can change them until the lock.').waitFor();
    assert.deepEqual([mock.state.seasonPicks.season_driver, mock.state.seasonPicks.season_constructor], ['Lando Norris', 'McLaren']);
    await page.context().close();
  });

  await t.test('with full storage picks still work, and without any storage the app still opens', async () => {
    const page = await open('#/predict');
    await page.evaluate(() => { let size = 2 ** 20; while (size > 0) { try { localStorage.setItem(`other-${size}-${Math.random()}`, 'x'.repeat(size)); } catch { size = Math.floor(size / 2); } } });
    await page.click('#pick-p1'); await choose(page, 'George Russell');
    assert.match(await page.innerText('#pick-p1'), /George Russell/);
    await page.getByText(/Draft saved/).waitFor(); assert.equal(mock.state.draft.p1, 'George Russell');
    assert.deepEqual(page.problems, []); await page.context().close();
    const blocked = context => context.addInitScript(() => { for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { get() { throw new DOMException('denied', 'SecurityError'); } }); });
    const signedOut = await open('#/home', { signedIn: false }, { before: blocked });
    await signedOut.locator('.auth').waitFor(); assert.deepEqual(signedOut.problems, []); await signedOut.context().close();
    const signedIn = await open('#/predict', { signedIn: true }, { before: blocked });
    await signedIn.click('#pick-p1'); await choose(signedIn, 'George Russell'); await signedIn.getByText(/Draft saved/).waitFor();
    for (const id of ['home', 'standings', 'profile', 'profile/settings', 'live', 'more']) await go(signedIn, id);
    assert.deepEqual(signedIn.problems, []); await signedIn.context().close();
  });

  await t.test('light or dark can be chosen, stays after a restart and signing out, and Automatic follows the device', async () => {
    const page = await open('#/profile/settings');
    const mode = () => page.evaluate(() => [document.documentElement.dataset.mode, getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)' ? 'light' : 'dark']);
    const both = async (name, step) => { await step?.(); await page.waitForFunction(m => document.documentElement.dataset.mode === m, name); assert.deepEqual(await mode(), [name, name]); };
    assert.equal(await page.getByRole('radio', { name: 'Automatic' }).isChecked(), true);
    await both('light');
    await both('dark', () => page.getByText('Dark', { exact: true }).click());
    await shot(page, 'appearance-dark-390', false);
    await page.reload(); await ready(page);
    await both('dark'); assert.equal(await page.getByRole('radio', { name: 'Dark' }).isChecked(), true);
    await page.goto(`${BASE}/privacy.html`); await both('dark');
    await page.goto(`${BASE}/#/profile/settings`); await ready(page);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.locator('.auth').waitFor(); await both('dark');
    mock.state.signedIn = true; await page.goto(`${BASE}/?again#/profile/settings`); await ready(page);
    await both('light', () => page.getByText('Light', { exact: true }).click());
    await page.emulateMedia({ colorScheme: 'dark' }); await page.waitForTimeout(100); await both('light');
    await both('dark', () => page.getByText('Automatic', { exact: true }).click());
    await both('light', () => page.emulateMedia({ colorScheme: 'light' }));
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('the season is drawn, and a result is shared as a picture without other names', async () => {
    const page = await open('#/standings', {}, { before: context => context.addInitScript(() => { navigator.canShare = () => Boolean(window.shareMenu); navigator.share = async data => { window.shared = data.files[0].type; }; }) });
    await page.getByText('Asha Rao leads by 6 points').waitFor();
    assert.equal(await page.locator('.season-chart path').count(), 10);
    assert.match(await page.locator('.table-league tbody tr', { hasText: 'Chen Li' }).innerText(), /up 2/);
    assert.match(await page.locator('.result-card').innerText(), /Japanese GP[\s\S]*20[\s\S]*3 exact calls\. Place 4/);
    const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Share result' }).click()]);
    const picture = require('fs').readFileSync(await saved.path());
    assert.deepEqual([...picture.subarray(1, 4)].map(c => String.fromCharCode(c)).join(''), 'PNG');
    assert.deepEqual([picture.readUInt32BE(16), picture.readUInt32BE(20)], [1080, 1350]);
    if (SHOTS) require('fs').writeFileSync(`${SHOTS}/share.png`, picture);
    await page.evaluate(() => { window.shareMenu = true; });
    await page.getByRole('button', { name: 'Share result' }).click();
    await page.waitForFunction(() => window.shared === 'image/png'); // a phone opens its own share menu
    assert.deepEqual(page.problems, []);
    // The table does not depend on the chart.
    mock.state.fail = '/api/season-progress';
    await go(page, 'home'); await go(page, 'standings');
    await page.locator('.table-league').waitFor();
    mock.state.fail = null;
    await page.context().close();
  });

  await t.test('the live screen survives a lost request and says when Formula 1 is silent', async () => {
    const page = await open('#/live', { scenario: 'live' });
    await page.getByText('TRACK LIMITS: CAR 4 WARNING').waitFor();
    const before = mock.state.boards;
    await page.waitForTimeout(2300);
    assert.ok(mock.state.boards - before >= 3, 'the server decides how often');
    mock.state.silent = 45;
    await page.getByText('Formula 1 has sent nothing for 45 seconds').waitFor({ timeout: 3000 });
    await shot(page, 'live-silent-390', false);
    mock.state.silent = null;
    await page.getByText('Formula 1 has sent nothing').waitFor({ state: 'hidden', timeout: 3000 });

    mock.state.hang = 1;
    const lost = Date.now();
    await page.getByText('Connection lost. Trying again.').waitFor({ timeout: 9000 });
    await page.getByText(/^updated|updated/).first().waitFor({ timeout: 4000 });
    assert.ok(Date.now() - lost < 11_000, `back after ${Date.now() - lost} ms`);
    // Coming back to the app cancels a request that is stuck, instead of waiting for it.
    mock.state.hang = 1; await page.waitForTimeout(700);
    const returned = mock.state.boards;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(800);
    assert.ok(mock.state.boards > returned);
    assert.match(await text(page), /1:31\.204/);
    await page.context().close();
  });

  await t.test('the archive chart is visible and drawn, and empty sessions are skipped', async () => {
    const page = await open('#/live', {}, { width: 1440 });
    assert.match(await text(page), /Latest result: Japanese GP, Race/);
    await page.getByRole('button', { name: /telemetry chart/ }).first().click();
    await page.waitForSelector('canvas.chart'); await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => { const c = document.querySelector('canvas'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(v => v); }), true);
    await shot(page, 'telemetry-chart-1440', false);
    await page.context().close();
  });

  const choose1 = async (page, id, name) => { await page.click(`#pick-${id}`); await page.locator('.option', { hasText: name }).first().click(); };
  const full = { p1: 'George Russell', p2: 'Kimi Antonelli', p3: 'Charles Leclerc', p10: 'Pierre Gasly', p11: 'Liam Lawson', p21: 'Fernando Alonso', p22: 'Lance Stroll', c1: 'Mercedes', c2: 'Ferrari', c5: 'Haas', c6: 'Racing Bulls', c11: 'Cadillac', w_race_loser: 'Lando Norris', w_sprint_gainer: 'Lando Norris', w_sprint_loser: 'Lando Norris' };

  await t.test('a pick changed while submitting is never shown as submitted', async () => {
    const page = await open('#/predict', { draft: { ...full, saved_at: new Date().toISOString() }, delayPost: 1200 });
    await page.getByRole('button', { name: 'Submit picks' }).click();
    await choose1(page, 'p1', 'Oscar Piastri');
    await page.getByText('without the change made after').waitFor();
    const sent = mock.state.posts.find(item => item.path === '/predict').data;
    assert.deepEqual([sent.p1, sent.race_slug], ['George Russell', 'miami']);
    assert.equal(await page.locator('.submit-bar .btn').innerText(), 'Submit changes');
    assert.equal(await page.locator('.submit-bar .btn').isEnabled(), true);
    await page.getByText('Draft saved').waitFor(); // or the draft would arrive in the next test
    await page.context().close();
  });

  await t.test('picks of another race are never shown as picks for this one', async () => {
    const page = await open('#/predict', { predictions: { ...full, submitted_at: new Date().toISOString() } });
    await page.getByText('Your submitted picks').waitFor();
    Object.assign(mock.state, { slug: 'next-race', fail: '/api/my-prediction' });
    await page.reload();
    await page.getByText('We could not check whether you already submitted').waitFor();
    assert.equal(await page.locator('.pick.is-set').count(), 0);
    assert.equal(await page.locator('#offline-banner').isVisible(), true);
    await go(page, 'home');
    await page.getByText('We could not check your picks').waitFor();
    assert.doesNotMatch(await text(page), /Your picks are in|You have not picked yet/);
    mock.state.fail = null;
    await page.context().close();
  });

  await t.test('champion picks only look saved when they are', async () => {
    const page = await open('#/predict', { failPost: '/api/season-picks' });
    await choose1(page, 'season_driver', 'Lando Norris');
    await page.getByText('Not saved yet').waitFor();
    await choose1(page, 'season_constructor', 'McLaren');
    await page.getByText(/^Not saved\. The server had a problem/).waitFor();
    mock.state.failPost = null;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByText('Saved. You can change them until the lock.').waitFor();
    assert.equal(mock.state.seasonPicks.season_driver, 'Lando Norris');
    await page.context().close();
  });

  await t.test('the countdown follows the server and does not flood it at the lock', async () => {
    const page = await open('#/home', { serverAhead: 29 });
    assert.match(await page.locator('.countdown').innerText(), /^0\s*days\s*(0|1)\s*hours/);
    let requests = 0;
    page.on('request', request => { if (request.url().includes('/api/next-race')) requests += 1; });
    mock.state.serverAhead = 31; // past the lock while the server still says open
    await page.reload();
    requests = 0;
    await page.waitForTimeout(6000);
    assert.ok(requests <= 3, `${requests} requests in six seconds`);
    await page.context().close();
  });

  await t.test('every block on the Predict screen is separated from the one above it', async () => {
    for (const width of [390, 1440]) {
      const page = await open('#/predict', {}, { width });
      await page.locator('.submit-bar').waitFor();
      await page.locator('.card-champions').waitFor();
      const gaps = await page.evaluate(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const blocks = [box('.card-champions'), box('.pick-body > .page-head'), box('.pick-groups')].sort((a, b) => a.top - b.top);
        return blocks.slice(1).map((block, i) => Math.round(block.top - blocks[i].bottom));
      });
      assert.ok(gaps.every(gap => gap >= 12), `at ${width}: gaps ${gaps}`);
      await page.context().close();
    }
  });

  await t.test('the submit bar is always in view above the navigation', async () => {
    const page = await open('#/predict', {}, { width: 390, height: 664 });
    for (const y of [0, 400, 1200]) {
      await page.evaluate(top => scrollTo(0, top), y);
      await page.waitForTimeout(100);
      const { bar, nav } = await page.evaluate(() => ({ bar: document.querySelector('.submit-bar').getBoundingClientRect().bottom, nav: document.querySelector('.tabbar').getBoundingClientRect().top }));
      assert.ok(bar <= nav, `at ${y}: bar ends at ${bar}, navigation starts at ${nav}`);
    }
    await page.context().close();
  });

  await t.test('round scores load when a player is opened', async () => {
    const page = await open('#/standings', {}, { width: 1440 });
    await page.getByRole('button', { name: 'Round scores for Asha Rao' }).click();
    await page.getByText('Adjustment: Late email picks').waitFor();
    await shot(page, 'standings-expanded-1440');
    await page.context().close();
  });

  await t.test('Home puts the track first and the league leaders last', async () => {
    const titles = page => page.locator('main .card-title:visible').allInnerTexts();
    for (const width of [390, 1440]) {
      const page = await open('#/home', {}, { width });
      assert.deepEqual(await titles(page), ['Track and weather', 'Weekend schedule', 'Paddock news', 'League leaders']);
      const tops = await page.locator('main .card').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().top));
      assert.equal(Math.max(...tops), tops.at(-1), 'the leaders are below everything else');
      await shot(page, `home-order-${width}`);
      assert.deepEqual(page.problems, []);
      await page.context().close();
    }
    const page = await open('#/home', { scenario: 'complete' });
    assert.deepEqual(await titles(page), ['Paddock news', 'League leaders']);
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('a forecast never shows a track temperature', async () => {
    const page = await open('#/home', { forecast: true });
    const card = page.locator('.card', { hasText: 'Track and weather' });
    assert.match(await card.innerText(), /22°C/);
    assert.equal(await card.locator('dt', { hasText: /^Track$/ }).count(), 0);
    await page.context().close();
  });

  await t.test('offline shows saved data, never the login screen', async () => {
    const page = await open('#/home');
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await go(page, 'standings');
    await page.context().setOffline(true);
    await page.reload(); await page.waitForSelector('.table-league');
    assert.equal(await page.locator('.auth').count(), 0);
    assert.match(await page.innerText('#offline-banner'), /^You are offline/);
    assert.equal(await page.evaluate(() => scrollY), 0, 'the banner does not push the page under itself');
    assert.ok(await page.evaluate(() => document.querySelector('#offline-banner').getBoundingClientRect().top >= document.querySelector('#topbar').getBoundingClientRect().bottom - 1), 'the banner is not hidden by the header');
    await shot(page, 'offline-390', false);
    await go(page, 'rules'); assert.match(await text(page), /Deadline/);
    await go(page, 'predict'); assert.match(await text(page), /No connection/, 'data never loaded is explained');
    await page.context().setOffline(false);
    await go(page, 'standings'); await page.waitForSelector('#offline-banner', { state: 'hidden' });
    await page.context().close();
  });

  await t.test('a new server version offers one update', async () => {
    const page = await open('#/home');
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    mock.state.version = '9.9.1';
    await page.reload();
    await page.getByRole('button', { name: 'Update' }).click();
    await page.waitForFunction(async () => (await caches.keys()).join() === 'league-shell-9.9.1');
    await page.waitForSelector('.hero-title');
    assert.equal(await page.getByRole('button', { name: 'Update' }).count(), 0);
    await page.context().close();
  });

  await t.test('an app that stayed open learns about a new version once', async () => {
    const page = await open('#/standings');
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    mock.state.version = '9.9.2';
    const away = () => page.evaluate(() => {
      const now = Date.now();
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      Date.now = () => now + 120_000;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    });
    await away();
    await page.getByRole('button', { name: 'Update' }).waitFor();
    await away();
    await page.waitForTimeout(800);
    assert.equal(await page.getByRole('button', { name: 'Update' }).count(), 1, 'the same version is offered once');
    mock.state.version = '9.9.3';
    await away();
    await page.waitForTimeout(1500);
    assert.equal(await page.getByRole('button', { name: 'Update' }).count(), 1, 'a newer version replaces the notice');
    await page.getByRole('button', { name: 'Update' }).click();
    await page.waitForFunction(async () => (await caches.keys()).join() === 'league-shell-9.9.3');
    await page.waitForSelector('.table-league');
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Mobile Safari/537.36';
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';

  await t.test('the first screen has one button to sign in and one to join with a code', async () => {
    const google = context => context.route('**/auth/google**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Google</h1>' }));
    const page = await open('', { signedIn: false }, { before: google });
    assert.equal(await page.getByRole('link', { name: 'Sign in with Google' }).getAttribute('href'), '/auth/google');
    const join = page.getByRole('button', { name: 'Join the league' });
    assert.ok(await join.isVisible(), 'without opening anything first');
    await shot(page, 'front-code-390');
    await page.getByLabel('Invitation code').fill('wrong');
    await join.click();
    await page.getByText('That code does not work.').waitFor();
    assert.equal(new URL(page.url()).pathname, '/', 'nobody is sent to Google with a wrong code');
    await shot(page, 'front-code-wrong-390');
    await page.getByLabel('Invitation code').fill('boxbox22');
    assert.equal(await page.getByText('That code does not work.').isVisible(), false);
    await page.keyboard.press('Enter');
    await page.waitForURL('**/auth/google?invite=boxbox22');
    await page.context().close();
  });

  await t.test('an invitation link leads to one clear button', async () => {
    const page = await open('', { signedIn: false }, { query: '?invite=BOXBOX22' });
    const target = () => page.getByRole('link', { name: 'Join with Google' }).getAttribute('href');
    assert.equal(await target(), '/auth/google?invite=BOXBOX22');
    assert.match(await text(page), /You are invited/);
    assert.equal(await page.getByLabel('Invitation code').count(), 0);
    assert.equal(new URL(page.url()).search, '');
    await shot(page, 'front-invited-390');
    await page.reload(); await page.waitForSelector('.auth');
    assert.equal(await target(), '/auth/google?invite=BOXBOX22', 'kept while Google is open');
    await page.context().route('**/auth/google**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Google</h1>' }));
    await page.getByRole('link', { name: 'Sign in without joining' }).click(); await page.waitForURL('**/auth/google');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('invite')), null, 'and forgotten when they do not want to join');
    await page.context().close();
    const old = await open('', { signedIn: false }, { query: '?error=invite_wrong' });
    assert.match(await old.innerText('#code-error'), /does not work any more/);
    await shot(old, 'front-old-link-1440', false);
    await old.context().close();
  });

  await t.test('a watcher sees the racing, never the league, and joins with the code', async () => {
    const page = await open('#/home', { member: false, playing: false, isAdmin: false });
    assert.deepEqual(await page.locator('#tabbar a').allInnerTexts(), ['Home', 'Live', 'Standings', 'Calendar', 'More']);
    assert.match(await text(page), /Practice 1 starts in/);
    assert.doesNotMatch(await text(page), /picks|Asha/i);
    assert.equal(await page.locator('.offer').count(), 0);
    await shot(page, 'watcher-home-390');
    await go(page, 'standings');
    assert.match(await text(page), /world championship/);
    assert.doesNotMatch(await page.innerText('.segments'), /League/);
    await go(page, 'more');
    assert.doesNotMatch(await text(page), /Everyone.s picks|Seasons|Notifications/);
    assert.doesNotMatch(await text(page), /\bfalse\b|undefined/);
    await shot(page, 'watcher-more-390');
    for (const id of ['predict', 'picks', 'history']) { await page.evaluate(hash => { location.hash = hash; }, `#/${id}`); await page.waitForSelector('.screen-join'); }
    await shot(page, 'join-390');
    await page.getByLabel('Invitation code').fill('boxbox22');
    await page.getByRole('button', { name: 'Join the league' }).click();
    await page.getByText('Welcome to the league.').waitFor();
    await page.getByRole('button', { name: 'Yes, I want to play' }).waitFor();
    assert.match(await page.innerText('#tabbar'), /Predict/);
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('somebody who watched and opens the invitation link is let in', async () => {
    const page = await open('#/home', { member: false, playing: false }, { query: '?invite=BOXBOX22' });
    await page.getByText('Welcome to the league.').waitFor();
    assert.match(await text(page), /League leaders/);
    await page.context().close();
  });

  await t.test('a score is explained pick by pick, also from a notification', async () => {
    const page = await open('#/standings');
    await page.getByRole('button', { name: /Round scores for Asha/ }).click();
    await shot(page, 'rounds-390', false);
    await page.getByRole('button', { name: /Why .* in round 1/ }).click();
    const dialog = page.locator('dialog');
    await dialog.getByText('3 exact calls out of 13').waitFor();
    const shown = await dialog.innerText();
    for (const part of [/Australian GP: Asha Rao/, /George Russell/, /P22 did not finish/, /Team 5-6/, /Total/]) assert.match(shown, part);
    assert.ok(await page.evaluate(() => { const d = document.querySelector('.dialog-body'); return d.scrollWidth <= d.clientWidth + 1; }), 'fits a phone');
    await shot(page, 'why-390', false);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /Why .* in round 2/ }).click();
    await page.getByText('Lowest score of the round').waitFor();
    await page.context().close();
    const tapped = await open('#/standings/round/australian');
    await tapped.locator('dialog').getByText('3 exact calls').waitFor();
    assert.deepEqual(tapped.problems, []);
    await tapped.context().close();
  });

  await t.test('a new player without a race stands last, not first with zero', async () => {
    const page = await open('#/standings', { newcomer: true });
    const row = page.locator('.table-league tbody tr:not(.detail-row)').last();
    assert.match(await row.innerText(), /Nia New/); assert.match(await row.innerText(), /New\s*$/);
    assert.match(await page.locator('.table-league tbody tr').first().innerText(), /Asha Rao/);
    await page.context().close();
  });

  await t.test('playing is confirmed once, with the consequences in view', async () => {
    const page = await open('#/predict', { playing: false });
    const shown = await text(page);
    assert.match(shown, /Every race counts/); assert.match(shown, /5 points less/); assert.match(shown, /The winner receives a prize/);
    assert.equal(await page.locator('#pick-p1').count(), 0);
    await shot(page, 'play-390');
    await page.getByRole('button', { name: 'Yes, I want to play' }).click();
    await page.waitForSelector('#pick-p1');
    assert.equal(mock.state.posts.filter(post => post.path === '/api/play').length, 1);
    await page.reload(); await page.waitForSelector('#pick-p1');
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('a browser inside another app is told to open Chrome', async () => {
    const page = await open('', { signedIn: false }, { userAgent: ANDROID.replace('Pixel 9', 'Pixel 9; wv') });
    assert.match(await text(page), /Open this page in Chrome/);
    await page.context().close();
  });

  await t.test('Android: notifications are turned on, tested and turned off, and signing out ends them', async () => {
    const fake = context => Promise.all([context.grantPermissions(['notifications']), context.addInitScript(() => {
      // Chrome in a test window has no push account, so only its answer is replaced.
      let active = localStorage.getItem('fake-push') && true;
      const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: async () => { active = false; localStorage.removeItem('fake-push'); return true; } };
      PushManager.prototype.subscribe = async options => { window.pushKeyLength = options.applicationServerKey.length; active = true; localStorage.setItem('fake-push', '1'); return subscription; };
      PushManager.prototype.getSubscription = async () => (active ? subscription : null);
    })]);
    const page = await open('#/home', {}, { userAgent: ANDROID, before: fake });
    const sent = path => mock.state.posts.filter(post => post.path === path).length;
    await page.locator('.offer').waitFor();
    await shot(page, 'home-offer-390', false);
    await page.getByRole('button', { name: 'Turn on' }).click();
    await page.getByText('Notifications are on.').waitFor();
    assert.equal(await page.locator('.offer').count(), 0);
    assert.equal(await page.evaluate(() => window.pushKeyLength), 65);
    assert.equal(sent('/api/push/subscribe'), 1);
    await go(page, 'profile/settings');
    await page.getByRole('button', { name: 'Send a test' }).click();
    await page.getByText('Sent. It should appear').waitFor();
    await shot(page, 'more-390');
    await page.reload(); await page.waitForSelector('.screen-profile');
    await page.getByRole('button', { name: 'Turn off' }).waitFor();
    assert.equal(sent('/api/push/subscribe'), 2, 'the address is refreshed at every start');
    await page.getByRole('button', { name: 'Turn off' }).click();
    await page.getByRole('button', { name: 'Turn on notifications' }).click();
    await page.getByRole('button', { name: 'Turn off' }).waitFor();
    await page.getByRole('button', { name: /Sign out/ }).click(); await page.waitForSelector('.auth');
    assert.equal(sent('/api/push/unsubscribe'), 2);
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('iPhone: Safari explains the installation, and an offer can be declined for good', async () => {
    const safari = context => context.addInitScript(() => { delete window.PushManager; });
    const page = await open('#/home', {}, { userAgent: IPHONE, before: safari });
    assert.match(await page.innerText('.offer'), /Install the app/);
    await page.getByRole('button', { name: 'How to install' }).click();
    await page.locator('dialog').getByText('Add to Home Screen, then Add').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Not now' }).click();
    await page.reload(); await ready(page); await page.waitForTimeout(300);
    assert.equal(await page.locator('.offer').count(), 0);
    await go(page, 'profile/settings');
    assert.match(await text(page), /only in the installed app/);
    await page.context().close();
  });

  await t.test('installing is one tap where the browser can, and a picture guide where it cannot', async () => {
    const steps = async page => { await page.getByRole('button', { name: /Install the app/ }).click(); return page.locator('.guide li').allInnerTexts(); };
    const version = number => IPHONE.replace('Version/26.0', `Version/${number}`);
    for (const [userAgent, count, first] of [[version('27.3'), 4, /lines beside the address/], [version('26.0'), 4, /dots beside the address/], [version('18.5'), 2, /Share, at the bottom/], [IPHONE.replace('Version/26.0', 'CriOS/144.0'), 3, /Share, beside/], [ANDROID, 2, /dots at the top right/]]) {
      const page = await open('#/more', {}, { userAgent });
      const shown = await steps(page);
      assert.equal(shown.length, count, userAgent); assert.match(shown[0], first); assert.match(shown.at(-1), /Home screen/i);
      if (count === 4) await shot(page, `install-${first.source.slice(0, 5)}-390`, false);
      assert.deepEqual(page.problems, []);
      await page.context().close();
    }
    const page = await open('#/more', {}, { userAgent: ANDROID });
    await page.evaluate(() => { const event = new Event('beforeinstallprompt', { cancelable: true }); event.prompt = () => { window.prompted = (window.prompted || 0) + 1; }; event.userChoice = Promise.resolve({ outcome: 'dismissed' }); window.dispatchEvent(event); });
    await page.getByRole('button', { name: /Install the app/ }).click();
    assert.equal(await page.evaluate(() => window.prompted), 1, 'the browser asks itself');
    assert.equal(await page.locator('.guide').count(), 0);
    await page.context().close();
  });

  await t.test('a push message becomes a notification with the right look', async () => {
    const page = await open('#/home', {}, { before: context => context.grantPermissions(['notifications']) });
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    const cdp = await page.context().newCDPSession(page);
    const registration = new Promise(resolve => cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => registrations[0] && resolve(registrations[0].registrationId)));
    await cdp.send('ServiceWorker.enable');
    const deliver = async data => cdp.send('ServiceWorker.deliverPushMessage', { origin: BASE, registrationId: await registration, data });
    const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => ({ title: n.title, body: n.body, tag: n.tag, badge: n.badge, url: n.data.url })));
    await deliver(JSON.stringify({ title: 'Make your picks: Bahrain Grand Prix', body: 'Less than 1 hour left.', url: '/#/predict', tag: 'picks-bahrain' }));
    const until = async count => { for (let i = 0; i < 50 && (await shown()).length < count; i += 1) await page.waitForTimeout(100); return shown(); };
    await until(1);
    assert.deepEqual(await shown(), [{ title: 'Make your picks: Bahrain Grand Prix', body: 'Less than 1 hour left.', tag: 'picks-bahrain', badge: `${BASE}/icons/badge-96.png`, url: '/#/predict' }]);
    await deliver('not json');
    assert.ok((await until(2)).some(n => n.title === 'F1 Strategy League'), 'an unreadable message still shows something');
    // A tap makes the worker tell the open app where to go.
    await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { open: '#/predict' } })));
    await page.waitForSelector('.screen-predict');
    await page.context().close();
  });

  await t.test('the page says what the app is before any script runs, and the sign-in page says the same', async () => {
    const signIn = await open('', { signedIn: false });
    const shown = await text(signIn); await signIn.context().close();
    for (const width of [320, 390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, javaScriptEnabled: false });
      const page = await context.newPage(); await page.goto(`${BASE}/`);
      assert.match(await page.innerText('h1'), /^F1\s+Strategy League$/);
      const lines = await page.locator('.welcome p:not(.notice), .welcome h2').allInnerTexts();
      assert.ok(lines.length >= 10);
      for (const line of lines) assert.ok(shown.includes(line), `the sign-in page also says: ${line}`);
      assert.ok(await page.getByRole('link', { name: 'Privacy policy' }).isVisible());
      assert.ok(await page.locator('noscript .notice').isVisible()); assert.equal(await page.locator('.boot').isVisible(), false);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shot(page, `welcome-${width}`); await context.close();
    }
  });

  await t.test('while the app loads, a new visitor reads what it is, and a signed-in player only sees that it loads', async () => {
    for (const known of [true, false]) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
      if (known) await context.addInitScript(() => localStorage.setItem('league:last:/api/me', '{"at":1,"data":{}}'));
      const page = await context.newPage(); page.setDefaultTimeout(8000);
      await page.route('**/js/app.js', () => {}); // never arrives
      await page.goto(`${BASE}/`, { waitUntil: 'commit' });
      await page.locator('.boot').waitFor(); await page.locator('.welcome .fine').last().waitFor({ state: known ? 'hidden' : 'visible' });
      assert.equal(await page.locator('.welcome h1').isVisible(), !known);
      await shot(page, `loading-${known ? 'known' : 'new'}-390`, false); await context.close();
    }
  });

  await t.test('the privacy page opens without signing in, and from the installed app', async () => {
    const page = await open('', { signedIn: false });
    // Google shows the name of the app at sign-in only if this public page explains the app and links to its privacy policy.
    assert.match(await page.innerText('h1'), /^F1\s+Strategy League$/);
    assert.match(await text(page), /prediction game/);
    await shot(page, 'front-390');
    await page.getByRole('link', { name: 'Privacy' }).click();
    await page.getByRole('heading', { name: 'Who can see it' }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/privacy.html');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot(page, 'privacy-390');
    await page.goto(new URL('/', page.url()).href);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); await page.getByRole('link', { name: 'Privacy' }).click();
    await page.getByRole('heading', { name: 'Who can see it' }).waitFor();
    await page.context().close();
  });

  await t.test('sign-in errors are explained, and server errors keep the session', async () => {
    const page = await open('', { signedIn: false }, { query: '?error=name_pending' });
    assert.match(await page.innerText('[role=alert]'), /administrator has been asked/);
    assert.equal(new URL(page.url()).search, '');
    await shot(page, 'auth-390');
    await page.context().close();
    const broken = await open('#/home', { fail: '/api/me' });
    assert.equal(await broken.locator('.auth').count(), 0);
    mock.state.fail = null;
    await broken.getByRole('button', { name: 'Try again' }).click();
    await broken.waitForSelector('.hero-title');
    await broken.context().close();
  });

  await t.test('no winner is declared until the season is closed', async () => {
    const page = await open('#/home', { scenario: 'complete' });
    assert.match(await text(page), /Asha Rao leads after the final race[\s\S]*bonuses have not been added/);
    await page.context().close();
    const closed = await open('#/home', { scenario: 'complete', closed: true });
    assert.match(await text(closed), /Asha Rao wins the league[\s\S]*Second place: Ben Carter and Chen Li/);
    await closed.context().close();
  });

  await t.test('one failed section can be retried without breaking the page', async () => {
    const page = await open('#/home', { fail: '/api/season-leaderboard' });
    assert.match(await text(page), /Miami/);
    mock.state.fail = null;
    await page.getByRole('button', { name: 'Try again' }).first().click();
    await page.waitForSelector('.leaders');
    await page.context().close();
  });

  await t.test('hostile names stay plain text everywhere', async () => {
    const page = await open('#/home', { scenario: 'locked' }, { width: 1440 });
    for (const id of ['standings', 'picks', 'admin']) {
      await go(page, id);
      assert.match(await text(page), /onerror=window\.pwned=1/i, id);
    }
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    assert.equal(await page.locator('main img[src="x"], a[href^="javascript"]').count(), 0);
    await page.context().close();
  });

  await t.test('players cannot open administration', async () => {
    const page = await open('#/admin', { isAdmin: false });
    assert.match(await text(page), /Picks lock in/);
    await page.context().close();
  });

  await t.test('the administrator says for how many people a new code is', async () => {
    const page = await open('#/admin');
    const cardOf = page.locator('.card', { hasText: 'Invitations' }).first();
    assert.match(await cardOf.innerText(), /2 of 5 joined/); assert.match(await cardOf.innerText(), /Closed, everybody is in/);
    assert.equal(await cardOf.getByRole('button', { name: 'Share' }).count(), 1, 'a full code is not shared any more');
    await page.getByLabel('New code: for how many people?').fill('8');
    await page.getByRole('button', { name: 'Make code' }).click();
    await cardOf.getByText('0 of 8 joined').waitFor();
    assert.deepEqual(mock.state.posts.at(-1), { path: '/api/admin/invites', data: { places: 8 } });
    await cardOf.scrollIntoViewIfNeeded(); await cardOf.screenshot(SHOTS ? { path: `${SHOTS}/invitations-390.png` } : {});
    await cardOf.getByRole('button', { name: 'Delete' }).first().click();
    await page.locator('dialog').getByRole('button', { name: 'Delete code' }).click();
    await cardOf.getByText('0 of 8 joined').waitFor({ state: 'detached' });
    assert.deepEqual(page.problems, []);
    await page.context().close();
    const full = await open('', { signedIn: false }, { query: '?error=invite_full' });
    assert.match(await full.innerText('#code-error'), /has joined already/);
    await full.context().close();
  });

  await t.test('admin actions confirm first and send the agreed requests', async () => {
    const page = await open('#/admin', {}, { width: 1440 });
    const row = page.locator('.table-races tr', { hasText: 'Japanese' });
    await row.getByRole('button', { name: 'Score', exact: true }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(mock.state.posts.length, 0);
    await row.getByRole('button', { name: 'Score', exact: true }).click();
    await page.getByRole('button', { name: 'Score round' }).click(); await page.getByText('Scored.', { exact: true }).waitFor();
    assert.deepEqual(mock.state.posts[0], { path: '/api/finalize', data: { round: 3 } });
    await ready(page);
    await page.locator('.table-races tr', { hasText: 'Chinese' }).getByRole('button', { name: 'Do not count' }).click();
    await page.locator('dialog').getByRole('button', { name: 'Do not count' }).click(); await page.getByText('Round marked as not counting.').waitFor();
    assert.deepEqual(mock.state.posts[1], { path: '/api/admin/dismiss-race', data: { round: 2 } });
    await ready(page);
    await row.getByRole('button', { name: 'Enter results' }).click();
    await shot(page, 'admin-results-1440', false);
    for (let i = 0; i < 22; i += 1) { await page.fill(`[name="race.${i}.grid"]`, String(22 - i)); await page.fill(`[name="race.${i}.position"]`, String(i + 1)); }
    await page.getByRole('button', { name: 'Save results' }).click(); await page.getByText('Results saved').waitFor();
    const sent = mock.state.posts.at(-1);
    assert.equal(sent.path, '/api/admin/race-result');
    assert.equal(sent.data.round, 3);
    assert.deepEqual(sent.data.results[0], { position: 1, driver: 'Max Verstappen', team: 'Red Bull Racing', grid: 22, retired: false });
    assert.equal(sent.data.sprint, null);
    await ready(page);
    await page.getByText('All other rounds').click();
    await page.locator('.table-races tr', { hasText: 'Australian' }).getByRole('button', { name: 'Score again' }).click();
    await page.locator('dialog').getByRole('button', { name: 'Score again' }).click();
    await page.getByText('Round 1 changes').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Send test message' }).click();
    await page.locator('dialog').getByRole('button', { name: 'Send message' }).click();
    await page.getByText('Test message sent').waitFor();
    assert.equal(mock.state.posts.at(-1).path, '/api/admin/test-discord');
    await shot(page, 'admin-discord-1440');
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  for (const [country, colorScheme] of [['bh', 'light'], ['bh', 'dark'], ['be', 'light'], ['be', 'dark'], ['us', 'dark'], ['az', 'light']]) {
    await t.test(`all text can be read: ${country}, ${colorScheme}`, async () => {
      for (const [id, scenario] of [['home', 'open'], ['predict', 'open'], ['predict', 'locked'], ['live', 'live'], ['standings', 'open'], ['calendar', 'open'], ['more', 'open'], ['profile', 'open'], ['profile/badges', 'open'], ['profile/settings', 'open'], ['profile/5', 'open'], ['admin', 'open']]) {
        const page = await open(`#/${id}`, { scenario, country, predictions: scenario === 'open' ? null : pickAll }, { colorScheme });
        await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--race'));
        await page.waitForTimeout(150);
        const faint = await page.evaluate(() => {
          const rgba = value => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = value; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
          const light = c => c.slice(0, 3).map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
          const ground = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (getComputedStyle(e).display !== 'contents' && rgba(c)[3] === 255) return rgba(c); } return rgba(getComputedStyle(document.body).backgroundColor); };
          return [...document.querySelectorAll('body *')].filter(e => e.offsetParent && !e.closest('svg, :disabled') && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())).map(e => {
            const style = getComputedStyle(e); const [a, b] = [light(rgba(style.color)), light(ground(e))].sort((x, y) => y - x);
            return { text: e.textContent.trim().slice(0, 30), ratio: (a + 0.05) / (b + 0.05), least: Number.parseFloat(style.fontSize) >= 24 ? 3 : 4.5 };
          }).filter(x => x.ratio < x.least).map(x => `${x.text}: ${x.ratio.toFixed(2)}`);
        });
        assert.deepEqual([...new Set(faint)], [], `${id} ${scenario}`);
        await page.context().close();
      }
    });
  }

  for (const width of [390, 768, 1440]) {
    await t.test(`every screen is clean at ${width}px`, async () => {
      const cases = [['home', 'open'], ['home', 'locked'], ['home', 'complete'], ['predict', 'open'], ['predict', 'locked'], ['predict', 'complete'], ['picks', 'open'], ['picks', 'locked'], ['live', 'live'], ['live', 'open'], ['standings', 'open'], ['standings/drivers', 'open'], ['standings/constructors', 'open'], ['calendar', 'open'], ['grid', 'open'], ['rules', 'open'], ['history', 'open'], ['more', 'open'], ['profile', 'open'], ['profile/badges', 'open'], ['profile/settings', 'open'], ['profile/5', 'open'], ['admin', 'open']];
      for (const [id, scenario] of cases) {
        const page = await open(`#/${id}`, { scenario, predictions: scenario === 'locked' ? pickAll : null }, { width });
        assert.deepEqual(page.problems, [], `${id} ${scenario}`);
        assert.doesNotMatch(await text(page), /\b(false|undefined|null|NaN)\b/, `${id} ${scenario}`);
        const layout = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth > innerWidth,
          clipped: [...document.querySelectorAll('.topnav a, .tabbar a span, .btn')].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map(e => e.textContent),
          unnamed: [...document.querySelectorAll('button, a, input, select, textarea')].filter(e => e.offsetParent && !e.textContent.trim() && !e.getAttribute('aria-label') && !e.labels?.length).length,
          duplicateIds: [...document.querySelectorAll('[id]')].map(e => e.id).filter((id, i, all) => all.indexOf(id) !== i),
          headings: document.querySelectorAll('main h1').length > 0 || Boolean(document.querySelector('main .state'))
        }));
        assert.deepEqual(layout, { overflow: false, clipped: [], unnamed: 0, duplicateIds: [], headings: true }, `${id} ${scenario}`);
        if (width !== 768) await shot(page, `${id.replace('/', '-')}-${scenario}-${width}`);
        await page.context().close();
      }
    });
  }
});
const pickAll = { p1: 'George Russell', p2: 'Kimi Antonelli', p3: 'Charles Leclerc', p10: 'Pierre Gasly', p11: 'Liam Lawson', p21: 'Fernando Alonso', p22: 'Lance Stroll', c1: 'Mercedes', c2: 'Ferrari', c5: 'Haas', c6: 'Racing Bulls', c11: 'Aston Martin', w_race_loser: 'Lando Norris', w_sprint_gainer: 'Max Verstappen', w_sprint_loser: 'Oscar Piastri' };

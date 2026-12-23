'use strict';
// The same person on a phone and a laptop, in Chrome against the real app.
const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { playSeason } = require('../season/season');
let chromium;
try { ({ chromium } = require('playwright-core')); } catch { /* reported below */ }

test('two devices of one person in Chrome', { skip: !chromium && 'playwright-core is not installed', timeout: 90_000 }, async t => {
  const { app, players, picksFor, calendar } = await playSeason({ rounds: 0, t });
  // Both clocks run, as in life. A choice is compared by its moment.
  let before = Date.now(); const clock = setInterval(() => { const now = Date.now(); app.world.now += now - before; before = now; }, 20); t.after(() => clearInterval(clock));
  const browser = await chromium.launch({ channel: 'chrome' }); t.after(() => browser.close());
  const device = async as => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await context.addCookies([{ name: 'f1_session', value: jwt.sign({ auth_id: as.auth_id }, 'test-secret'), url: app.base }]);
    const page = await context.newPage(); page.setDefaultTimeout(9000); page.problems = [];
    page.on('pageerror', e => page.problems.push(e.message));
    await page.goto(`${app.base}/#/predict`); await page.locator('#pick-p1').waitFor(); await page.waitForTimeout(400);
    return page;
  };
  const choose = async (page, id, name) => { await page.click(`#pick-${id}`); await page.locator('.option', { hasText: name }).click(); };
  const go = async (page, id) => { await page.evaluate(hash => { location.hash = `#/${hash}`; }, id); await page.waitForSelector(`.screen-${id}`); await page.waitForTimeout(400); };
  const stored = async (as, path) => (await app.get(path, { as })).json;
  /** The server gets the request, the device never sees the answer. */
  const loseAnswer = (page, path) => page.route(path, async route => { await route.fetch().catch(() => {}); await route.abort().catch(() => {}); });

  await t.test('an answer got lost: only opening Predict later changes nothing', async () => {
    const [me] = players; const phone = await device(me); const laptop = await device(me);
    await loseAnswer(phone, '**/api/season-picks'); await choose(phone, 'season_driver', 'George Russell'); await choose(phone, 'season_constructor', 'Mercedes');
    await phone.getByText(/^Not saved/).waitFor(); assert.equal((await stored(me, '/api/season-picks')).season_driver, 'George Russell');
    await go(phone, 'rules'); await phone.unrouteAll({ behavior: 'ignoreErrors' });
    await go(laptop, 'home'); await go(laptop, 'predict');
    await choose(laptop, 'season_driver', 'Lando Norris'); await laptop.waitForTimeout(400); await choose(laptop, 'season_constructor', 'McLaren'); await laptop.waitForTimeout(600);
    assert.deepEqual(await stored(me, '/api/season-picks').then(p => [p.season_driver, p.season_constructor]), ['Lando Norris', 'McLaren']);
    await go(phone, 'predict'); await phone.waitForTimeout(1200);
    assert.deepEqual(await stored(me, '/api/season-picks').then(p => [p.season_driver, p.season_constructor]), ['Lando Norris', 'McLaren'], 'nobody tapped anything on the phone');
    assert.match(await phone.innerText('#pick-season_driver'), /Lando Norris/);
    assert.equal(await phone.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('league:unsent')).length), 0);
    assert.deepEqual([...phone.problems, ...laptop.problems], []); await phone.context().close(); await laptop.context().close();
  });

  await t.test('the server cannot say what it has: choices wait, and only they are sent afterwards', async () => {
    const [, me] = players; const old = picksFor(me, calendar[0]); await app.post('/predict', old, { as: me });
    const phone = await device(me); await go(phone, 'home');
    const free = ['George Russell', 'Lando Norris', 'Max Verstappen', 'Charles Leclerc', 'Lewis Hamilton', 'Oscar Piastri', 'Carlos Sainz', 'Pierre Gasly'];
    const newer = { ...old, w_race_loser: free.find(name => name !== old.w_race_loser), p1: old.p2, p2: old.p1 };
    assert.equal((await app.post('/predict', newer, { as: me })).status, 200);
    await phone.route('**/api/my-prediction', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
    await go(phone, 'predict'); await phone.waitForTimeout(500);
    const posts = []; phone.on('request', request => { if (request.method() === 'POST') posts.push(request.postData()); });
    const other = free.find(name => ![old.p10, newer.p10, ...['p1', 'p2', 'p3', 'p11', 'p21', 'p22'].map(id => old[id])].includes(name)) || 'Oliver Bearman';
    await choose(phone, 'p10', other); await phone.waitForTimeout(700);
    assert.deepEqual(posts, [], 'nothing is sent on an old basis'); assert.equal(await phone.locator('.submit-bar button').isDisabled(), true);
    await phone.unrouteAll({ behavior: 'ignoreErrors' });
    await phone.getByText(/Draft saved/).waitFor(); // it asks again by itself
    const draft = await stored(me, '/api/draft-picks');
    assert.deepEqual(['p1', 'p2', 'p10', 'w_race_loser'].map(id => draft[id]), [newer.p1, newer.p2, other, newer.w_race_loser]);
    assert.match(await phone.innerText('#pick-p1'), new RegExp(newer.p1));
    assert.deepEqual(phone.problems, []); await phone.context().close();
  });

  await t.test('a pick changed while the submission is on its way is not lost, whichever arrives first', async () => {
    const [,,, me] = players; const full = picksFor(me, calendar[0]); await app.post('/predict', full, { as: me });
    const phone = await device(me); const used = new Set(['p1', 'p2', 'p3', 'p10', 'p11', 'p21', 'p22'].map(id => full[id]));
    const [first, second] = ['George Russell', 'Lando Norris', 'Max Verstappen', 'Charles Leclerc', 'Lewis Hamilton', 'Oscar Piastri', 'Carlos Sainz', 'Pierre Gasly', 'Esteban Ocon', 'Oliver Bearman', 'Liam Lawson'].filter(name => !used.has(name));
    await phone.route('**/predict', async route => { await new Promise(resolve => setTimeout(resolve, 1500)); await route.continue().catch(() => {}); });
    await choose(phone, 'p1', first); await phone.getByRole('button', { name: 'Submit changes' }).click();
    await phone.waitForTimeout(500); await choose(phone, 'p2', second);
    await phone.getByText(/without the change made after/).waitFor(); await phone.getByText(/Draft saved/).waitFor();
    assert.equal((await stored(me, '/api/my-prediction')).p1, first); assert.equal((await stored(me, '/api/my-prediction')).p2, full.p2);
    const draft = await stored(me, '/api/draft-picks'); assert.deepEqual([draft.p1, draft.p2], [first, second]);
    await go(phone, 'home'); await go(phone, 'predict'); assert.match(await phone.innerText('#pick-p2'), new RegExp(second));
    assert.deepEqual(phone.problems, []); await phone.context().close();
  });

  await t.test('a slow draft never holds a submission, and what was on the screen is submitted', async () => {
    const [,,,, me] = players; const full = picksFor(me, calendar[0]); await app.post('/predict', full, { as: me });
    const phone = await device(me); const used = new Set(['p1', 'p2', 'p3', 'p10', 'p11', 'p21', 'p22'].map(id => full[id]));
    const [first, second] = ['George Russell', 'Lando Norris', 'Max Verstappen', 'Charles Leclerc', 'Lewis Hamilton', 'Oscar Piastri', 'Carlos Sainz', 'Pierre Gasly', 'Esteban Ocon', 'Oliver Bearman', 'Liam Lawson'].filter(name => !used.has(name));
    await phone.route('**/api/draft-picks', async route => { if (route.request().method() !== 'POST') return route.continue(); await new Promise(resolve => setTimeout(resolve, 2500)); return route.continue().catch(() => {}); });
    await app.post('/api/draft-picks', { race_slug: calendar[0].slug, changes: { p2: { value: second, at: app.world.now } } }, { as: me }); // the laptop, unknown to the phone
    await choose(phone, 'p1', first); await phone.waitForTimeout(500);
    let left; phone.on('request', request => { if (request.url().endsWith('/predict')) left = Date.now(); });
    const tapped = Date.now(); await phone.getByRole('button', { name: 'Submit changes' }).click(); await phone.getByText(/^Submitted \d/).waitFor();
    assert.ok(left - tapped < 1000, `left after ${left - tapped} ms`);
    await phone.waitForTimeout(2800); // the slow draft arrives after the submission
    const mine = await stored(me, '/api/my-prediction'); assert.deepEqual([mine.p1, mine.p2], [first, full.p2]);
    assert.match(await phone.innerText('#pick-p2'), new RegExp(full.p2)); assert.equal(await phone.locator('.submit-bar button').innerText(), 'Submitted');
    assert.deepEqual(phone.problems, []); await phone.context().close();
  });

  await t.test('while a submission is on its way the button waits, and a change that was already saved stays on the screen', async () => {
    const [,,,,,, me] = players; const full = picksFor(me, calendar[0]); await app.post('/predict', full, { as: me });
    const phone = await device(me); const used = new Set(['p1', 'p2', 'p3', 'p10', 'p11', 'p21', 'p22'].map(id => full[id]));
    const [first, second] = ['George Russell', 'Lando Norris', 'Max Verstappen', 'Charles Leclerc', 'Lewis Hamilton', 'Oscar Piastri', 'Carlos Sainz', 'Pierre Gasly', 'Esteban Ocon', 'Oliver Bearman', 'Liam Lawson'].filter(name => !used.has(name));
    // The server answers the submission first, but this answer reaches the phone last.
    await phone.route('**/predict', async route => { const response = await route.fetch(); await new Promise(resolve => setTimeout(resolve, 2500)); await route.fulfill({ response }).catch(() => {}); });
    await choose(phone, 'p1', first); await phone.getByRole('button', { name: 'Submit changes' }).click(); await choose(phone, 'p2', second);
    assert.equal(await phone.locator('.submit-bar button').isDisabled(), true); assert.equal(await phone.locator('.submit-bar button').innerText(), 'Submitting');
    await phone.getByText(/without the change made after/).waitFor();
    assert.match(await phone.innerText('#pick-p2'), new RegExp(second)); assert.equal(await phone.locator('.submit-bar button').innerText(), 'Submit changes');
    assert.equal((await stored(me, '/api/draft-picks')).p2, second);
    await phone.unrouteAll({ behavior: 'ignoreErrors' }); await phone.getByRole('button', { name: 'Submit changes' }).click(); await phone.getByText(/^Submitted \d/).waitFor();
    assert.equal((await stored(me, '/api/my-prediction')).p2, second);
    assert.deepEqual(phone.problems, []); await phone.context().close();
  });

  await t.test('the phone clock is set back while the app is open: the new picks are submitted all the same', async () => {
    const [,,,,,, me] = players; const full = picksFor(me, calendar[0]); const used = new Set(['p1', 'p2', 'p3', 'p10', 'p11', 'p21', 'p22'].map(id => full[id]));
    await app.post('/predict', full, { as: me }); const phone = await device(me);
    const [first, second, third] = ['George Russell', 'Lando Norris', 'Max Verstappen', 'Charles Leclerc', 'Lewis Hamilton', 'Oscar Piastri', 'Carlos Sainz', 'Pierre Gasly', 'Esteban Ocon', 'Oliver Bearman', 'Liam Lawson'].filter(name => !used.has(name));
    await choose(phone, 'p1', first); await phone.getByRole('button', { name: 'Submit changes' }).click(); await phone.getByText(/^Submitted \d/).waitFor();
    const [message, bar] = [await phone.locator('.toast').boundingBox(), await phone.locator('.submit-bar').boundingBox()]; assert.ok(message.y + message.height <= bar.y, 'the message does not cover the button');
    await phone.evaluate(() => { const real = Date.now; Date.now = () => real() - 600_000; });
    await choose(phone, 'p2', second); await phone.getByRole('button', { name: 'Submit changes' }).click();
    await phone.waitForFunction(() => document.querySelector('.submit-bar button').textContent === 'Submitted');
    assert.equal((await stored(me, '/api/my-prediction')).p2, second);
    // A hanging request that a newer submission overtook is refused, and the phone says so.
    await phone.route('**/predict', async route => { await new Promise(resolve => setTimeout(resolve, 2000)); await route.continue().catch(() => {}); });
    await choose(phone, 'p2', third); await phone.getByRole('button', { name: 'Submit changes' }).click(); await phone.waitForTimeout(500);
    assert.equal((await app.post('/predict', full, { as: me })).status, 200); // the laptop
    await phone.getByText(/Newer picks were submitted already/).waitFor();
    await phone.waitForFunction(name => document.querySelector('#pick-p2')?.textContent.includes(name), full.p2);
    assert.equal((await stored(me, '/api/my-prediction')).p2, full.p2);
    assert.equal(await phone.locator('.submit-bar button').innerText(), 'Submitted');
    assert.deepEqual(phone.problems, []); await phone.context().close();
  });

  await t.test('leaving and coming back while a submission is on its way keeps the last choice', async () => {
    const [,,,,, me] = players; const full = picksFor(me, calendar[0]); await app.post('/predict', full, { as: me });
    const phone = await device(me); const used = new Set(['p1', 'p2', 'p3', 'p10', 'p11', 'p21', 'p22'].map(id => full[id]));
    const [first, second, third] = ['George Russell', 'Lando Norris', 'Max Verstappen', 'Charles Leclerc', 'Lewis Hamilton', 'Oscar Piastri', 'Carlos Sainz', 'Pierre Gasly', 'Esteban Ocon', 'Oliver Bearman', 'Liam Lawson'].filter(name => !used.has(name));
    await phone.route('**/predict', async route => { await new Promise(resolve => setTimeout(resolve, 4500)); await route.continue().catch(() => {}); });
    await choose(phone, 'p1', first); await phone.getByRole('button', { name: 'Submit changes' }).click(); await choose(phone, 'p2', second);
    await go(phone, 'home'); await go(phone, 'predict'); await choose(phone, 'p2', third);
    await phone.waitForTimeout(5200);
    assert.equal((await stored(me, '/api/my-prediction')).p1, first); assert.equal((await stored(me, '/api/draft-picks')).p2, third);
    await go(phone, 'home'); await go(phone, 'predict'); assert.match(await phone.innerText('#pick-p2'), new RegExp(third));
    assert.deepEqual(phone.problems, []); await phone.context().close();
  });

  await t.test('both forms are open: each change reaches the other device\u2019s set, none replaces it', async () => {
    const [,, me] = players; const phone = await device(me); const laptop = await device(me);
    await choose(phone, 'p1', 'George Russell'); await phone.getByText(/Draft saved/).waitFor();
    await choose(laptop, 'p2', 'Lando Norris'); await laptop.getByText(/Draft saved/).waitFor();
    assert.match(await laptop.innerText('#pick-p1'), /George Russell/, 'the laptop learns what the phone chose');
    await choose(phone, 'p3', 'Max Verstappen'); await phone.waitForFunction(() => /Lando Norris/.test(document.querySelector('#pick-p2').textContent));
    const draft = await stored(me, '/api/draft-picks'); assert.deepEqual([draft.p1, draft.p2, draft.p3], ['George Russell', 'Lando Norris', 'Max Verstappen']);
    assert.deepEqual([...phone.problems, ...laptop.problems], []); await phone.context().close(); await laptop.context().close();
  });
});

'use strict';
// Profiles in Chrome against the real app, filled by fourteen races of the pretend season (test/season/season.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { playSeason } = require('../season/season');
let chromium;
try { ({ chromium } = require('playwright-core')); } catch { /* reported below */ }

test('player profiles in Chrome', { skip: !chromium && 'playwright-core is not installed', timeout: 90_000 }, async t => {
  const { app, players } = await playSeason({ rounds: 14, t });
  const browser = await chromium.launch({ channel: 'chrome' }); t.after(() => browser.close());
  const [meera, harsh, kabir] = players;
  const open = async (hash, as, width = 390) => {
    const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' });
    await context.addCookies([{ name: 'f1_session', value: jwt.sign({ auth_id: as.auth_id }, 'test-secret'), url: app.base }]);
    const page = await context.newPage(); page.setDefaultTimeout(8000); page.problems = [];
    page.on('pageerror', e => page.problems.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/status of (404|409|50\d)|ERR_/.test(m.text())) page.problems.push(m.text()); });
    await page.goto(`${app.base}/#/${hash}`); await page.waitForFunction(() => !document.querySelector('.boot, main .skeleton'));
    return page;
  };
  const shown = page => page.locator('main').innerText();
  const facts = async player => (await app.get(`/api/players/${player.id}/profile`, { as: player })).json;
  const minus = value => String(value).replace('-', '\u2212');

  await t.test('from the table to a friend, compared race by race', async () => {
    const page = await open('standings', harsh);
    await page.locator('.table-league').getByRole('link', { name: 'Kabir' }).click();
    await page.locator('.duel').waitFor();
    const [me, them] = [await facts(harsh), await facts(kabir)];
    const won = me.rounds.filter(r => r.score > them.rounds.find(o => o.slug === r.slug).score).length;
    const lost = me.rounds.filter(r => r.score < them.rounds.find(o => o.slug === r.slug).score).length;
    assert.match(await page.locator('.duel .card-title').innerText(), new RegExp(`${Math.max(won, lost)} of 14 races`));
    assert.match(await page.locator('.duel-bar').getAttribute('aria-label'), new RegExp(`You ${won}, Kabir ${lost}`));
    const points = await page.locator('.table-duel tbody tr').first().innerText();
    assert.match(points, new RegExp(`${minus(me.total)}\\s+${minus(them.total)}`));
    assert.equal(await page.getByRole('button', { name: 'Edit' }).count(), 0, 'only one\u2019s own profile can be changed');
    assert.doesNotMatch(await shown(page), /undefined|null|NaN|false|@/);
    // A score explains itself here too.
    await page.getByRole('button', { name: /in round 11$/ }).click();
    await page.locator('dialog').getByText(/exact calls? out of/).waitFor();
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('my profile: numbers, badges and the way to everybody else', async () => {
    const page = await open('home', harsh);
    await page.locator('#account').click();
    await page.getByText('Race by race').waitFor();
    const me = await facts(harsh); const text = await shown(page);
    assert.match(text, new RegExp(`of 8 with ${minus(me.total)} points`)); assert.ok(text.includes(minus(me.average)));
    assert.equal(await page.locator('.rivals a').count(), 7);
    await page.getByRole('link', { name: 'Badges' }).click();
    const earned = me.badges.filter(badge => badge.count).length;
    await page.getByText(`${earned} of 12 badges`).waitFor();
    assert.equal(await page.locator('.badges .is-earned').count(), earned); assert.equal(await page.locator('.badges li').count(), 12);
    assert.deepEqual(page.problems, []);
    await page.context().close();
  });

  await t.test('name, colour and number are chosen once and seen everywhere', async () => {
    const page = await open('profile', harsh);
    await page.getByRole('button', { name: 'Edit' }).click();
    const dialog = page.locator('dialog');
    await dialog.getByLabel('Number, 1 to 99').fill('44'); await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.getByText('Number 44 belongs to Kabir.').waitFor();
    await dialog.getByLabel('Name').fill('Harsh <b>KB</b>'); await dialog.getByLabel('Number, 1 to 99').fill('72');
    await dialog.getByRole('radio', { name: 'Colour 6' }).check({ force: true });
    assert.equal(await dialog.locator('.player-badge').innerText(), '72');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('heading', { level: 1, name: 'Harsh <b>KB</b>' }).waitFor();
    assert.match(await page.locator('#account').innerText(), /72\s*Harsh <b>KB<\/b>/);
    const other = await open('standings', meera);
    assert.match(await other.locator('.table-league').innerText(), /72\s*Harsh <b>KB<\/b>/, 'capitals stay as they were typed');
    assert.deepEqual([...page.problems, ...other.problems], []);
    await other.context().close(); await page.context().close();
  });

  await t.test('nothing sticks out, on a phone and on a laptop', async () => {
    for (const width of [360, 1280]) for (const hash of ['profile', 'profile/badges', 'profile/settings', `profile/${kabir.id}`]) {
      const page = await open(hash, meera, width);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${hash} ${width}`);
      assert.deepEqual(page.problems, []);
      await page.context().close();
    }
  });

  await t.test('somebody who only watches sees settings and no profiles', async () => {
    const watcher = await app.addPlayer('Watcher', { member: false });
    const page = await open('profile', watcher);
    await page.getByText('Appearance').waitFor();
    assert.equal(await page.locator('.segments').count(), 0);
    await page.goto(`${app.base}/#/profile/${kabir.id}`);
    await page.getByText('Profiles are for the league').waitFor();
    assert.doesNotMatch(await shown(page), /Kabir/);
    await page.context().close();
  });
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const load = name => import(pathToFileURL(path.join(__dirname, '../../public/js', name)).href);

test('text is readable in the colours of every country, in light and dark', async () => {
  const { COUNTRIES, palette, contrast } = await load('theme.js');
  for (const code of [...COUNTRIES, 'xx', null]) for (const dark of [false, true]) {
    const p = palette(code, dark);
    const least = (text, ground, ratio) => assert.ok(contrast(p[text], p[ground]) >= ratio, `${code} ${dark ? 'dark' : 'light'}: ${text} on ${ground} is ${contrast(p[text], p[ground]).toFixed(2)}`);
    least('--race-ink', '--race', 4.5); least('--btn-ink', '--btn', 4.5);
    for (const ground of ['--bg', '--surface', '--surface-2']) { least('--text', ground, 7); least('--muted', ground, 4.5); least('--accent', ground, 4.5); least('--line-strong', ground, 3); }
  }
});

test('every circuit the data service knows has its colours', async () => {
  const { COUNTRIES } = await load('theme.js');
  const tracks = fs.readFileSync(require.resolve('f1-live-api/src/data/tracks.js'), 'utf8');
  const codes = [...new Set([...tracks.matchAll(/country_code: '([a-z]{2})'/g)].map(m => m[1]))];
  assert.ok(codes.length > 15);
  assert.deepEqual(codes.filter(code => !COUNTRIES.includes(code)), []);
});

test('the season story follows the table: points, then exact calls, and new players start when they join', async () => {
  const { seasonStory, latestRound } = await load('progress.js');
  const players = [{ player_id: 1, name: 'Ann' }, { player_id: 2, name: 'Bob' }, { player_id: 3, name: 'Cid' }, { player_id: 4, name: 'Dee' }];
  const progress = { rounds: [{ round: 1, slug: 'a' }, { round: 2, slug: 'b' }], players: {
    1: { scores: [-10, -2], exact: [1, 1], extra: 0 }, 2: { scores: [-4, -8], exact: [0, 1], extra: 0 }, 3: { scores: [null, -20], exact: [0, 0], extra: 30 } } };
  const story = seasonStory(progress, players);
  assert.deepEqual(story.lines.map(l => [l.name, l.place, l.orders]), [['Ann', 2, [2, 2]], ['Bob', 3, [1, 3]], ['Cid', 1, [null, 1]]], 'champion points count at the end');
  assert.deepEqual([1, 2, 3, 4].map(story.moved), [0, -2, 0, 0]);
  assert.equal(latestRound(progress, 3).score, -20);
  assert.equal(latestRound(progress, 4), null);
  assert.deepEqual(seasonStory(null, players).lines, []);
  assert.equal(seasonStory(null, players).moved(1), 0);
});

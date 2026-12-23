'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, PICKS } = require('./helpers');
const { applyChanges } = require('../../src/changes');

test('the choice made last counts, field by field', () => {
    const base = { values: { a: 'old', b: 'old' }, floor: 100, now: 1000 };
    const one = applyChanges({ ...base, changes: { a: { value: 'new', at: 500 } } });
    assert.deepEqual(one, { values: { a: 'new', b: 'old' }, times: { a: 500, b: 100 }, applied: true });
    assert.equal(applyChanges({ ...base, changes: { a: { value: 'late', at: 99 } } }).applied, false);
    assert.equal(applyChanges({ values: one.values, times: one.times, now: 2000, changes: { b: { value: 'late', at: 50 } } }).values.b, 'old', 'the other field keeps its moment');
    assert.equal(applyChanges({ ...base, changes: { a: { value: 'x', at: 99_999 } } }).times.a, 1000, 'a clock that runs ahead does not win over the present');
    assert.deepEqual(applyChanges({ ...base, changes: { a: { value: null }, b: null } }).values, { a: null, b: undefined });
});

test('single changes go over the newest picks, also when an administrator imported them after a draft', async t => {
    const app = await startApp(); t.after(app.stop);
    const admin = await app.addPlayer('Admin', { admin: true }); const ann = await app.addPlayer('Ann');
    await app.post('/api/play', {}, { as: ann });
    const change = (changes, as = ann) => app.post('/api/draft-picks', { race_slug: 'race-1', changes }, { as });
    await change({ p1: { value: 'Lance Stroll', at: app.world.now }, p2: { value: 'Pierre Gasly', at: app.world.now } });
    app.world.now += 60_000;
    assert.equal((await app.post('/api/admin/import-predictions', { submissions: [{ ...PICKS, player_id: ann.id }] }, { as: admin })).status, 200);
    app.world.now += 60_000;
    const { json } = await change({ p22: { value: 'Lando Norris', at: app.world.now } });
    assert.deepEqual([json.picks.p1, json.picks.p2, json.picks.p22], [PICKS.p1, PICKS.p2, 'Lando Norris']);
    // Older than the import: refused, and nothing is stored.
    const before = (await app.get('/api/draft-picks', { as: ann })).text; app.world.now += 5000;
    assert.equal((await change({ p1: { value: 'Lance Stroll', at: app.world.now - 125_000 } })).json.picks.p1, PICKS.p1);
    assert.equal((await app.get('/api/draft-picks', { as: ann })).text, before);
    // Two requests at the same moment both count.
    await Promise.all([change({ p1: { value: 'Lewis Hamilton', at: app.world.now } }), change({ p2: { value: 'Carlos Sainz', at: app.world.now } })]);
    const draft = (await app.get('/api/draft-picks', { as: ann })).json; assert.deepEqual([draft.p1, draft.p2], ['Lewis Hamilton', 'Carlos Sainz']);
    for (const changes of [[], 'x', { p1: 5 }, { p1: { value: {} } }, { nonsense: { value: 'x' } }, { __proto__: { value: 'x' } }]) assert.ok((await change(changes)).status < 500);
});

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

test('merging two late joiners who both missed a race keeps one penalty of each kind', async t => {
    const app = await startApp(); t.after(app.stop);
    const admin = await app.addPlayer('Admin', { admin: true }); const one = await app.addPlayer('One'); const two = await app.addPlayer('Two');
    for (const { id } of [one, two]) for (const [kind, score] of [['no_submission', -55], ['new_joiner', -102]]) {
        await app.db.run("INSERT INTO score_entries (season, player_id, kind, round, race_slug, race_name, score, exact, created_at) VALUES ((SELECT MAX(season) FROM seasons), ?, ?, 4, 'race-4', 'Race 4', ?, 0, '2027-01-01')", [id, kind, score]);
    }
    const { status, text } = await app.post('/api/admin/merge-driver', { sourceId: one.id, targetId: two.id }, { as: admin }); assert.equal(status, 200, text);
    assert.deepEqual((await app.db.all('SELECT player_id, kind, score FROM score_entries ORDER BY score')).map(row => ({ ...row })), [{ player_id: two.id, kind: 'new_joiner', score: -102 }, { player_id: two.id, kind: 'no_submission', score: -55 }]);
});

test('a submission counts from the moment it was pressed, whichever request arrives first', async t => {
    const app = await startApp(); t.after(app.stop);
    const ann = await app.addPlayer('Ann'); await app.post('/api/play', {}, { as: ann });
    const change = changes => app.post('/api/draft-picks', { race_slug: 'race-1', changes }, { as: ann });
    const submit = chosen => app.post('/predict', { ...PICKS, race_slug: 'race-1', chosen_at: chosen }, { as: ann });
    const draft = async () => (await app.get('/api/draft-picks', { as: ann })).json;
    const pressed = app.world.now; app.world.now += 5000;
    await change({ p1: { value: 'Lance Stroll', at: pressed + 1000 }, p2: { value: 'Pierre Gasly', at: pressed - 1000 } });
    const { json } = await submit(pressed);
    assert.deepEqual([json.picks.p1, json.picks.p2], ['Lance Stroll', PICKS.p2]);
    assert.equal((await app.get('/api/my-prediction', { as: ann })).json.p1, PICKS.p1);
    assert.deepEqual([(await draft()).p1, (await draft()).p2], ['Lance Stroll', PICKS.p2]);
    assert.ok((await draft()).saved_at >= json.submitted_at);
    // The other order: the submission is there, then an older and a newer change arrive.
    await submit(pressed + 2000); assert.ok(!(await draft())?.p1, 'nothing newer is left');
    await change({ p1: { value: 'Lance Stroll', at: pressed + 1500 } }); assert.ok(!(await draft())?.p1);
    await change({ p1: { value: 'Lance Stroll', at: pressed + 2500 } }); assert.equal((await draft()).p1, 'Lance Stroll');
    // Pressed earlier, arrived later: nothing changes, not even the log that picks are restored from.
    const [before, log] = [await draft(), await app.db.all('SELECT id FROM prediction_log')];
    const late = await app.post('/predict', { ...PICKS, p1: PICKS.p2, p2: PICKS.p1, race_slug: 'race-1', chosen_at: pressed + 100 }, { as: ann });
    assert.deepEqual([late.status, late.json.submitted.p1, late.json.picks.p1], [200, PICKS.p1, 'Lance Stroll']);
    assert.equal((await app.get('/api/my-prediction', { as: ann })).json.p1, PICKS.p1);
    assert.deepEqual([await draft(), await app.db.all('SELECT id FROM prediction_log')], [before, log]);
    // A cleared pick is a choice as well, and nonsense counts as now.
    await change({ p1: { value: null, at: pressed + 3000 } }); assert.ok(!(await submit(pressed + 2600)).json.picks.p1);
    for (const chosen of ['x', null, {}, -1e300, 1e300]) assert.ok((await submit(chosen)).status < 500, String(chosen));
    await submit(undefined); assert.ok(!(await draft())?.p1);
});

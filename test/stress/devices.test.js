'use strict';

/**
 * One person, two devices, a bad line. Requests get lost on the way there, answers on the way back, apps are closed at any
 * moment. Whatever happens: once both devices had a good connection again, the last choice of every pick counts.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const { startApp, GRID, PICKS, HOUR } = require('../server/helpers');
const load = name => import(pathToFileURL(path.join(__dirname, '../../public/js', name)).href);
const dice = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const storage = () => { const kept = new Map(); return { getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, String(value)); }, removeItem: key => { kept.delete(key); } }; };

test('two devices and a bad line: the last choice counts', { timeout: 60_000 }, async t => {
    const { unsentChanges } = await load('unsent.js'); const { setServerTime } = await load('format.js');
    const real = Date.now; t.after(() => { Date.now = real; delete globalThis.localStorage; });
    let conflicts = 0; let lost = 0; let submits = 0; let late = 0; let overtaken = 0;
    for (let seed = 1; seed <= Number(process.env.STORIES || 80); seed += 1) {
        const roll = dice(seed); const any = list => list[Math.floor(roll() * list.length)];
        const app = await startApp(); let open_ = true; const stop = async () => { if (open_) { open_ = false; await app.stop(); } }; t.after(stop); app.world.now -= 3 * 24 * HOUR;
        Date.now = () => app.world.now; setServerTime(new Date(app.world.now));
        const ann = await app.addPlayer('Ann'); await app.call('POST', '/api/play', { as: ann, body: {} });
        if (roll() < 0.5) await app.post('/predict', PICKS, { as: ann });
        const fields = ['p1', 'p2', 'p3', 'w_race_loser']; const truth = {}; const story = [];
        const start = (await app.get('/api/my-prediction', { as: ann })).json || {};
        for (const field of fields) truth[field] = start[field] || '';
        const devices = ['phone', 'laptop'].map(name => ({ name, storage: storage(), view: null, copy: {} }));
        const at = device => { globalThis.localStorage = device.storage; return unsentChanges('league:unsent:test'); };
        const tick = () => { app.world.now += 1500 + Math.floor(roll() * 4000); };
        const server = async () => { const [mine, draft] = [(await app.get('/api/my-prediction', { as: ann })).json, (await app.get('/api/draft-picks', { as: ann })).json]; const base = draft && (!mine || draft.saved_at >= mine.submitted_at) ? draft : mine || draft || {}; return { values: Object.fromEntries(fields.map(field => [field, base[field] || ''])), at: base.saved_at || base.submitted_at }; };
        const post = async (device, values, fate) => {
            story.push(`${device.name} sends ${JSON.stringify(values)} ${fate}`);
            if (fate === 'lost') { lost += 1; return null; }
            const answer = await app.call('POST', '/api/draft-picks', { as: ann, body: { changes: values, race_slug: 'race-1' } }); assert.equal(answer.status, 200, answer.text);
            if (fate === 'no answer') { lost += 1; return null; }
            return answer.json;
        };
        const flush = async (device, fate) => { const values = at(device).toSend(); if (!Object.keys(values).length) return; const answer = await post(device, values, fate); if (answer) { at(device).arrived(values); device.copy = Object.fromEntries(fields.map(field => [field, answer.picks[field] || ''])); if (device.view) device.view = at(device).over(device.copy); } };
        /** Opens Predict: first the device's own copy, then the server's answer when there is one. */
        const open = async (device, online) => {
            device.view = at(device).over(device.copy); story.push(`${device.name} opens ${online ? '' : 'offline'}`);
            if (!online) return;
            const { values } = await server(); device.copy = values; device.view = at(device).over(values); device.online = true;
            if (at(device).any()) await flush(device, 'fine');
        };
        // A submission can travel for a long time. It counts from the moment it was pressed.
        let travelling = null; const stuck = [];
        const deliver = async () => { if (!travelling) return; const { device, body, sent } = travelling; travelling = null; const { status, text } = await app.call('POST', '/predict', { as: ann, body }); assert.equal(status, 200, text); at(device).arrived(sent); story.push(`${device.name}'s submission arrives`); };
        for (let step = 0; step < 30; step += 1) {
            tick(); if (roll() < 0.12) await deliver(); const device = any(devices); const kind = roll();
            if (!device.view || kind < 0.2) { device.online = false; await open(device, roll() < 0.7); continue; }
            if (kind < 0.3) { device.view = null; story.push(`${device.name} closes`); continue; }
            if (kind < 0.5 && device.online) { // sends everything it shows
                const sent = at(device).toSend(); const shown = { ...device.view }; const drivers = ['p1', 'p2', 'p3', 'p10', 'p11', 'p21', 'p22'].map(name => ({ ...PICKS, ...shown })[name]);
                if (fields.some(name => !shown[name]) || new Set(drivers).size < drivers.length) continue; // the form or the server would refuse
                if (travelling) stuck.push(travelling); // arrives after the newer one
                travelling = { device, sent, body: { ...PICKS, ...shown, race_slug: 'race-1', chosen_at: app.world.now } };
                submits += 1; Object.assign(truth, shown); story.push(`${device.name} submits ${JSON.stringify(shown)}`);
                if (roll() < 0.5) { await deliver(); device.copy = shown; } else late += 1;
                continue;
            }
            const field = any(fields); const value = roll() < 0.1 ? '' : any(GRID).name;
            if ((device.view[field] || '') !== truth[field]) conflicts += 1;
            at(device).set(field, value); device.view[field] = value; truth[field] = value; story.push(`${device.name} chooses ${field}=${value}`);
            tick(); if (device.online) await flush(device, any(['fine', 'fine', 'fine', 'lost', 'no answer']));
            if (roll() < 0.1 && device.online) { story.push(`${device.name} chooses again before the first answer`); const next = any(GRID).name; at(device).set(field, next); device.view[field] = next; truth[field] = next; tick(); await flush(device, any(['fine', 'lost'])); }
        }
        await deliver();
        for (const { body } of stuck) { overtaken += 1; tick(); assert.equal((await app.call('POST', '/predict', { as: ann, body })).status, 409); }
        for (const device of [...devices, ...devices]) { tick(); await open(device, true); }
        const { values } = await server();
        assert.deepEqual(values, truth, `seed ${seed}\n${story.join('\n')}`);
        for (const device of devices) { assert.deepEqual(Object.fromEntries(fields.map(field => [field, device.view[field] || ''])), truth, `${device.name}, seed ${seed}`); assert.equal(at(device).any(), false); }
        await stop();
    }
    assert.ok(conflicts > 50 && lost > 100 && submits > 10 && late > 5 && overtaken > 3, `overtaken ${overtaken}, ${conflicts} ${lost} ${submits} ${late}`);
});

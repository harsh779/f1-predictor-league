'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, PICKS } = require('./helpers');

async function signIn(app, user, { tamper, invite } = {}) {
    app.world.google = user;
    const code = invite ?? (await app.services.invites.create(1)).code;
    const start = await app.get(`/auth/google${code ? `?invite=${code}` : ''}`);
    const cookie = start.headers.getSetCookie().map(value => value.split(';')[0]).filter(value => !value.endsWith('=')).join('; ');
    const state = tamper || new URL(start.headers.get('location')).searchParams.get('state');
    const back = await app.get(`/auth/google/callback?code=abc&state=${state}`, { cookie });
    const session = back.headers.getSetCookie().find(value => value.startsWith('f1_session=ey'))?.split(';')[0];
    return { location: back.headers.get('location'), session };
}

test('issue 12: a renamed Google account keeps its picks', async t => {
    const app = await startApp();
    t.after(app.stop);
    app.beforeLock(1);
    const first = await signIn(app, { id: '1', name: 'Bob Old', email: 'b@example.test' });
    assert.equal(first.location, '/');
    await app.post('/predict', PICKS, { cookie: first.session });
    const second = await signIn(app, { id: '1', name: "Bob O'New", email: 'b@example.test' });
    assert.equal((await app.get('/api/me', { cookie: second.session })).json.name, "Bob O'New");
    assert.equal((await app.get('/api/my-prediction', { cookie: second.session })).json.p1, PICKS.p1);
});

test('issue 13: a matching name needs approval before it gets a record', async t => {
    const app = await startApp();
    t.after(app.stop);
    const admin = await app.addPlayer('Admin', { admin: true });
    const imported = await app.addPlayer('Imported Player', { linked: false });
    const attempt = () => signIn(app, { id: '999', name: 'imported  PLAYER', email: 'stranger@example.test' });
    const first = await attempt();
    assert.deepEqual([first.location, first.session], ['/?error=name_pending', undefined]);
    assert.equal((await app.db.get('SELECT auth_id FROM players WHERE id = ?', [imported.id])).auth_id, null);
    assert.equal((await attempt()).location, '/?error=name_pending');
    const [request] = (await app.get('/api/admin/link-requests', { as: admin })).json;
    assert.deepEqual([request.google_email, request.player_id], ['stranger@example.test', imported.id]);

    await app.post(`/api/admin/link-requests/${request.id}`, { approve: false }, { as: admin });
    const own = await attempt();
    assert.notEqual((await app.get('/api/me', { cookie: own.session })).json.id, imported.id, 'a rejected request gets a new player');
});

test('an approved link signs the person in to their record', async t => {
    const app = await startApp();
    t.after(app.stop);
    const admin = await app.addPlayer('Admin', { admin: true });
    const imported = await app.addPlayer('Cara', { linked: false });
    await signIn(app, { id: '5', name: 'Cara' });
    const [request] = (await app.get('/api/admin/link-requests', { as: admin })).json;
    await app.post(`/api/admin/link-requests/${request.id}`, { approve: true }, { as: admin });
    assert.equal((await app.get('/api/me', { cookie: (await signIn(app, { id: '5', name: 'Cara' })).session })).json.id, imported.id);
});

test('two different people may share a name', async t => {
    const app = await startApp();
    t.after(app.stop);
    const ids = [];
    for (const id of ['1', '2']) ids.push((await app.get('/api/me', { cookie: (await signIn(app, { id, name: 'Sam' })).session })).json.id);
    assert.notEqual(ids[0], ids[1]);
});

test('issue 24: a failed or forged sign-in is reported', async t => {
    const app = await startApp();
    t.after(app.stop);
    assert.equal((await signIn(app, { id: '1', name: 'A' }, { tamper: 'other' })).location, '/?error=oauth_failed');
    assert.equal((await app.get('/api/me', { cookie: 'f1_session=%E0%A4%A; x' })).status, 401);
});

test('the development login does not exist unless it is enabled', async t => {
    const app = await startApp();
    t.after(app.stop);
    assert.equal((await app.get('/auth/local-dev')).status !== 302, true);
    const { loadConfig } = require('../../src/config');
    const production = { APP_URL: 'https://league.example', F1_TIMING_API: 'https://api.example', JWT_SECRET: 'x', TURSO_DATABASE_URL: 'libsql://db.example', ENABLE_LOCAL_AUTH: '1' };
    for (const name of ['JWT_SECRET', 'F1_TIMING_API', 'TURSO_DATABASE_URL']) {
        assert.throws(() => loadConfig({ ...production, [name]: '' }), new RegExp(name));
    }
    const config = loadConfig(production);
    assert.equal(config.devLogin, false);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classify, look, verdict } = require('../../scripts/monitor');

const answer = (status, body, headers = {}) => async () => new Response(body, { status, headers });
const healthy = answer(200, '{"ok":true,"problems":[]}');
const refused = answer(429, 'Too Many Requests', { server: 'cloudflare', 'cf-ray': 'abc-IAD' });
const broken = answer(503, '{"ok":false,"problems":["live-data","checks-stopped"]}');
const down = async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); };
const inTurn = (...answers) => { let call = 0; return (...args) => answers[Math.min(call++, answers.length - 1)](...args); };
const quickly = fetch => look('https://app.test', { fetch, wait: async () => {} });

test('a healthy app is fine at the first look', async () => {
    assert.equal((await quickly(healthy)).state, 'ok');
});

test('what the app reports about itself counts at once', async () => {
    let calls = 0;
    const seen = await quickly((...args) => { calls += 1; return broken(...args); });
    assert.deepEqual([seen.state, seen.problem, calls], ['problem', 'live-data, checks-stopped', 1]);
});

test('one good answer among failures means the app is up', async () => {
    assert.equal((await quickly(inTurn(refused, down, refused, healthy))).state, 'ok');
});

test('no good answer is unreachable, with who answered kept as evidence', async () => {
    const seen = await quickly(refused);
    assert.equal(seen.state, 'unreachable');
    assert.equal(seen.problem, 'no answer (HTTP 429)');
    assert.match(seen.evidence, /server: cloudflare/);
    assert.match(seen.evidence, /cf-ray: abc-IAD/);
    assert.match(seen.evidence, /Too Many Requests/);
    assert.equal(seen.attempts, 4);
});

test('a dead connection names its error', async () => {
    assert.match((await quickly(down)).problem, /ECONNRESET/);
});

test('a page that says 200 without the health answer is not healthy', () => {
    assert.equal(classify({ status: 200, body: '<html>Service suspended</html>' }), 'unreachable');
});

test('only a second machine can confirm that the app is unreachable', () => {
    const lost = { state: 'unreachable', problem: 'no answer (HTTP 429)', evidence: 'e' };
    assert.equal(verdict(lost, { state: 'ok' }).problem, '');
    assert.equal(verdict(lost, lost).problem, 'no answer (HTTP 429)');
    assert.equal(verdict(lost, { state: 'problem', problem: 'live-data' }).problem, 'live-data');
    assert.equal(verdict({ state: 'ok' }).problem, '');
    assert.equal(verdict({ state: 'problem', problem: 'data-service' }).problem, 'data-service');
    assert.throws(() => verdict(lost), /second look/);
});

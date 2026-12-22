'use strict';

/**
 * People watching the race. Each one behaves like the Live screen: the board every five
 * seconds, half of them also with one driver's telemetry open, and a look at another screen now and then.
 *
 *   node test/load/viewers.js http://localhost:3000 30 60     (address, viewers, seconds after everyone is in)
 * More than 30 viewers share the 30 accounts that race-host.js makes.
 */
const [base = 'http://localhost:3000', count = '30', seconds = '60'] = process.argv.slice(2);
const jwt = require('jsonwebtoken');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const samples = {}; const failures = {}; const ages = []; const gaps = [];
let events = 0; let measuring = false; let stopped = false; let streamsCut = 0;
const at = (list, share) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))];

async function get(name, path, cookie) {
    const start = Date.now();
    try {
        const response = await fetch(base + path, { headers: { cookie }, signal: AbortSignal.timeout(20_000) });
        const body = await response.json();
        if (response.status !== 200) throw new Error(String(response.status));
        if (measuring) (samples[name] ??= []).push(Date.now() - start);
        return body;
    } catch (error) {
        if (measuring) { const key = `${name}: ${error.name === 'TimeoutError' ? 'no answer in 20 s' : error.message}`; failures[key] = (failures[key] || 0) + 1; }
        return null;
    }
}

async function stream(number, cookie) {
    while (!stopped) {
        try {
            const response = await fetch(`${base}/api/live/telemetry/stream/${number}`, { headers: { cookie } });
            if (response.status !== 200) throw new Error(String(response.status));
            let last = Date.now();
            for await (const chunk of response.body) {
                if (stopped) return;
                const found = Buffer.from(chunk).toString().split('data:').length - 1;
                if (measuring && found) { events += found; gaps.push(Date.now() - last); }
                if (found) last = Date.now();
            }
        } catch { /* counted below */ }
        if (measuring && !stopped) streamsCut += 1;
        await sleep(3000);
    }
}

async function viewer(index, cookie) {
    let numbers = null;
    for (let turn = 0; !stopped; turn += 1) {
        const board = await get('live board', '/api/live/board', cookie);
        const rows = board?.timing?.drivers || [];
        if (measuring && board) {
            const newest = Math.max(...rows.map(row => Number(String(row.last_lap_time).slice(1)) || 0));
            if (board.live && newest) ages.push(Date.now() - newest); else failures['board without live timing'] = (failures['board without live timing'] || 0) + 1;
        }
        if (!numbers && rows.length && index % 2 === 0) { numbers = rows.map(row => row.driver_number); stream(numbers[index % numbers.length], cookie); }
        if (turn % 12 === 6) { await get('standings', '/api/season-leaderboard', cookie); await get('next race', '/api/next-race', cookie); }
        await sleep(5000);
    }
}

(async () => {
    for (let i = 0; i < Number(count); i += 1) {
        // No expiry: the clock of the app is months ahead.
        const cookie = `f1_session=${jwt.sign({ auth_id: `dev_viewer${i % 30}` }, 'local-development-only')}`;
        const response = await fetch(`${base}/api/me`, { headers: { cookie } });
        if (response.status !== 200) { console.log(`viewer ${i} has no account yet (${response.status}), waiting`); i -= 1; await sleep(5000); continue; }
        viewer(i, cookie);
        await sleep(300);
    }
    console.log(`${count} viewers in`);
    await sleep(10_000);
    measuring = true;
    for (let left = Number(seconds); left > 0; left -= 60) {
        await sleep(Math.min(left, 60) * 1000);
        console.log(`board answers ${samples['live board']?.length || 0}, median ${at(samples['live board'] || [0], 0.5)} ms, failures ${JSON.stringify(failures)}`);
    }
    measuring = false; stopped = true;
    for (const [name, list] of Object.entries(samples)) console.log(`${name}: ${list.length} answers, median ${at(list, 0.5)} ms, 95% within ${at(list, 0.95)} ms, slowest ${Math.max(...list)} ms`);
    if (ages.length) console.log(`age of the live board: median ${(at(ages, 0.5) / 1000).toFixed(1)} s, 95% within ${(at(ages, 0.95) / 1000).toFixed(1)} s, worst ${(Math.max(...ages) / 1000).toFixed(1)} s`);
    if (gaps.length) console.log(`telemetry: ${events} updates, 95% within ${at(gaps, 0.95)} ms of the one before, longest pause ${Math.max(...gaps)} ms, streams cut ${streamsCut}`);
    console.log(`failures: ${JSON.stringify(failures)}`);
    process.exit(0);
})();

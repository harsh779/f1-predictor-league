'use strict';

/** 300 players against a real libSQL server with network delay: node test/weekend/remote-load.js [backup.json] */
const fs = require('fs');
const { start } = require('./remote-database');
const { openDatabase } = require('../../src/db');
const { restoreBackup } = require('../../scripts/restore-backup');
const { startApp, PICKS } = require('../server/helpers');

const timed = async (label, work) => { const from = Date.now(); const result = await work(); console.log(`${label}: ${Date.now() - from} ms`); return result; };

async function main() {
    if (process.argv[2]) {
        const db = openDatabase({ url: await start() });
        await timed('restore and convert a real backup', () => restoreBackup(db, JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))));
        const totals = await db.all('SELECT SUM(score) AS total FROM score_entries GROUP BY player_id ORDER BY total DESC');
        console.log('totals', totals.map(row => row.total).join(' '));
        db.close();
    }
    const app = await startApp({ databaseUrl: await start() });
    const admin = await app.addPlayer('Admin', { admin: true });
    app.beforeLock(1);
    const submissions = Array.from({ length: 300 }, (_, i) => ({ user_name: `Player ${i}`, ...PICKS }));
    const imported = await timed('import 300 new players', () => app.post('/api/admin/import-predictions', { submissions }, { as: admin }));
    await app.db.run("UPDATE players SET auth_id = 'load_' || id WHERE auth_id IS NULL");
    const players = await app.db.all("SELECT id, auth_id FROM players WHERE auth_id LIKE 'load_%'");
    const answers = await timed('300 submissions, 50 at a time', async () => {
        const all = [];
        for (let i = 0; i < players.length; i += 50) all.push(...await Promise.all(players.slice(i, i + 50).map(player => app.post('/predict', { ...PICKS, w_race_loser: 'Max Verstappen' }, { as: player }))));
        return all;
    });
    app.finish(1);
    const scored = await timed('score the race', () => app.post('/api/finalize', { round: 1 }, { as: admin }));
    const table = await timed('standings', () => app.get('/api/season-leaderboard'));
    const saved = await app.db.get("SELECT COUNT(*) AS n FROM predictions WHERE picks LIKE '%\"w_race_loser\":\"Max Verstappen\"%'");
    const ok = imported.json.imported === 300 && answers.every(answer => answer.status === 200) && saved.n === 300 && scored.json.success && table.json.length === 300;
    console.log(ok ? 'PASS' : 'FAIL', { imported: imported.json, refused: answers.filter(answer => answer.status !== 200).length, saved: saved.n, scored: scored.json.message, rows: table.json.length });
    await app.stop();
    process.exit(ok ? 0 : 1);
}

main().catch(error => { console.error(error); process.exit(1); });

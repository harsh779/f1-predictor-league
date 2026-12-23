'use strict';

const { loadConfig } = require('./src/config');
const { openDatabase } = require('./src/db');
const { migrate } = require('./src/migrations');
const { createServices, createApp } = require('./src/app');
const { repeat, createReminders, createPhoneReminders } = require('./src/jobs');
const { startDataService } = require('./src/data-service');

const MINUTE = 60_000;

async function main() {
    const config = loadConfig();
    const db = openDatabase(config.database);
    const backupDb = config.backup ? openDatabase(config.backup) : null;
    await migrate(db);
    await db.run("INSERT INTO seasons (season, status) VALUES (?, 'open') ON CONFLICT(season) DO NOTHING", [config.season]);

    const dataService = config.timingApi.embedded ? startDataService(config) : null;
    const services = createServices({ config, db, backupDb });
    await services.backup.setup();

    const { health } = services;
    const job = (name, task, options) => repeat(name, task, { ...options, report: health.report });
    const stops = [
        job('score finished races', async () => {
            const outcomes = await services.scoring.settle(await services.scoring.pendingRaces(), { automatic: true });
            await health.reportScoring(outcomes);
            const failed = outcomes.filter(outcome => outcome.status === 'failed' && !outcome.waiting);
            outcomes.filter(outcome => !outcome.waiting).forEach(outcome => console.log(`[SCORING] Round ${outcome.round}: ${outcome.message}`));
            if (failed.length) throw new Error(`${failed.length} race(s) not scored`);
        }, { everyMs: 6 * MINUTE, retryMs: 2 * MINUTE, maxRetryMs: 30 * MINUTE, firstMs: 10_000 }),
        // Reading the calendar records every lock at the moment it is reached.
        job('record locks', () => services.calendar.load(), { everyMs: MINUTE, firstMs: 5000 }),
        job('pick reminders', createReminders(services), { everyMs: MINUTE, firstMs: 15_000 }),
        job('phone reminders', createPhoneReminders(services), { everyMs: MINUTE, firstMs: 20_000 }),
        repeat('health', health.watch, { everyMs: MINUTE, firstMs: 45_000, maxRetryMs: MINUTE })
    ];
    // Free hosting sleeps without visitors, which would stop scoring and reminders.
    if (config.production) stops.push(repeat('keep awake', () => fetch(`${config.appUrl}/healthz`, { signal: AbortSignal.timeout(20_000) }), { everyMs: 6 * MINUTE }));
    // A quiet connection is closed on the way. In use it stays open, and nobody waits for a new one.
    if (config.production) stops.push(repeat('database connection', () => db.get('SELECT 1 AS ok'), { everyMs: 25_000, maxRetryMs: MINUTE }));
    if (backupDb) stops.push(job('independent backup', () => services.backup.run('scheduled'), { everyMs: 6 * 60 * MINUTE, retryMs: 5 * MINUTE, firstMs: 30_000 }));

    const server = createApp(services).listen(config.port, () => {
        console.log(`F1 Predictor League v${config.version}, season ${config.season}, listening on ${config.port}`);
        console.log(`Discord: ${config.discordWebhook ? 'on' : 'off'}. Independent backup: ${backupDb ? 'on' : 'off'}.`);
    });

    const shutdown = () => {
        stops.forEach(stop => stop());
        const closed = new Promise(resolve => {
            server.close(resolve);
            setTimeout(resolve, 5000).unref(); // open live streams do not end by themselves
        });
        Promise.all([closed, dataService?.stop()]).finally(() => { db.close(); backupDb?.close(); process.exit(0); });
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
}

main().catch(error => {
    console.error(`Startup failed: ${error.message}`);
    process.exit(1);
});

'use strict';

/** Devices that asked for notifications. One player can have several. */
module.exports = {
    id: '003-push-subscriptions',
    async up(tx) {
        await tx.run(`CREATE TABLE push_subscriptions (
            endpoint TEXT PRIMARY KEY,
            player_id INTEGER NOT NULL REFERENCES players(id),
            p256dh TEXT NOT NULL,
            auth TEXT NOT NULL,
            created_at TEXT NOT NULL
        )`);
        await tx.run('CREATE INDEX idx_push_subscriptions_player ON push_subscriptions (player_id)');
        return 'devices can receive notifications';
    }
};

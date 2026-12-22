'use strict';

/** Someone whose account was removed. The name stays in the tables of closed seasons, everything personal is gone. */
module.exports = {
    id: '004-former-players',
    async up(tx) {
        await tx.run('ALTER TABLE players ADD COLUMN former INTEGER NOT NULL DEFAULT 0');
        return 'accounts can be removed without losing past seasons';
    }
};

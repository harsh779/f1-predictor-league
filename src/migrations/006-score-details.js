'use strict';

/** Why a score is what it is, and how many calls were exact, which decides a tie. Older scores have no details. */
module.exports = {
    id: '006-score-details',
    async up(tx) {
        await tx.run('ALTER TABLE score_entries ADD COLUMN exact INTEGER NOT NULL DEFAULT 0');
        await tx.run('ALTER TABLE score_entries ADD COLUMN detail TEXT');
        return 'scores can be explained';
    }
};

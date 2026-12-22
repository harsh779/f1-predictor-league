'use strict';

/** Anyone may sign in and watch. Members were invited into the league. Everybody who is here already was. */
module.exports = {
    id: '005-members',
    async up(tx) {
        await tx.run('ALTER TABLE players ADD COLUMN member INTEGER NOT NULL DEFAULT 0');
        const { rowsAffected } = await tx.run('UPDATE players SET member = 1');
        return `${rowsAffected} player(s) are members`;
    }
};

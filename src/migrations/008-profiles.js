'use strict';

/** A name of one's own, and the colour and number of the player's badge. A number belongs to one player. */
module.exports = {
    id: '008-profiles',
    async up(tx) {
        await tx.run('ALTER TABLE players ADD COLUMN own_name INTEGER NOT NULL DEFAULT 0');
        await tx.run('ALTER TABLE players ADD COLUMN color TEXT');
        await tx.run('ALTER TABLE players ADD COLUMN number INTEGER');
        await tx.run('CREATE UNIQUE INDEX idx_players_number ON players (number) WHERE number IS NOT NULL');
        // Until now the screens corrected names in capitals. From now on names are shown as they are stored.
        const { tidy } = require('../players');
        for (const { id, name } of await tx.all('SELECT id, name FROM players')) if (tidy(name) !== name) await tx.run('UPDATE players SET name = ? WHERE id = ?', [tidy(name), id]);
        return 'players can have a name, colour and number of their own';
    }
};

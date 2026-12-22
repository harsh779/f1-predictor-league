'use strict';

/** Every invitation code is for a number of people. The one code of before stays valid, for five. */
module.exports = {
    id: '007-invitations',
    async up(tx) {
        await tx.run(`CREATE TABLE invitations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL UNIQUE,
            places INTEGER NOT NULL CHECK (places > 0),
            created_at TEXT NOT NULL
        )`);
        await tx.run('ALTER TABLE players ADD COLUMN invitation_id INTEGER');
        const { rowsAffected } = await tx.run("INSERT INTO invitations (code, places, created_at) SELECT value, 5, ? FROM f1_meta WHERE key = 'invite_code'", [new Date().toISOString()]);
        await tx.run("DELETE FROM f1_meta WHERE key = 'invite_code'");
        return rowsAffected ? 'the existing code is now for five people' : 'no code yet';
    }
};

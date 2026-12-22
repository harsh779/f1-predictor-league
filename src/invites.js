'use strict';

const crypto = require('crypto');

const KEY = 'invite_code';
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // without letters and digits that look alike
const newCode = () => Array.from({ length: 8 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
const clean = code => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);

/** One code lets new people into the league. People who already have a player never need it. */
function createInvites({ db }) {
    async function current() {
        await db.run('INSERT INTO f1_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING', [KEY, newCode()]);
        return (await db.get('SELECT value FROM f1_meta WHERE key = ?', [KEY])).value;
    }
    return {
        current, clean,
        matches: async code => clean(code) !== '' && clean(code) === await current(),
        /** A new code ends the old one. */
        async renew() {
            await db.run('INSERT INTO f1_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [KEY, newCode()]);
            return current();
        }
    };
}

module.exports = { createInvites };

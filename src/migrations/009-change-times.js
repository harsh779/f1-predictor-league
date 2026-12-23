'use strict';

/** When each single pick was last changed, so that of two devices the newest choice counts and not the newest request. */
module.exports = {
    id: '009-change-times',
    async up(tx) {
        await tx.run('ALTER TABLE drafts ADD COLUMN changed TEXT');
        await tx.run('ALTER TABLE season_picks ADD COLUMN changed TEXT');
        // When the player pressed the button, which can be long before the request arrived.
        await tx.run('ALTER TABLE predictions ADD COLUMN chosen_at INTEGER');
        return 'every pick knows when it was changed';
    }
};

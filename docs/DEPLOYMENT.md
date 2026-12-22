# Deploying

Nothing goes to production before it has passed in the test environment.

## Test environment

Create separate copies of everything, so a mistake cannot reach players:

- a second database, filled from a backup with `scripts/restore-backup.js`
- a second f1-live-api and a second app service that deploy from the `staging` branch
- a second Google OAuth client with the test address as its redirect: `<APP_URL>/auth/google/callback`
- a Discord webhook for a private test channel, or none

## Settings

`.env.example` lists every setting. In production the app refuses to start without `JWT_SECRET` and `F1_TIMING_API`.
Set the same key in the app's `F1_TIMING_API_KEY` and the data service's `API_KEYS`: requests with a key have a much higher limit.
Keep secrets only in the hosting service's settings.

## One service for both

With `F1_TIMING_API=embedded` the app starts f1-live-api itself, on an internal port that nobody outside can reach, and starts it
again if it stops. One free hosting service is then enough. The app finds it in `F1_LIVE_API_DIR`, in `node_modules/f1-live-api`
or in a folder next to this one. Both can share a database, because their tables have different names.

`package.json` installs one exact version of f1-live-api. After a change there, install the new commit here:
`npm install --save-exact "f1-live-api@https://github.com/harsh779/f1-live-api/archive/<commit>.tar.gz"`.

- Formula 1 refuses some hosting companies. On 22 December 2026 it accepted Render without a proxy and refused Northflank.
- Render gives a workspace 750 free hours a month, and an always-on service uses up to 744. Other free services in the same
  workspace share those hours. When they run out, Render stops all of them until the next month.
- Both together used about 195 MB of memory in simulated weekends. A real live session has not been measured.

## Release

1. Merge to `staging`. CI must be green.
2. Check the test environment: sign in, submit picks, open every screen, score a race in Admin.
3. Download a full backup from production. For a release that changes the database, also download the exact database from Turso
   and rehearse on that copy: it can hold tables that the app does not know.
4. Stop the old app before the new one starts, so that no pick is written to the old tables after the conversion.
   Do this outside a race weekend. Then deploy f1-live-api to production, then the app. The app needs the data service's version 4 or later.
5. Check `/healthz`, the standings and Admin.

The first start of version 9 converts the 2026 database once, in a single transaction. If anything is unexpected, nothing is
changed and the app stops with the reason.

## Go back

The version 8 tables are not modified. Deploying the previous release makes the app work as before.
Picks and scores saved by version 9 are not visible to version 8.

If version 8 then writes anything, version 9 refuses to start on that database, because those writes were never converted.
To go forward again, download a full backup from version 8, restore it into a new empty database with
`scripts/restore-backup.js` and point version 9 at that database.

# Deploying

Nothing goes to production before it has passed in the test environment.

## Test environment

Create separate copies of everything, so a mistake cannot reach players:

- a second database, filled from a backup with `scripts/restore-backup.js`
- a second app service with `F1_TIMING_API=embedded`, which deploys from a branch that is not `main`
- a second Google OAuth client with the test address as its redirect: `<APP_URL>/auth/google/callback`
- a Discord webhook for a private test channel, or none

It exists on Render as `f1-league-test`, and is paused when nobody tests, because it shares the free hours with the live app.

## Settings

`.env.example` lists every setting. In production the app refuses to start without `JWT_SECRET` and `F1_TIMING_API`.
If the data service runs separately, set the same key in the app's `F1_TIMING_API_KEY` and the data service's `API_KEYS`:
requests with a key have a much higher limit.
Keep secrets only in the hosting service's settings.

## One service for both

With `F1_TIMING_API=embedded` the app starts f1-live-api itself, on an internal port that nobody outside can reach, and starts it
again if it stops. One free hosting service is then enough. The app finds it in `F1_LIVE_API_DIR`, in `node_modules/f1-live-api`
or in a folder next to this one. Both can share a database, because their tables have different names.

`package.json` installs one exact version of f1-live-api. After a change there, install the new commit here:
`npm install --save-exact "f1-live-api@https://github.com/harsh779/f1-live-api/archive/<commit>.tar.gz"`.
The host must build with `npm ci`. With `npm install` Render reuses a saved folder and silently keeps the old f1-live-api, because its
version number did not change (22 December 2026). After a release, Admin, Session recordings must load.

- Formula 1 refuses some hosting companies. On 22 December 2026 it accepted Render without a proxy and refused Northflank.
- Render gives a workspace 750 free hours a month, and an always-on service uses up to 744. Other free services in the same
  workspace share those hours. When they run out, Render stops all of them until the next month.
- Both together used about 190 MB of 512 MB and about 3% of a processor core on Render's free service, in a simulated race with
  120 viewers (`test/load`). A real live session has not been measured.

## Google sign-in

Google shows the name "F1 Strategy League" only while its branding check passes. The check needs the public front page, which
must explain the app and link to `/privacy.html`, and proof of ownership in Google Search Console: `public/google*.html`.
Do not remove that file.

## Release

1. Push to the branch of the test environment. CI must be green.
2. Check the test environment: sign in, submit picks, open every screen, score a race in Admin.
3. Download a full backup from production. For a release that changes the database, also download the exact database from Turso
   and rehearse on that copy: it can hold tables that the app does not know.
4. Stop the old app before the new one starts, so that no pick is written to the old tables after the conversion.
   Only needed when the conversion below has not run yet, or when a release says so. Never release during a race weekend.
5. Merge to `main`. Render deploys it without an interruption.
6. Check `/healthz`, the standings and Admin.

The first start of version 9 converted the 2026 database once, in a single transaction, on 22 December 2026. If anything is
unexpected in a conversion, nothing is changed and the app stops with the reason.

## Go back

The version 8 tables are not modified. Deploying the previous release makes the app work as before.
Picks and scores saved by version 9 are not visible to version 8. Removed accounts cannot sign in there either.

If version 8 then writes anything, version 9 refuses to start on that database, because those writes were never converted.
To go forward again, download a full backup from version 8, restore it into a new empty database with
`scripts/restore-backup.js` and point version 9 at that database.

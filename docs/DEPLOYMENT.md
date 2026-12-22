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

## Release

1. Merge to `staging`. CI must be green.
2. Check the test environment: sign in, submit picks, open every screen, score a race in Admin.
3. Download a full backup from production.
4. Deploy f1-live-api to production, then the app. The app needs the data service's version 4 or later.
5. Check `/healthz`, the standings and Admin.

The first start of version 9 converts the 2026 database once, in a single transaction. If anything is unexpected, nothing is
changed and the app stops with the reason.

## Go back

The version 8 tables are not modified. Deploying the previous release makes the app work as before.
Picks and scores saved by version 9 are not visible to version 8.

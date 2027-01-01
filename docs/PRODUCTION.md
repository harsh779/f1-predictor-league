# Production

State on 22 December 2026.

| Part | Where |
|---|---|
| App and data service | One free Render service, `f1-predictor-league`, region Singapore. Deploys `main` by itself |
| Address | <https://f1-predictor-league.onrender.com> |
| Database | Turso, `f1-league` |
| Independent backup | Turso, `f1-league-backup`: ten minutes after a change and every six hours |
| Sign-in | Google |
| Test environment | Render service `f1-league-test` and Turso database `f1-league-test`. Paused when nobody tests |
| Former data service | `f1-live-api` on Northflank. Paused and no longer used, because Formula 1 refuses that host |

## Settings that matter

| Setting | Value | Why |
|---|---|---|
| `F1_SEASON` | `2027` | The season being played |
| `F1_TIMING_API` | `embedded` | The app runs f1-live-api itself |
| `APP_URL` | the public address | Google sign-in, and keeping the free service awake |

The other settings hold secrets. `.env.example` explains each one. The build command is `npm ci`, the start command `node server.js`.

## Free hours

Render gives the workspace 750 free hours a month. The app is always awake and uses up to 744. Any other free service in the same
workspace can use up the rest, and then Render stops all of them, the league included, until the next month.

## Monitoring

`/api/health` is checked from GitHub a few times a day. See OPERATIONS.md, When something breaks.

## Free data

Render's free plan includes 5 GB of outgoing data a month. Without a payment card, Render stops the services when it is used up.

- The Live screen asks every 2 seconds with up to 30 viewers, every 3 seconds with up to 60, and every 5 seconds above that.
- One viewer used 1.9 MB an hour with 25 viewers and 1.2 MB with 100, half of them with one driver's telemetry open (`test/load`,
  22 December 2026, simulated race, measured locally, without the headers that Render adds).
- The busiest month of 2027 is October, with 24 hours of sessions. 25 people watching every minute need about 1.1 GB, 100 people about 2.9 GB.
- Look at Render, Billing, Included Bandwidth after the first race weekend. A real session has not been measured.

## Before the first race of 2027

- [ ] Compare `src/data/seasons/2027.json` with the newest FIA entry list.
- [ ] Confirm the lap counts of Portugal (66) and Türkiye (58) in f1-live-api. They come from one unofficial source.
- [ ] Press Send test message in Admin, and look for it in the league's Discord channel.
- [ ] Watch Practice 1 in Bahrain on 12 March 2027. It is the first real live session for version 9.

## If Formula 1 refuses this host one day

`/api/live/board` then shows `connected: false`, and the log shows `[F1] Negotiate failed`. Picks, locks and standings keep working.
Enter results in Admin, then score the round. Look for another host that Formula 1 accepts: a service there must reach
`https://livetiming.formula1.com/signalrcore/negotiate` with status 200.

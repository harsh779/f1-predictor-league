# F1 Predictor League

A prediction league for a Formula 1 season. Players pick finishing positions, constructor ranks and wildcards before
qualifying. The app locks the picks, scores each race from official timing data and keeps the season standings.
It is a private, non-commercial project.

- **App (this repository):** Node 22, Express, a libSQL/Turso database, and an installable web app without a build step.
- **Live:** <https://f1-predictor-league.onrender.com>, season 2027. [How production is set up](docs/PRODUCTION.md).
- **Data:** [f1-live-api](https://github.com/harsh779/f1-live-api) supplies the calendar, live timing and results. In production the app runs it inside its own service.

## Run it locally

```bash
npm ci
```

Then start the app. It starts the data service itself:

```bash
F1_TIMING_API=embedded npm run dev
```

Open <http://localhost:3000/auth/local-dev?as=admin> to sign in as a local administrator, or `?as=ann` as a player.
The database is a local file. Nothing is sent to Discord unless `DISCORD_WEBHOOK` is set.

```bash
npm test
```

The browser tests need Google Chrome:

```bash
npm run test:web
```

With f1-live-api next to this folder, this plays a season against a simulated Formula 1, including crashes and lost connections:

```bash
npm run test:weekend
```

## How it is organized

| Path | Responsibility |
|---|---|
| `server.js` | Starts the app and its background jobs |
| `src/config.js` | Reads and checks every environment setting |
| `src/rules.js` | The league's rules: checking and scoring picks. No database or network |
| `src/scoring.js` | Scores, re-scores and closes a season |
| `src/data-service.js` | Runs f1-live-api inside the app and starts it again after a crash |
| `src/results.js` | Gets, checks and stores race results |
| `src/calendar.js` | Trusted calendar, locks and the current race |
| `src/league.js` | Picks, drafts and standings |
| `src/players.js` | Player identity, account linking and merging |
| `src/live.js` | One shared live board for all viewers, weather, news |
| `src/live-board.js` | What each viewer receives: only the values that changed |
| `src/invites.js` | The invitation that new players need |
| `src/push.js` | Notifications on phones and computers |
| `src/health.js` | Notices problems and alerts administrators |
| `src/migrations/` | Database changes, applied once at start |
| `src/data/seasons/` | Teams and drivers per season |
| `public/` | The web app |
| `test/` | Behavior tests, simulated race weekends and a load test |

Three ideas hold it together:

1. **Permanent identity.** Players are identified by id, races by season and formula1.com slug. Names and round numbers are labels.
2. **One ledger.** A total is always the sum of `score_entries`. Nothing stores a total separately.
3. **Doubtful data is refused.** A result is scored only if it is for the right race, complete and final.

## Guides

- [Running a season](docs/OPERATIONS.md): race weekends, problems, closing a season and starting the next one
- [Production](docs/PRODUCTION.md): what runs where, and what to check before the 2027 season
- [Deploying](docs/DEPLOYMENT.md): test environment first, then production, and how to go back
- [Decisions](docs/DECISIONS.md) and [changelog](CHANGELOG.md)
- [How version 9 was built, tested and released](docs/history/2026-12-22-version-9.md)

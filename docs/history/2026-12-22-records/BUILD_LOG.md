# Build log

## 2026-12-22
- Cloned both repos with the harsh779 token, active gh login left unchanged.
- `npm ci`, `npm test` (pass), `scripts/smoke.js` (fails at /api/round-scores, expects 200, gets 401).
- Ran repro scripts: set `REPO` to the f1-predictor-league path and `S` to a temp folder with a `t` subfolder, then `node repro/a_2027.js`.
- `api_unit.js` also needs `API` (f1-live-api path) and a temp `DATA_DIR`.
- Blocked: probing the F1 archive 401 with other client identities. Not retried.
- Final runs on app `2eac5f7` and API `4d006b7`: `npm test` 73/73 and 54/54, `npm run test:web` 32/32, `npm run test:weekend` 14/14. `npm run test:weekend:remote` 14/14 on `d6e8e17`.
- iPhone 18 Pro simulator (iOS 27.3), Safari and installed app: picks, submit, reload, dark mode, install, update, stopped server. Three faults found and fixed.
- Production, read only: from the Northflank shell of f1-live-api, the proxy answered 407 with "The proxy you are connecting is not in your list" (login present, address no longer on the account). Without the proxy, F1's CloudFront answers 403 to this server. Nothing was changed on Northflank or Render.
- Northflank deploys `master` of f1-live-api automatically (CI and CD are on), so a merge to master is a production release.
- Proxy account: Webshare, free plan. Webshare replaced 191.96.254.138 automatically about 8 December 2026 ("Proxy was not available"). The saved login works on all 10 current addresses, but F1 answers 403 through each of them. The same request from the laptop's own connection got 200. A new free proxy address therefore does not repair the feed.
- Host test with the owner's approval: resumed the suspended f1-live-api on Render (Singapore, free, no settings), deployed live commit 7e2040a. It connected to F1 on the first attempt without a proxy ("websocket_connected") and was still connected about a minute later. Suspended again afterwards; Northflank unchanged.
- Render free hours: 489.8 of 750 used by 22 December 2026, so a second always-on free service does not fit. The 512 MB paid instance costs $7 a month (render.com/pricing, read 22 December 2026).
- Same feed, both versions side by side: the live code lost all race control messages at start, the repaired code kept 161. Both saved the finished race with 22 cars or connected normally.
- Embedded data service: weekend tests 18/18 including crash and shutdown, 193 MB for both on the real backup, real F1 feed connected.
- Pushed `fix/2027-foundation` of both repositories (after a scan for secrets and player names). `main` and `master` unchanged. GitHub checks are green; the first API run failed on Node 22 and exposed a real shutdown fault, fixed in `cd5e65a`.
- Paused another free service on Render at the owner's request.
- Load test on Render's free instance (`test/load`), app plus embedded data service plus the stand-in for F1, 15 messages a second, 22 cars:
  - 30 viewers for 5 minutes: 2052 answers, 0 failures, board median 102 ms, 95% within 124 ms, slowest 438 ms; board age median 2.1 s, worst 4.4 s; 4500 telemetry updates, no stream cut; about 2% of one CPU core; app 93 MB, data service 81 MB.
  - 120 viewers for 40 seconds: 0 failures, board median 97 ms, worst board age 4.2 s; up to 3.4% of one core; app 104 MB, data service 86 MB.
  - Restart through the dashboard during the race: no failed request seen in 75 seconds.
  - Limits of the test: local file databases instead of Turso, fake messages without TLS, viewers from one place. Test copy paused again, original commands restored.
- Created the free Render service `f1-league-test` (Node, branch `fix/2027-foundation`, `npm ci --omit=dev`, `npm start`) with JWT_SECRET (generated), F1_SEASON=2027, F1_TIMING_API=embedded, APP_URL. It waits for a test database and a test Google login.
- Created the Turso database `f1-league-test` by uploading the converted 2026 backup (WAL mode, 21 tables). Prepared the Google client "F1 League Test" in project `f1-strategy-league`; the owner presses Create and pastes the three secrets into Render.
- Full test copy on Render (`f1-league-test`, free, hosted Turso, real Google login), 22 December 2026: Google sign-in reached the owner's existing player as administrator; all seven 2026 totals unchanged; invalid picks refused; draft, champions and submission stored; full backup, score adjustment and its reversal worked; early scoring refused; feed connected without a proxy; after a restart the session, picks and data were still there and 45 of 45 checks answered; all 13 screens clean. Service paused afterwards.
- Seen once at the first start on an empty data store: the calendar needed some seconds. After a restart it was there at once.

### Production release, 22 December 2026
- Backups: app export `f1-league-before-v9-2026-12-22.json` and exact Turso copy `f1-league-exact-2026-12-22.db` (both in `prod-results-backup/` and `~/Downloads`).
- Maintenance page through the start command, old app stopped, Northflank service paused, then the new version (PR 8, `a1b60c8`).
- First start failed: `table predictions already exists`. An empty table of release 1.0 was in the live database and not in the app's export, so the rehearsal had missed it. The transaction changed nothing. Fixed by renaming such tables (PR 9), rehearsed on the exact copy, locally and on sqld with delay.
- Live since about 17:43 IST: 15 players, seven totals unchanged, feed connected on Render without a proxy, independent backup completed, 12 screens clean. The league was offline for about 11 minutes, from 17:33.
- Render settings changed: `F1_TIMING_API` from the Northflank address (https://p01--f1-live-api--qc9w4mr468wb.code.run) to `embedded`; `F1_SEASON=2026` added.
- PR 10 (one update notice) deployed while live, version `9.0.0-ab83a65e`, no missed answers.
- Closing 2026, prepared: champions Kimi Antonelli and Mercedes, confirmed by F1 standings in the app and by Jolpica (23 rounds). Simulated on the exact copy with and without round 17: same order and winner. Live: rounds 4, 9 and 23 (no picks) dismissed. Backup `f1-league-before-closing-2026.json` in Downloads.
- Checked: only f1-live-api ever used Webshare. The release 1.0 `drivers` table (3 rows with plain text passwords) is used by no code.
- 2026 closed on the live app with the owner's confirmation: round 17 dismissed, champions Kimi Antonelli and Mercedes, winner Harsh. Final totals -505, -528, -615, -641, -650, -820, -831. The app posted the table to Discord, and no delivery error was logged.
- `F1_SEASON=2027` on Render, live since about 18:07 IST, no missed answers. Bahrain is open, 24 rounds.
- PR 11: the three accounts of release 1.0 were removed by migration 002. New independent backup saved. Copies remain in older backups and in Downloads.
- Open: the Discord webhook address, the driver list and two lap counts before March.
- Webshare account kept at the owner's decision. Unused by the league.
- Documentation in both repositories brought up to date (app PR 12, API PR 4): production setup, release record, decisions, 2027 checklist.
- The owner replaced the Discord webhook and deleted the old one. The address in the public history answers 404.

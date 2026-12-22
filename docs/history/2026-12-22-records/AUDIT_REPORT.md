# The F1 league app is not safe to open for 2027 until eight critical faults are fixed

Date of audit: 22 December 2026. Code examined: `harsh779/f1-predictor-league` at commit `d1e2b7f` and `harsh779/f1-live-api` at commit `7e2040a`.

## Main finding

A pick submitted for Round 1 of 2027 is accepted, hidden from the Picks tab, never scored, and then deleted from the active table. The cause is that every round is stored as `R1`, `R2` and so on, with no season attached, so 2027 Round 1 collides with 2026 Round 1 if both seasons share one database. The archive table still holds a copy of the deleted pick, but nobody receives points for it.

The audit found 38 issues: 8 critical, 14 high and 16 medium. The scoring engine reproduced real results. Twelve player scores recorded in the source code for 2026 Rounds 2 and 3 were replayed through it, and all twelve matched. Round 2 was a Sprint weekend and included one correct Sprint Gainer pick. The replay did not include a correct Race Loser or Sprint Loser pick (`repro/f_replay.js`).

**Export the production database and the API's saved results now.** A restart on a fresh container can overwrite the latest saved race with an empty file (issue 2), and a hosting provider can restart a container without warning.

## What was examined and how

Both repositories were cloned and run locally with throwaway databases. The Discord webhook was unset. The app was pointed at a local copy of the API or at a fake API controlled by the audit. No code was changed, pushed or deployed, and no request was sent to the production app, production API or production database.

The local API did connect to Formula 1's own public feed and to formula1.com, because that is how the API works. The server code of the app and all API source were read. The front end was read except for the superseded "Legacy" functions, which are never called by the current screens. Browser checks ran in Google Chrome at 390 by 844 pixels and in the Claude browser pane.

Each issue below is marked **Reproduced** (seen failing in a test), **Observed** (seen in a live response or the repository) or **Code reading** (inferred from source and not executed).

## Critical issues

### 1. 2027 rounds collide with 2026 rounds (Reproduced)

The test inserted a 2026 `R1` history row and then opened a 2027 calendar. The submission returned `success: true`. The Picks tab returned an empty list to the administrator. Finalization returned `Already scored.` and the active picks table went from one row to zero. Season totals also carry over, because `f1_drivers.total_score` has no season either. The tables `f1_round_history`, `f1_round_finalization`, `f1_predictions_v4`, `f1_draft_picks` and `f1_prediction_archive` all need a season column. Starting 2027 on an empty database would avoid the collision, but it would trigger issues 11 and 37 and would leave 2026 history in a separate place. A season column is recommended because it keeps both seasons in one app. The year 2026 is also written directly into the calendar, results backfill, standings, driver list and page text.

### 2. Restarting the API on a fresh container erases the latest saved race (Reproduced)

A valid 22-driver file was saved as the Abu Dhabi race and the API was started. Nine seconds later the file held zero drivers. This happened when no saved state file was present. When a state file for the same session was present, all 22 drivers survived. The deployment guide says the host's disk should be treated as temporary, so a fresh container has no state file. The likely mechanism, inferred from the code and the result, is that the "Finalised" status is processed before the timing data arrives, so the API saves an empty classification over the good one. The same function also replaces the copy in the Turso database (code reading). If a restart happens between the end of a race and scoring, scoring has no data to use. The fix is to save only when a classification is present and never replace a fuller result with an emptier one.

### 3. Live timing loses tyres and sector times on ordinary updates (Reproduced)

Formula 1 sends a full list first and then small changes to it. The merge function in `src/f1timing/merge.js` replaces the whole list with the small change. A stint of `SOFT, 4 laps` followed by a lap-count change became `{TotalLaps: 5}` with no tyre compound. Three sector times followed by one change left only that one sector. This damages the live board during a session and can also damage results captured live.

### 4. Scoring can use a different Grand Prix (Reproduced)

Finalization asks the API for a round number and never checks the race name in the answer. The fake API returned a race named "COMPLETELY DIFFERENT Grand Prix" for "Test 1 Grand Prix", and the app replied `Round Finalized.` The risk is real because Formula 1's archive numbering differed from the league's: Miami is league round 4 and archive round 6. The API lookup also ignores the year, so a 2027 request can return a 2026 file (code reading).

### 5. One failed web page renumbers the season (Reproduced)

The API builds the calendar by reading one formula1.com page per race. When the page for race 3 failed in the test, race 4 became round 3 and every later race moved down by one. The API accepts any calendar with at least 20 races. Picks, locks and scoring are all keyed on that number. A refresh runs every 15 minutes, so a single failure during a race weekend is enough.

### 6. Formula 1's static archive now refuses the API (Observed)

On 22 December 2026 the archive index at `livetiming.formula1.com/static/2026/Index.json` returned HTTP 401 to the local API. The calendar and results-backfill requests both received this refusal. The API also uses the archive for telemetry charts and history, and those requests were not tested. The live connection still worked. It is unknown whether the refusal is permanent, applies to every archive path, or also affects the production server. The production logs would answer the last question. No attempt was made to get around the refusal. Scoring therefore needs its own durable copy of each result, captured live, plus a manual result entry screen for the administrator.

### 7. Two people on the Live tab exceed the API limit (Reproduced in part)

The API allows 100 requests per minute per address. All app traffic reaches it from the app server, so every player shares one allowance. During a live session each viewer triggers four uncached API requests every five seconds, which is 48 per minute per viewer by calculation from the code. Two viewers use 96, and the shared status calls add up to 12, so two viewers reach 108 by calculation. In the test, 130 requests produced 99 successes and 31 refusals. An app that had just started with an empty database then could not load its calendar, and its Home page stayed blank. An app that is already running keeps its last calendar in memory, so its viewers would lose the live panels instead (code reading). The app server needs to fetch once and share the answer with every viewer.

### 8. A Discord webhook address is in the public git history (Observed)

Commits `7626fb6` (27 February 2026) and `713ec9f` (6 March 2026) contain a full webhook address. The current code does not. Anyone with that address can post to the channel if the webhook is still active. It was not called, so its status is unknown. Delete the webhook in Discord and create a new one. Removing it from the latest code did not remove it from history.

**Resolved on 22 December 2026:** the owner replaced the webhook and deleted the old one. The published address now answers 404.

## High-severity issues

### 9. Champion bonuses are never paid (Code reading)

The rules page promises +50 points for the correct drivers' champion and +25 for the correct constructors' champion. `server.js` stores and displays these picks, but no line awards points for them. The 2026 final standings are incomplete unless an administrator added the bonuses by hand. The rules attach a ₹500 per player prize to the standings, so the winner could change. On 22 December 2026 the local API read Kimi Antonelli (442 points) and Mercedes (736 points) in first place from formula1.com. The fix is an end-of-season step that awards the bonuses once and records them in history.

### 10. Re-scoring an imported round sets scores to zero (Reproduced)

The start-up code (`server.js:253`) can create 2026 Round 1 history rows that hold a score but no picks. The re-score route (`server.js:2393`) treats such a row as a prediction with nothing filled in. A stored score of -23 became 0 in the test, and the season total moved with it. The Discord resend route already skips these rows, so the re-score route needs the same check (`repro/b_wronggp.js`).

### 11. A new league penalizes every player in its first round (Reproduced)

The "new joiner" rule applies to anyone without earlier history (`server.js:2013`). In a new database that is everyone. Both test players received an extra -5, recorded against a round called `R0`. The rule should apply only after the league's first scored round.

### 12. Changing a Google display name disconnects a player from their picks (Reproduced)

Picks, drafts and history are linked by display name, and login overwrites that name with the current Google name (`server.js:1313`). After a test rename, the player's current pick returned nothing and their history stayed under the old name. The next round would treat them as a new joiner. Every table should link to a permanent player number.

### 13. A stranger can claim an unlinked player record (Reproduced)

When a Google account signs in for the first time, the app gives it any unlinked record with the same name (`server.js:1319`). A test account with a different email took over an imported record and its 50 points. The administrator's import tool creates unlinked records, so this is reachable in normal use. An administrator should approve each link.

### 14. A crafted display name can run code in the administrator's page (Reproduced in the page template)

The user list puts names inside single-quoted button code (`public/index.html:4015`). A name containing an apostrophe closed the attribute and added its own event handler. A successful attack would act with the administrator's rights. The full route through a real Google account was not tested. Buttons should be connected in code instead of through inline handlers, which also allows a stricter content security policy.

### 15. Both projects have known vulnerable packages (Observed)

`npm audit` on 22 December 2026 reported 8 vulnerable packages in each project: 1 critical, 4 high and 3 moderate. npm offers non-breaking fixes for all of them. Whether each one can be exploited in this app was not assessed.

### 16. Draft auto-save does not work (Reproduced)

Choosing a driver calls `updatePredictionSummary` (`public/index.html:1470`), which does not exist. The error stops the next line, which would have saved the draft. After a reload the choice was gone. A second missing function, `setText`, affects the "saved" message. Submitting a complete form still works.

### 17. Driver names on the Picks tab do nothing when tapped (Reproduced)

Quotation marks inside the link code end it early (`public/index.html:3427`). The browser received only `openDriverStats(` and reported a syntax error, so the career statistics window never opened.

### 18. The telemetry chart opens the wrong window (Reproduced)

Two windows share the id `telem-modal` (`public/index.html:721` and `805`). Opening a chart showed the empty live-gauge window, and the chart window stayed hidden. A second `closeTelemModal` function replaces the first, so closing the live window no longer stops its data stream (code reading).

### 19. Race-control messages multiply after each reconnect (Reproduced)

The API adds the full message list again on every reconnect (`src/f1timing/state.js`). Two messages became six after two reconnects. Team radio uses the same logic (code reading).

### 20. Calendar failures return a web page instead of an error (Reproduced)

With the API down and no saved calendar, `/predict` and `/api/next-race` returned HTTP 500 with HTML. The page expects JSON, so a player who submits gets no useful message. A single error handler for all `/api/` routes would fix this.

### 21. The backup weather source cannot work (Code reading)

The backup needs track coordinates. The live calendar examined on 22 December 2026 had none for any of its 23 races, because the API drops them when it adds track details (`src/data/calendarService.js`).

### 22. Failed scoring attempts pile up (Code reading)

A check runs every six minutes, and each failure starts its own two-minute retry (`server.js:3604`). While failures continue, each new check adds another retry chain. This increases load on the API exactly when it is failing, and it counts toward the limit in issue 7.

## Medium-severity issues

The table lists faults that do not corrupt scores but fall short of a professional product.

| # | Issue | Evidence |
|---|---|---|
| 23 | Offline, the installed app shows the login wall and forgets the player's name | Reproduced |
| 24 | Failed Google logins show no message | Reproduced |
| 25 | Season champion picks accept any text | Reproduced |
| 26 | Calendar text says Bahrain is excluded, while the live calendar has it as round 16 of 23 | Observed |
| 27 | Track facts fall back by round number, so São Paulo (round 20) would show Las Vegas facts | Code reading |
| 28 | No flag for Miami, Barcelona or Las Vegas because the feed's country names are not recognized | Code reading |
| 29 | The same driver cannot be used in two wildcards, and the rules page does not say so | Reproduced |
| 30 | The smoke test stops at its seventh check because the test is outdated; with that check corrected, all checks passed | Reproduced |
| 31 | The main safety test searches source text for phrases and does not run the scoring code | Observed |
| 32 | The app has no automatic checks on GitHub; the API's deploy workflow watches `main`, but the branch is `master` | Observed |
| 33 | Three different version numbers: page 8.2, server 8.4, offline cache 9.1 | Observed |
| 34 | Pinch zoom is blocked and 15 form fields have no linked label | Observed |
| 35 | The only app icon is SVG, with no PNG for iPhone home screens | Observed |
| 36 | Unknown `/api/` addresses return the home page with HTTP 200 | Reproduced |
| 37 | A new database runs 2026 score corrections for named players and would post an apology to Discord if a webhook is set | Reproduced without a webhook |
| 38 | Sessions captured live never gain a telemetry link, because they are treated as complete | Code reading |

Issue 37 matters immediately: a test environment must use its own Discord channel or none.

## Six root causes explain all 38 issues

Repairs will target the causes in this table. A change that only hides a symptom, such as defining an empty `updatePredictionSummary` function, will not be accepted as a fix.

| Root cause | Issues it produces | Repair at the source |
|---|---|---|
| A. The data has no season, permanent race identity or permanent player identity | 1, 4, 10, 11, 12, 13, 26, 27, 28, 37 | Season, race and player tables with permanent identifiers, used by every other table |
| B. The API treats partial or missing data from Formula 1 as complete | 2, 3, 5, 6, 19, 21, 38 | One intake layer that merges correctly, checks completeness, and never replaces good data with worse data |
| C. Requests and failures have no shared handling | 7, 20, 22, 36 | One shared fetch and cache, one retry scheduler, one error format |
| D. The page is one unchecked file, and tests do not run real behavior | 14, 16, 17, 18, 23, 24, 25, 30, 31, 32, 33, 34, 35 | Separate modules, code checks, behavior tests, and GitHub checks that block a bad merge |
| E. Rules exist as page text and not as tested code | 9, 29 | One rules module that scores, validates and supplies the rules page |
| F. Secrets and packages have no maintenance process | 8, 15 | Secrets kept only in the hosting settings, secret scanning, and scheduled package updates |

Each fix should record its root cause, include a test that failed before the change, and check for the same mistake elsewhere.

## Rolling over to 2027 needs these changes

The items below hold 2026 values today and must become season data that an administrator can change.

- App server: calendar and fallback calendar (`server.js:317` and `347`), cancelled races (`345`), driver and team list used to validate picks and results (`3259`), driver career statistics (`2148`), fallback championship standings (`3273`), and the expected 22 drivers and 11 teams (`1604`).
- App page: driver and team list (`public/index.html:1321`), eight page titles and labels, the calendar notice, and the Archive tab, which shows 2025.
- API: `YEAR`, cache names and page links in `calendarService.js`, `ARCHIVE_YEAR` in `backfill.js`, and `SEASON` in `standings.js`.

The 2027 driver and team list was not researched in this audit.

## The structure and interface are below professional standard

The app is one 3,675-line server file and one 4,285-line page. The page contains 608 lines in 16 unused "Legacy" functions, 576 inline styles and 91 inline click handlers. Issues 16, 17 and 18 come directly from that structure, because nothing checks for missing functions or duplicate ids.

Visually, the app is consistent and readable on phone and desktop. The weaknesses are ten navigation items of equal weight, a prominent "Lock Strategy" button while predictions are closed, no end-of-season screen, a wide standings table with little information, and blank loading blocks when data fails. At a narrow desktop width the navigation labels shrink to "H...", "P..." and "L...".

## Large tournaments need design work, not a rewrite of scoring

In a local test, 300 players submitted at the same moment. The server acknowledged 286 and saved exactly 286. A repeat acknowledged and saved 262. The remaining connections were reset (`ECONNRESET` or `EPIPE`) before an answer, so those players would need to retry. The reason for the resets was not established. Two simultaneous finalizations produced one scoring run. Non-administrators were refused at the three administrator routes tested, and players could not see picks before the lock.

Three limits remain. The app supports one league only. Scoring writes each player's records one at a time to a remote database, and its speed on Turso was not measured. The standings screen downloads every player's full history: one round for 286 players was 170 KB, which would be about 3.9 MB over 23 rounds by calculation.

An unmerged branch, `local/player-profiles-multileague` (24 August 2026), already contains two commits toward player profiles and league access. It was not tested. It should be reviewed before new league work starts.

## Recommended order of work

1. Protect what exists: export the production database and saved results, replace the Discord webhook, and settle the 2026 champion bonuses.
2. Create a test environment with its own app, API, database, Google login and Discord channel. Production changes only after tests pass there.
3. Repair root causes A and B, which produce most of the critical issues, with a failing test written first for each issue.
4. Repair root causes C and E, then F.
5. Repair root cause D by splitting the server and page into modules, then redesign the interface and add leagues.

## What this audit could not confirm

Production settings, logs and data were not inspected, so it is unknown which faults affected 2026 results. No session was live on 22 December 2026, so the live board was tested with simulated updates. Real Google login, iPhone installation, Discord delivery and Turso speed were not tested. Tests ran on Node 26, while the app container uses Node 20 and the API container uses Node 18.

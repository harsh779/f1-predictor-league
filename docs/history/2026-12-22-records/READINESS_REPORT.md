# The 2027 build has been live since 22 December 2026, and all 2026 scores are unchanged

Date: 22 December 2026. Code covered: `f1-predictor-league` at commit `6aaef9d` (version 9.0.0) and `f1-live-api` at commit `4d006b7` (version 4.0.0). Both are on the local branch `fix/2027-foundation`. Both branches were pushed to GitHub on 22 December 2026. Nothing has been deployed to production.

## Update after the release

Version 9 replaced version 8 on the live address on 22 December 2026. All seven 2026 totals are unchanged, the owner stayed signed in, and the data service inside the app connects to Formula 1 without a proxy. The league was offline for about 11 minutes. The first start failed because the live database still held an empty table of the very first release, which the app's own backup did not contain. That failure changed no data. The conversion was corrected, rehearsed on an exact copy of the live database, and then completed. The old data service on Northflank is paused. Season 2026 was closed on the same day and the live app now runs season 2027. The sections below describe the state before the release.

## Main finding

The rebuilt app and data service complete a simulated 2027 season opening without a known open fault in the code. Players can sign in, save and submit picks, see the lock, see scores after the race, and use the app on an iPhone. The production services still run the old code, and nothing on them was changed.

One fault outside the code blocks real use. The production data service has had no Formula 1 live connection since 8 December 2026, because its network proxy answers with error 407, which means that the proxy refuses the connection. Without that connection the service receives no live timing and saves no new results, so races cannot be scored automatically. New code does not repair this. A later check on 22 December 2026 found the exact cause. Webshare, the proxy company, replaced the saved proxy address about 8 December 2026. The saved login still works on the ten current addresses, but Formula 1 refuses all ten with error 403, and it also refuses the Northflank server directly. The same request from the owner's laptop was accepted. The data service therefore needs an internet connection that Formula 1 accepts.

## What was examined and how

The audit of 22 December 2026 (`AUDIT_REPORT.md`) listed 38 issues. Three later reviews of the repaired code found 14, 12 and 7 more. The code faults among these were repaired at their cause and given regression tests. Two of the original 38 cannot be closed by code: the published Discord webhook address (issue 8) and Formula 1's refusal to serve its static archive (issue 6). The new code no longer depends on the archive for scoring, and it reports the refusal instead of hiding it.

All tests ran on the owner's laptop. Real production data was used only as a downloaded backup. The table lists the final results.

| Check | Result | Code version |
|---|---|---|
| App server tests | 73 of 73 passed | `6aaef9d` |
| Data service tests | 54 of 54 passed | `4d006b7` |
| Browser tests in Google Chrome | 33 of 33 passed | `6aaef9d` |
| Simulated race weekends, local database | 14 of 14 passed | `2eac5f7` |
| Simulated race weekends, Turso's own server software with network delay | 14 of 14 passed | `d6e8e17` |
| 300 players submitting picks against that server software | 300 saved, 0 refused | earlier build of the same day |
| Real 2026 picks scored again | 43 of 43 matched the recorded scores | earlier build of the same day |

The four commits after `d6e8e17` changed only web files, browser tests and the changelog, so the Turso result still applies to the server code. The 300-player and 43-pick checks were not repeated on the last commits.

## The conversion of the 2026 database keeps every score

The real 2026 backup was converted to the new structure on the laptop. It contains 15 players, 7 of whom have scores. All seven totals were unchanged after the conversion. The conversion also recovered two picks for Round 17, Singapore, which the old app had lost. Those two picks are not scored yet, because the result of Round 17 needs a decision by the administrator. Rounds 4, 9, 17 and 23 are marked for review.

Harsh leads the 2026 league. That remains true if Round 17 is scored and the champion bonuses are added.

If the new release has to be withdrawn, the old release still runs on the converted database. Picks saved by the new release would not be visible in the old one.

## The iPhone test found three faults that the browser tests had missed

The app ran in Safari on a simulated iPhone 18 Pro with iOS 27.3. No physical phone was used. The test covered sign-in with the local test account, champion picks, a draft from a second device, a complete submission, a reload, dark mode, every player screen, installation on the Home Screen, an update of the installed app and a stopped server. The Admin screen and a running live session were not opened on the simulator; they were tested in the desktop browsers only.

Three faults appeared, and all three are repaired:

1. The race title on the Predict screen touched the card above it. The spacing rule did not reach blocks inside two wrapper elements.
2. An installed app that stayed open never learned about a new version or a changed driver list. It now asks when it returns from the background. This was confirmed in the installed app on the simulator.
3. The installation instruction did not match Safari in iOS 27. The instruction now names the page menu and "View More".

The first two have a browser test that failed before the repair and passes after it. The third is a text change without a test.

## What has not been tested

The following items need accounts or events that were not available on 22 December 2026:

- A real live session. The next one is Practice 1 in Bahrain on 12 March 2027. The simulator replays the message format of the feed, but Formula 1 can change that format.
- Delivery of messages to a real Discord channel.
- The container image. Docker is not installed on the laptop, so the same files were started directly in production mode on Node 22.

Google sign-in and the hosted Turso database were tested on 22 December 2026 in a separate test copy on Render (`f1-league-test`), with a copy of the 2026 data. Both worked (`BUILD_LOG.md`).

## What the owner needs to do

These steps are recommended in this order:

1. Run the data service inside the app's free Render service, with the setting `F1_TIMING_API=embedded`. Formula 1 accepted a connection from Render without a proxy in a test on 22 December 2026. A simulated race on Render's free instance on 22 December 2026 passed with 30 viewers for five minutes and 120 viewers for 40 seconds, without one failed request (`BUILD_LOG.md`).
2. Delete the old Discord webhook and create a new one. Its address is in the public git history, so anyone can post to that channel with it. Done on 22 December 2026.
3. Approve the pull requests after a test with the real accounts.
4. Approve the move of the live app to the new version.
5. Decide the Round 17 result, choose the two world champions in Admin, and close the 2026 season.
6. Confirm the 2027 prize text. The text copied from 2026 says that the winner receives ₹500 from each of the other players.

One rule was left as it was: an administrator who also plays can see other players' picks before the lock. Changing it is a decision about the league, not a repair.

Two details of the 2027 season data need another look before March. The lap counts for Portugal (66) and Türkiye (58) come from one unofficial source. The driver list follows the FIA entry list of 18 December 2026 and must be compared with the newest list before the first race.

# Changelog

Notable updates to the F1 Predictor League app. Established 2026-06-07 —
entries before this date were not logged; this file starts from the
session that introduced the practice and back-fills that day's commits.

---

## Unreleased

### Added
- Player profiles: the season in numbers, the place after each race, what somebody calls best, and twelve badges. Members can open each other's profile from the standings and compare race by race.
- Players choose their own name, colour and number. A number belongs to one player.
- `test/season/season.js` plays a whole pretend season of 24 races through the real app.
- Race week look: the app wears the colours of the next race's flag, in light and in dark. It follows the setting of the phone, or the choice in the profile, Settings.
- Live, in a race: the space between two drivers is the gap on track, a thick line joins cars less than a second apart, a driver who wins or loses a place slides there, and a new fastest lap lights up.
- Live, in a race: your own driver picks against the race as it stands.
- Standings: a chart of the places after each round, arrows for places won or lost, and your last result to share as a picture.
- Every score can be opened to see why: each pick, what happened, and the points. Scores before this release have no details.
- Players with notifications get their own points and place after each race, and again if a result is corrected.
- Equal points at the end of the season: the most exact calls win. If that is equal too, the season is shared.
- Anyone can sign in and watch: live timing, calendar, news and the world championship. At most 100 people who only watch.
- The league, with its table, names and picks, needs the invitation link or code. Members never need it again.
- Administrators say for how many people a new code is. It closes when they have joined, and they are told about everybody who joins. Several codes can be open.
- The first screen has a button to join with a code. A wrong code is reported at once, before signing in with Google.
- Playing is confirmed once per season, with the consequences in view. Before that nobody is in the table or gets penalties.
- Reminders as notifications on Android, iPhone and computers, for players who have not submitted.
- Administrators get a notification when something breaks, and GitHub checks the app from outside. It reports no answer only when two machines in turn get none, and says who answered.
- The raw feed of each session is recorded, to test with real data.
- Admin can send a test message to Discord.
- A privacy page, open without signing in.
- The page explains the game before any script runs, and again before signing in, so that Google can show the name of the app at sign-in.
- Admin can remove a player. Past seasons keep the name, everything personal is deleted.

### Fixed
- The message after submitting no longer covers the Submit button on a phone.
- A submission that a newer one overtook is refused, and the app says so. Setting the phone's clock back while the app is open no longer costs a pick.
- Merging two late joiners who both missed the same race keeps one missed-race penalty. Before, both were deleted and the player stood too high.
- With two devices the last choice of every pick counts, also on a bad line. Before, an old copy on one device could replace newer picks from another. Two open devices now also learn from each other.
- A pick changed while a submission is on its way is kept as a draft, and a slow connection for drafts never delays a submission.
- Champion picks made on a slow line are saved, also when the screen is left at once.
- Picks can be made with full storage, and the app opens when a browser forbids storage.
- A damaged link opens a normal screen instead of an empty one.
- Nothing sticks out on very small phones, with long names or with very large text.
- Somebody who only watches cannot find out names of the league by asking for numbers.
- Merging two records of a person keeps the name, colour and number they chose.
- A corrected score counts from the race it was made after and does not change the places of earlier races.
- Wrong ids in a request get a clear answer.

### Changed
- Faster: the app and its screens show what the device has at once and refresh in the background. Predict does too, and saves or submits only after the server has answered.
- Predict no longer moves while it opens, or after a choice.
- The server remembers what it read from the database until the same table is written, and keeps its database connection in use while somebody is in the app.
- Opening the app writes nothing, the other tabs get ready in the background, and coming back to the app keeps the place on the page.
- A tap shows at once. Drafts are saved sooner, and saving or submitting needs one trip to the database.
- The font comes with the app. No other server is asked before the first text.
- Install the app shows the exact buttons of the phone's browser, step by step. Where the browser allows it, as on Android, it installs with one tap.
- Standings, calendar and live data need a sign-in.
- Live timing is refreshed every 2 seconds instead of 5, and slower only when more than 30 people watch.
- Live screens receive only the values that changed, and answers are compressed.
- A backup after a change waits ten minutes, so that many changes make one backup.

### Fixed
- The word "false" stood under the menu for people who only watch.
- A tie for the season was decided by the alphabet.
- Live timing stood still when the connection to Formula 1 was open but dead. The app now notices within 12 seconds and connects again.
- A lost request on a phone froze the Live screen for up to 35 seconds. It now gives up after 6 seconds and asks again a second later.
- Old timings were shown as current. The Live screen now says when Formula 1 is silent or our server is behind.
- The Live screen could take a minute to notice the start of a session. Around a session it looks every 10 seconds.
- Someone who joined between the lock and the race would have been penalized for that race.
- A new player without a scored race stood at the top of the table with zero, and could have been named the winner.
- Updates of the built-in data service did not reach production, because the host kept an old copy. It now builds with `npm ci`.
- A Discord reminder for a race would not have been repeated in the next season.
- The pit stops panel always said "No stops yet".
- About 50 people on one internet address, such as a mobile network, were refused live data. The limit is now 125.

## 9.0.0 - 2026-12-22

A rebuild of the server around permanent identities, one score ledger and refused bad data.

### Removed
- Three unused accounts of the first release, which still had readable passwords in the database.

### Fixed
- A new season collided with the previous one, because rounds were stored without a year.
- Only the latest race was ever scored. Earlier unscored races are now settled too, and later picks no longer replace them.
- A result could be used for the wrong race. Results are matched by season and race, then checked for completeness.
- Champion bonuses (+50 and +25) were promised but never awarded. Closing a season awards them.
- Renaming a Google account disconnected a player from their picks.
- A matching display name was enough to take over an unlinked player. An administrator now approves the link.
- Re-scoring an imported round changed its scores to zero.
- Everyone in a new league received the late joiner penalty.
- Each viewer of the Live screen made separate requests to the data service. All viewers now share one.
- Failed scoring attempts created more and more timers.
- Wildcards were decided from Qualifying. They now use the official starting grid, after penalties.
- A pick changed while a submission was on its way was shown as submitted.
- When the server did not answer, picks from another race could be shown as submitted for this one.
- Champion picks looked saved when saving had failed.
- If F1 moved Qualifying after picks had locked and been shown, picks opened again. Only an administrator can reopen them now.
- Merging players could remove champion bonuses or a correct late joiner penalty.
- API failures returned a web page instead of an error.
- The conversion stopped on a database that still held tables of the first release. They are now kept under another name.
- An installed app that stayed open never learned about a new version or a changed entry list. It now asks when it returns from the background.

### Added
- `F1_TIMING_API=embedded` runs the data service inside the app, so one free hosting service is enough.
- Administrators can enter a race result, dismiss a race, adjust a score with a reason and close a season.
- Past seasons, database migrations, a restore script, automated behavior tests and CI.

### Changed
- The same driver may be used for more than one wildcard, as the published rules allowed.
- Both Sprint wildcards are required on a Sprint weekend. A Sprint car that stopped counts as last, as in a race.
- Players join a season with their first race pick. Someone who joined in 2026 is not penalized in 2027 until they play.
- Champion picks are hidden until they lock. A closed season cannot be changed.
- Two people may share a name. Their player numbers are shown when they do.
- Production does not start without `TURSO_DATABASE_URL`, or when version 8 wrote data after the conversion.
- Administrators can no longer set or reset a total. They add an adjustment that players can see.
- The live wind speed is converted from metres per second. A forecast no longer shows an estimated track temperature.

## 2026-06-07 — Live race widget fixes (pre-investigation)

Eight commits landed today fixing how the live widget falls back to the
last-completed session's classification when no live timing feed is
active (stale data, sort order, gap-column display, archive lookups):

- `7d20170` — fix: keep stale final classification in live widget response
- `c11c70d` — fix: load last session classification from archive when no live timing data
- `fdd8637` — fix: gap column shows WINNER only for P1 in final classification
- `9c825bc` — fix: proper final classification when no live session
- `be847db` — fix: use API's own sort order for last session, restore original columns
- `dc67796` — fix: sort by app round not filename to find most recent session
- `4e7799c` — Fix live session and picks visibility
- `2aff1d1` — Show archived qualifying timing detail

## 2026-06-07 — Live race investigation: no app-side fix needed

User reported the live race not reflecting in the app. Investigated the
full chain (`/api/live-widget` → `f1TimingApiGet` → f1-live-api). Found
the app's handling was correct throughout — `hasLiveDrivers`/
`noLiveSession`/`error` derivation, `toAbsoluteApiUrl`/
`toProxiedAudioUrl`/`normalizeTeamRadioPayload` URL-rewriting chain, and
the `/api/live/radio-audio` allowlist (`AUDIO_PATH_RE`) all already
correct for a properly-functioning upstream. The defect was entirely
upstream, in f1-live-api (see that repo's CHANGELOG v3.5 and
docs/DECISIONS.md): the classic SignalR endpoint F1 used had been
retired (hard `401`), so the API had no live data to relay no matter how
correctly the app processed it. **No app code changes were made or
required** — fix was migrating the API to SignalR Core
(f1-live-api commits `c7dbd96`/`f59e9e2`, `40ca499`/`dc47445`,
`de4b047`/`b6aeeb6`).

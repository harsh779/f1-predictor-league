# Decisions

Technical decisions for the F1 Predictor League app — what was decided,
why, what alternatives were weighed, and when. Append new entries at the
top. Established 2026-06-07.

---

## 2026-06-07 — Diagnose the API before touching the app

**Decision:** when "live race not reflecting in app" was reported, trace
the full data chain (`/api/live-widget` route → `f1TimingApiGet` helper
→ f1-live-api `/timing`+`/status`) and confirm exactly where it breaks,
*before* changing any app code.

**Reason:** the symptom (stale/missing live data) is consistent with a
fault on either side — app misreading good data, or API serving bad/no
data. Changing app code first, on a guess, risks masking the real fault
or adding code that has to be unwound once the actual cause surfaces.
Tracing first found the app's derivation logic
(`hasLiveDrivers`/`noLiveSession`/`error`, URL-rewriting chain,
`/api/live/radio-audio` allowlist) was already correct — the fault was
entirely upstream (f1-live-api was hitting a `401` from F1's retired
classic SignalR endpoint, so it had nothing live to relay).

**Alternatives considered:**
- *Patch the app's live-widget handling speculatively* — rejected; would
  not have fixed anything (the app was never the problem) and risked
  adding dead/confusing code.

**Commits:** none (investigation only — see f1-live-api CHANGELOG v3.5
and docs/DECISIONS.md for the actual fix)

---

## 2026-06-07 — Fix inside the user's own f1-live-api; reject third-party data sources

**Decision:** once the fault was isolated to F1's classic SignalR
endpoint being retired, fix it by migrating f1-live-api to F1's
replacement endpoint (SignalR Core) — not by routing the app to a
third-party live-timing API.

**Reason:** explicit project owner instruction: "API is also mine, I
want to use that and API works correctly." The user owns and controls
both repos end-to-end (no third-party dependency, no external rate
limits/ToS/availability risk), and f1-live-api already had the
infrastructure this needed (residential proxy for WAF bypass, connection
diagnostics, archive persistence) — replacing it with a third-party
source would have discarded all of that for no benefit.

**Alternatives considered:**
- *Point the app at a third-party live-timing API (e.g. OpenF1)* —
  explicitly rejected by the project owner.
- *Fix f1-live-api's connection to F1* — chosen; keeps the system
  fully first-party and reuses existing working infrastructure.

**Commits:** none in this repo (fix lives entirely in f1-live-api:
`c7dbd96`/`f59e9e2`, `40ca499`/`dc47445`, `de4b047`/`b6aeeb6`)

## 2026-12-22: Version 9 foundations

**Identify players by id and races by season and slug.** Names and round numbers changed during 2026: a race was added in October, and Google names can change at any time. Rejected: adding a year to the round label, because rounds still move.

**Derive totals from a ledger.** Stored totals could disagree with history. Rejected: keeping both and reconciling.

**Leave version 8 tables untouched.** A rollback needs no data work. Rejected: renaming or altering them.

**Never score an old 2026 race automatically.** It could change final standings after the season. An administrator decides.

**Keep the web app free of a build step.** Native modules keep deployment simple. Rejected: a framework, because the app has few screens.

## 2026-12-22: One free service for the app and its data

**Run f1-live-api inside the app's Render service.** Formula 1 refuses the previous host and its proxies, and accepts Render. Render's free hours cover one service that is always on, not two. Rejected: a paid second service, a computer at home that must stay on, another company's data, and more proxies.

**Pin f1-live-api to one commit.** A change there reaches players only through a tested release of this app. Rejected: following its main branch.

## 2026-12-22: Conversion of the live database

**Rename old tables that are in the way, never fail on them and never drop their data.** The live database held a table of release 1.0 that the app's own backup did not contain, so the first release attempt stopped. Rehearse on an exact copy of the database, not only on a backup made by the app.

**Remove the unused accounts of release 1.0.** They still had readable passwords.

## 2026-12-22: Closing 2026

**Leave round 17 out of the final table.** Its picks were found again in the log, but the old app may have lost those of other players, who would have received a penalty. The order was the same either way.

## 2026-12-22: Room for 100 viewers

**Send only what changed.** Free hosting includes 5 GB of outgoing data a month, and every viewer asks for the board every five seconds. The server remembers about a minute of boards and answers with the difference. Rejected: asking less often, because the screen would lag behind the race.

**Do not host at home.** A home computer has no such limit, but it stops after a restart until somebody signs in, and has no public address. Formula 1 accepts home connections, so one can still help in an emergency.

## 2026-12-22: Invitations, notifications, alerts and recordings

**Ask for an invitation only when a player is created.** Nobody who already plays can be locked out by a lost or changed code. Rejected: approving every person by hand.

**Check only the signature of the session for shared data.** Asking the database at every live request would use about 1 GB of the free data a month. A removed player can read the standings until the session ends, after 30 days at most.

**Web Push with keys kept in the database.** It works on Android and iPhone without an app store, and nobody has to handle keys. The keys are in the backups, which are private. Rejected: a notification company, because it would see the players.

**Phone reminders do not depend on Discord**, and each keeps its own record of what was sent.

**Alerts go to administrators, never to the league's channel.** An outage of the whole app can only be seen from outside, so GitHub looks too. Rejected: a monitoring service that needs another account.

**Record the live feed ourselves.** Formula 1's archive refuses access. Most telemetry is left out, sizes are limited and recordings stay out of backups, because outgoing data is limited.

## 2026-12-22: Watching and playing

**Anyone may watch, the invitation opens the league, and playing is confirmed.** Before, one pick made someone a player for the season, with penalties and a share in the prize. Rejected: asking only "play or watch", because strangers would still see the names of friends.

**Limit people who only watch to 100.** Free hosting stops the app for everybody when the monthly data is used up. Members are never refused.

**Without a scored race, stand last.** Scores are usually negative, so zero would lead the table.

## 2026-12-22: Live timing that keeps moving

**What went wrong in 2026.** All viewers shared 100 requests a minute and each one used 48, so the third viewer stopped the timings for everybody. The page gave up after three lost connections. Small updates erased tyres and sector times. The proxy failed on 8 December.

**Ask more often while few people watch.** Every 2 seconds up to 30 viewers. Free hosting limits the monthly data, so the pace drops with the audience. Rejected: one open stream per viewer, because uncompressed it needs more data than asking.

**Say it when timings are old.** A frozen table that looks current is worse than a message.

## 2026-12-22: Explained scores and ties

**Store the explanation with the score.** It is written in the same transaction and replaced when a result is corrected, so it always belongs to the stored points. Rejected: calculating it when somebody looks, because rules or results could have changed since.

**With equal points the most exact calls win, then the title is shared.** Exact calls are exact places and correct wildcards. The owner decided this. Before, the alphabet decided, although the winner receives money.

## 2026-12-22: Codes for a number of people

**Every code is for the number of people the administrator enters.** One shared code could be passed on without limit. Rejected: only personal codes, because the owner would have to make one for every friend. A code for one person is still possible.

**Keep a fingerprint of a removed account until the code is deleted.** Otherwise somebody who was removed could come straight back with the same link.

## 2026-12-23: Race week look

**The next race decides the colours.** The owner chose this from three drawn designs. One colour per country is written in `public/js/theme.js`, and every other colour is worked out from it and moved until text can be read. Tests check every country in light and dark, and that every circuit the data service knows has a country here. Rejected: a palette per race by hand, because 23 countries in two modes cannot be kept readable that way. A country without colours gets the plain red of the app.

**Flags are shown by colour and shape only.** Coats of arms are left out, and Saudi Arabia is plain green because its flag carries a sacred text.

**Live stays a table.** The gap on track is the height of a row, so screen readers, narrow phones and the wide view with sectors share one table. Rejected: a separate drawing of the road, which would show the same data twice.

**The shared picture is made on the phone and shows only the sharer's own result.** Nothing is uploaded, and no friend's name leaves the league.

**The season chart shows at most ten players and you**, so that a league of 100 stays readable.

## 2026-12-23: Saved first, then fresh

**Screens that only show something draw the copy on the device at once, and are drawn again only when the server's answer is different.** Measured on the live app, every screen showed grey boxes for 130 to 490 ms on a laptop, also when it had just been open, and drawing took almost none of that. The app also starts from its saved copy. Rejected: keeping answers on the server longer, because the trip itself is most of the wait.

**The picks form opens from the copy too, but does not save or submit before the server has answered.** The answer is put under what was chosen meanwhile, field by field, so neither a slow line nor a second device costs a pick. The form is not drawn again under somebody's fingers.

**Light or dark belongs to the device.** It is not stored on the server and stays after signing out.

## 2026-12-23: Fewer trips to the database

**`db.cached` remembers reads until this process writes to a table the question names** (`src/db.js`). The tables are read from the statements themselves; a statement that is not understood forgets everything. Requests that ask the database took about 270 ms from India, requests that do not about 100 ms. Every request of a signed-in person made two trips or more. It works because one process does all the writing. It is used only for what is shown; locks, scoring, submitting and jobs ask the database itself. Rejected: rules written by hand for each table, because one forgotten rule would show old picks. Rejected: a local copy of the whole database, because the free disk is empty after every restart.

After changing data by hand, for example with `scripts/restore-backup.js`, restart the service.

**The font is part of the app.** Before, the first text waited for Google's servers, which also learned about every visit.

**While somebody uses the app, the database connection stays in use** (`keepWarm` in `src/db.js`): a tiny question every three seconds, until two minutes after the last request. Measured on the live app, a request took 250 ms on an open connection and 580 ms after a pause. The database closes a connection after about five quiet seconds, Node after four. Rejected after one failed request in production on 2026-12-23: keeping a quiet connection for longer. The database closes it anyway, and a request that meets the closing fails.

## 2026-12-23: Speed limits as tests

`test/web/browser.test.js`, "speed limits": opening asks for everything once and writes nothing, other tabs are there without waiting on the first visit, nothing on the page moves by itself, and coming back keeps the place. `test/server/platform.test.js` counts trips to the database: none to open the app again, one to save or submit. They count instead of measuring time where possible, so a slow test machine does not matter.

## 2026-12-23: Player profiles

**A profile is about the player, not a new way through the app.** Predict, Live and Standings stay one tap away. The name at the top opens the profile, which also holds the settings.

**Everything on a profile comes from scored races** (`src/profile.js`). Open picks and champion picks before their lock are never part of it. A corrected result corrects the profile and its badges, because nothing extra is stored.

**Badges were tuned with pretend seasons.** The pretend players score like the real ones of 2026, about 10 to 28 points below zero per race. Over twelve seasons, between a quarter and nearly all of the players earned each badge.

**A chosen name must not look like anybody else's,** also not like somebody's from an earlier season, and is no longer replaced by Google's at the next sign-in. A number is unique, enforced by the database. Rejected: photos, because they need storage and somebody who checks them.

**Every number is tested twice.** `test/server/profile.test.js` counts all profiles again after each of the 24 races, in a different way and from the stored rows.

## 2026-12-23: Attacks as tests

`test/stress` attacks the app instead of checking it: a second calculator against thousands of random races, every request in every role with wrong content, long random sequences of a whole league's actions, a crowd at the lock, a backup restored into an empty database, and somebody who taps everything while the network fails (`monkey.test.js`, needs Chrome). `SEED=1-200` runs more. A failure prints its seed, and the seed repeats it.

**The sequences compare remembered answers with the database after every step.** This is the safety net for `db.cached`. It was tested by breaking the memory on purpose.

**The server decides which choice of a pick is the newest** (`src/changes.js`). A device sends only what was changed, with the moment of each change, and keeps it until an answer comes (`public/js/unsent.js`). Rejected on the same day, each after a review found a way to lose picks: keeping the whole set on the device, and letting the device guess what another device did. `test/stress/devices.test.js` plays random stories of two devices on a bad line; the last choice of every pick must count.

**A submission counts from the moment the button was pressed** (`predictions.chosen_at`). It always counts as a whole, and picks chosen after that moment stay as a draft over it, whichever request arrives first. Of two submissions the one pressed last counts, because a hanging request can arrive after a newer one. This happens in one transaction. Rejected after a review: letting the form wait for its drafts before it submits. A slow draft could then hold a submission until after the lock.

**A failed read is never the server's answer.** The form then stays open for choosing, sends nothing, and asks again until the server can say what it has.

**Only members choose a name, colour and number.** The answers about taken names and numbers name members.

## 2026-12-23: The page explains itself before any script runs

Google refused to show the app's name at sign-in because it could not tell from the home page what the app is for. The page only said "Loading" until its scripts had run. `public/index.html` now holds the introduction itself, with the use of Google sign-in and the privacy link. The sign-in page says the same, and a test compares them. A device with a signed-in account still sees only "Loading" (`data-known`, set in `public/js/mode.js`). Rejected: a separate page for Google, because Google should check what people see.

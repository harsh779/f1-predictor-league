# Running a season

## A normal race weekend

Nothing needs to be done. Picks lock one minute before Qualifying, or before Sprint Qualifying on a Sprint weekend.
Every six minutes the app looks for finished races without a score. It scores each one as soon as a complete and final
result exists, then posts to Discord if that is set up. Send test message in Admin shows whether Discord accepts the app's messages.

## When something needs you

Open **Admin**. Each race shows one status:

| Status | Meaning | What to do |
|---|---|---|
| Completed | Scored | Use Re-score if the stewards changed the result later |
| Pending | Finished, waiting for the next check | Wait, or press Score |
| Failed | A result was missing, incomplete or for another race. The reason is shown | The app keeps trying. If the data will not come, use Enter result, then Score |
| Skipped | Nobody submitted picks | Nothing. If you import picks later, it is scored |
| Dismissed | You decided it does not count | Nothing |
| Needs review | Not scored by the 2026 app | Score it or dismiss it |

**F1 moves the session that locks the picks, after the lock.** Picks stay locked, because everyone has seen them. If you decide to allow changes, press Open picks again in the list of rounds.

**Someone asks why they got a score.** Standings, open the player, then Why? on the round. It lists every pick with the result and the points.

**The stewards change a result later.** Press Score again. If F1's feed does not contain the change, use Enter results first.

**A new Google account has the same name as an imported player.** The person sees "waiting for approval". Compare the email
address in Admin, then approve or reject. A rejected person gets a separate new player.

**Someone has two records.** Use Merge players. It refuses if both records have a score for the same race.

**A score must be corrected by hand.** Use Adjust score. The reason is visible to players.

## Who sees what

| | Signed in | Invited (member) | Playing |
|---|---|---|---|
| Live timing, calendar, news, world championship | Yes | Yes | Yes |
| League table, names, everyone's picks | No | Yes | Yes |
| In the table, penalties, reminders, prize | No | No | Yes |

A person becomes a member with a code from **Admin, Invitations**: through its link, or by typing it. Say for how many people a new code is. It
closes by itself when they have joined, so passing it on has no effect then. Several codes can be open. Administrators with notifications on
are told about everybody who joins. Remove somebody you do not know: the place is free again, but not for the same account with the same code.
Deleting a code changes nothing for people who joined with it.

A member becomes a player with "Yes, I want to play" on the Predict screen, once per season. Nobody can leave during the season on their own. Admin can remove them.

At most 100 people can only watch, because hosting stops the app for everybody when its free data is used up. Admin, Invitations shows how many there are.
Remove some in Players to make room. Invited people always get in.

**Someone leaves, or wants their data deleted.** Admin, Players, Remove. The sign-in, email, devices and everything in the current season are
deleted. Closed seasons keep the name and scores. With an invitation the person can return as a new player. Older backups still hold the data.
On 22 December 2026 all 2026 accounts except the administrator were removed, so that 2027 starts with whoever uses the invitation.

## Notifications

Players turn them on in **More**, for each device. A reminder comes one day and one hour before the lock, only without submitted picks.

| Device | What is needed |
|---|---|
| Android | Chrome, Samsung Internet or Firefox. Installing the app is optional |
| iPhone, iPad | The installed app: Share, Add to Home Screen, then open it from there |
| Computer | Any current browser |

Send a test in **More** shows whether a device receives them. Some Android phones delay notifications to save battery: allow the browser or the app to run in the background.

## When something breaks

Administrators with notifications on get a message when a problem starts and when it is solved. Turn them on in More.
From outside, GitHub looks at the app (`.github/workflows/monitor.yml`). It is asked to every 15 minutes, but starts such runs when it has room: from 22 December 2026 to
1 January 2027 they were 3.5 to 10 hours apart. A problem the app reports itself counts at once. No answer counts only when a second machine, some minutes later, gets none
either. Then it opens an issue, with who answered, and GitHub emails the owner.
`/api/health` shows the current problems:

| Code | Meaning | What to do |
|---|---|---|
| `no answer` | Two machines got no healthy answer | Open the address yourself. The issue shows who answered. Then Render, Logs, and Billing: free hours or data may be used up |
| `live-data` | A session is on, but Formula 1 sends nothing | Wait 10 minutes: the session may be cancelled. Then see PRODUCTION.md, If Formula 1 refuses this host |
| `data-service` | The built-in F1 data service does not answer | It restarts by itself. If it stays, restart the app in Render |
| `scoring-...` | A race is not scored eight hours after its start | Admin shows the reason. Enter results if needed |
| `job-...` | A background task keeps failing | Render, Logs, search for `[JOB]` |
| `checks-stopped` | The app no longer checks itself | Restart it in Render |

## Timings stand still or lag

The Live screen explains it:

| Message | Meaning |
|---|---|
| Formula 1 has sent nothing for ... seconds | The feed is silent. The app connects again by itself after 12 seconds |
| our server is catching up | The built-in data service answered too slowly or restarted |
| Connection lost. Trying again. | This phone has no working connection |
| None, but behind the television | Formula 1's feed and the broadcast have different delays. Nothing to repair |

Render's log shows `[F1] Nothing received` each time a dead connection was replaced.

## Session recordings

The app records what Formula 1 sends in each session and keeps the newest twelve. After the first weekend, download one in Admin and run it
through the code of f1-live-api: `node tools/replay.js <file>`. It fails if any message cannot be processed.
Recordings are not part of backups.

## Close a season

1. Settle every race: score it or dismiss it.
2. Choose the two world champions in Admin and press Close season.

With equal points the most exact calls win. If that is equal too, the season is shared.
Bonuses are added once, the winner is fixed and the season moves to History.

## Start the next season

Season 2027 was started on 22 December 2026. Its grid is in `src/data/seasons/2027.json`. It follows the FIA entry list of 18 December 2026.

1. Check the grid against the newest FIA entry list. For a later year, copy the file first. Car numbers matter: they identify drivers in results.
2. Check the prize text in the same file.
3. Run `node scripts/update-careers.js 2027`, then fill in the nationality and debut of new drivers.
4. Run `npm test` and `npm run test:weekend`. A mistake in the grid stops the app from starting, with the reason.
5. Close the old season.
6. Set `F1_SEASON` to the new year in the app's settings, in the test environment first. A separate data service needs the same setting. Check the calendar and submit a pick.
7. Change `F1_SEASON` in production. No new release is needed.

Previous seasons stay in the same database. Players join a new season with their first race pick.

A season with a different number of cars needs a rule decision first: the picks for P21, P22 and the 11th team assume 22 cars.

## Backups and restore

With `TURSO_BACKUP_DATABASE_URL` set, a snapshot goes to a second database ten minutes after a change and every six hours. The newest 180
are kept. Admin can also download a full copy. Restore into an **empty** database:

```bash
TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... node scripts/restore-backup.js backup.json
```

Then restart the service on Render. It remembers what it read, and does not notice changes made by hand.

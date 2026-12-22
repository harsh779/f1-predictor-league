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

**The stewards change a result later.** Press Score again. If F1's feed does not contain the change, use Enter results first.

**A new Google account has the same name as an imported player.** The person sees "waiting for approval". Compare the email
address in Admin, then approve or reject. A rejected person gets a separate new player.

**Someone has two records.** Use Merge players. It refuses if both records have a score for the same race.

**A score must be corrected by hand.** Use Adjust score. The reason is visible to players.

## Close a season

1. Settle every race: score it or dismiss it.
2. Choose the two world champions in Admin and press Close season.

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

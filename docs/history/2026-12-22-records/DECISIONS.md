# Decisions

## 2026-12-22

Audit only, no fixes.
why: Harsh asked to see the issues, then sort them out.
rejected: fixing while auditing.

Local clones and throwaway databases only.
why: Harsh said production stays untouched until tests pass.
rejected: checking against the live app.

Root-cause repairs only.
why: Harsh set it as a rule on 2026-12-22.
rejected: symptom patches such as stubbing missing functions.

Check for a new version when the app returns from the background
why: an installed app can stay open for weeks and kept old code and an old driver list.
rejected: a timer while the app is open, because it adds requests for every player and no benefit.

Run f1-live-api on Render instead of Northflank (proposed, waits for the owner)
why: F1 accepts Render's address without a proxy, and refuses Northflank and all ten Webshare proxies.
rejected: another data API (owner wants their own), a laptop (dependency), new proxies (refused).

Run f1-live-api inside the app's Render service
why: the owner wants no cost. One always-on service fits in Render's 750 free hours, two do not, and Formula 1 accepts Render.
rejected: a paid second instance (cost), a second free service (hours run out, sleeps).

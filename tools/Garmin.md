# Run Atlas · Garmin Connect

## Turn on automatic updates

1. Sign in to the [Garmin Personal API key page](https://connect.garmin.com/app/settings/personalApiToken) with the account linked in Run Atlas. Create a key and choose its expiry.
2. In [repository secrets](https://github.com/Parity-W/YuchenWang.github.io/settings/secrets/actions/new), save the value as `GARMIN_API_KEY`. Never paste it into a file, issue, chat, or workflow input.
3. Open [Garmin running metrics](https://github.com/Parity-W/YuchenWang.github.io/actions/workflows/garmin.yml) and choose **Run workflow** on **master** for an immediate check. Otherwise the next scheduled run will pick it up. A skipped refresh step means no key was available.
4. Check [Log](https://parity-w.github.io/YuchenWang.github.io/run/index.html#log) → **Data & dates** for the counts of synced runs and available splits. A run with no changes makes no commit. To rotate a key, update the existing secret. Revoke it in Garmin Connect to stop access.

## What becomes public

The importer reads running activities from the configured Garmin account, **including private runs**. It leaves each activity’s Garmin visibility unchanged. From 31 October 2026 onward, it publishes only distance (km), pace (seconds/km) and available cadence (steps/minute) for the run and each recorded split. The page assigns numbers in order, so adding an older run or deleting a run can change its number. The split CSV contains only the split number and these same metrics.

The `run-data` branch is public. The file includes a revision number to prevent older cached responses from replacing newer ones. The numeric feed contains no dates, departure times, locations, activity IDs, names, heart rate or power. Raw FIT files and authorization tokens stay in memory during the job. Git history retains earlier versions and commit times. Publication time and ordering can give clues about when an upload happened. The original training export of 12 runs and personal bests through 30 October 2026 stays separate to avoid duplicates.

## Update behavior

- GitHub schedules a check every five minutes. Runs can queue or be delayed. A visible page checks the public file every minute and again on returning to the tab.
- Every check reconciles activity summaries, including deletions. It downloads at most 16 missing FIT files per pass. Split totals must agree with the recorded duration and distance to within 5%. If the duration agrees to within 1%, the original split distances are retained even when the activity distance has changed. The page flags differences over 10 metres and excludes discrepancies over 5% from comparisons. Unusable or incomplete files leave just the summary. A manual run or the daily retry window (00 UTC) retries missing splits.
- The analysis compares equal-length splits. It excludes any short final lap and skips runs without two comparable splits. Personal bests come from the original export.
- An invalid key, rate limit, unverified account or invalid feed stops publication and preserves the previous file. Check the Actions run if the page is stale. If GitHub disables scheduling due to inactivity, choose **Enable workflow**.

[Garmin Personal API](https://developer.garmin.com/gc-developer-program/personal/personal-api/) · [API reference](https://developer.garmin.com/gc-developer-program/personal/swagger-docs/) · [GitHub schedules](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)

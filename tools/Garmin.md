# Run Atlas · Garmin Connect

## Turn on automatic updates

1. Sign in to the [Garmin Personal API key page](https://connect.garmin.com/app/settings/personalApiToken) with the account linked in Run Atlas. Create a key and choose its expiry.
2. In [repository secrets](https://github.com/Parity-W/YuchenWang.github.io/settings/secrets/actions/new), save the value as `GARMIN_API_KEY`. Never paste it into a file, issue, chat, or workflow input.
3. Open [Garmin public runs](https://github.com/Parity-W/YuchenWang.github.io/actions/workflows/garmin.yml) and choose **Run workflow** on **master** for an immediate check. Otherwise the next scheduled run will pick it up. A skipped refresh step means no key was available.
4. Check [Log](https://parity-w.github.io/YuchenWang.github.io/run/index.html#log) → **Data & dates** for the most recent data change. A run with no changes makes no commit. To rotate a key, update the existing secret. Revoke it in Garmin Connect to stop access.

## What becomes public

The public `run-data` branch contains a filtered JSON file with activity IDs, local dates, distances, times, and supported split and running metrics. Public Git history can retain earlier versions even after a run becomes private. Do not enable sync unless you are comfortable sharing these values.

Only running activities marked public by Garmin for the configured profile from 31 October 2026 onward are eligible. The original 12 activities and recorded bests are a separate export through 30 October 2026. The original export has no reliable dates for individual runs. The cutoff avoids importing those runs a second time.

The importer omits GPS, exact start times, free text, device IDs and raw FIT files. Heart rate on new runs is off by default. To opt into publishing it, create a repository **variable** named `GARMIN_INCLUDE_HEART_RATE` with value `true`. The archived export is unchanged.

## Update behavior

- GitHub schedules a check every five minutes. Runs can queue or be delayed. The visible page checks the public feed each minute. This is post-upload sync, not live tracking.
- Each check reconciles public activity summaries and fetches up to eight missing FIT files. Extra files are picked up on later checks. Activities without usable files still appear in the log. Failed or missing files are retried on a later day.
- The comparison uses equal-length splits only. Missing fields are omitted or shown as a dash. Recorded bests stay separate from GPS totals.
- An invalid key, API rate limit or failed request stops publication and leaves the previous file intact. Check the Actions run if the page is stale. On a public repository GitHub may disable schedules after a period of inactivity. Use **Enable workflow** if needed.

[Garmin Personal API](https://developer.garmin.com/gc-developer-program/personal/personal-api/) · [API reference](https://developer.garmin.com/gc-developer-program/personal/swagger-docs/) · [GitHub schedules](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)

# Run Atlas · Garmin Connect

## Reading the dashboard

- **Home** shows running totals, training periods and a heatmap. The calendar uses Garmin's local day for each activity and Hong Kong time for today. A streak counts consecutive days ending today or yesterday. The heatmap opens on distance for the current year. Choose another calendar year or switch to running time. Each active day combines every session, including treadmill runs. Use the arrow keys to browse days and Enter to filter the run list.
- **Data** filters the log by type, distance, source and text. [Treadmill runs](https://parity-w.github.io/YuchenWang.github.io/run/#data?type=treadmill) show a highlighted icon and “Treadmill” after the date in place of the city. Distance stays in its own column. The totals and CSV cover every matching row, including rows on other pages. The chart shows up to 32 matching Garmin runs. Select **Original export** to view the 12 older spreadsheet and CSV records separately. These records may overlap the Garmin history and are excluded from the main totals. Dates you enter for them stay local and are omitted from the log CSV.
- **Data → activity** can compare the recorded laps with a constant pace or another run. The default uses the median of at least three other activity paces within ±15% of the distance. Smaller samples default to the current activity’s average. A peer needs at least two equal starting lap lengths. Cumulative gaps stop at the first unequal lap. A gap can differ from a summary calculation if Garmin revised the activity distance.
- **Analysis** ranks each run’s fastest consecutive 1, 3, 5 or 10 exact one-kilometre laps. A lap of any other length breaks the window. Follow a result to highlight its laps. A faster effort between lap markers cannot be recovered from these data. Imported personal records remain separate.
- **Verification** uses `node --test tools/test_efforts.cjs tools/test_activity.cjs` for the browser calculations. Run `python -B -m unittest discover -s tools -p 'test_garmin*.py'` with the pinned Garmin FIT SDK to check both the importer and geography rules.

## Turn on automatic updates

1. Sign in to the [Garmin Personal API key page](https://connect.garmin.com/app/settings/personalApiToken) with the account linked in Run Atlas. Create a key and choose its expiry.
2. In [repository secrets](https://github.com/Parity-W/YuchenWang.github.io/settings/secrets/actions/new), save the value as `GARMIN_API_KEY`. Never paste it into a file, issue, chat, or workflow input.
3. Open [Garmin running metrics](https://github.com/Parity-W/YuchenWang.github.io/actions/workflows/garmin.yml) and choose **Run workflow** on **master** for an immediate check. Otherwise the next scheduled run will pick it up. A skipped refresh step means no key was available.
4. Check [Data](https://parity-w.github.io/YuchenWang.github.io/run/index.html#data) → **Data & dates** for the counts of synced runs and available splits. A run with no changes makes no commit. To rotate a key, update the existing secret. Revoke it in Garmin Connect to stop access.

## What becomes public

The owner has approved calendar dates and available city names for all past and future running activities, including restricted activities. Garmin visibility stays unchanged. The public `run-data` branch contains each run's local date, running category, distance, pace, optional cadence, corresponding split measurements and a city when verified. The importer paginates across the account's history and keeps only recognized running types. It verifies the owner and filters the response before writing any data.

The importer resolves city names locally from a list of known names and selected geographic areas, including Hong Kong's district polygons. It omits unknown locations, which are common on treadmills. Choose the [Greater Bay Area](https://www.bayarea.gov.hk/en/about/overview.html) or Shanxi tab to fly between regions. The map stays on your selection until you choose the other tab, even when you return from a city log. Both layers summarize all runs with a verified city in that region, regardless of the heatmap year. The animated flight and arcs are illustrative. Select a city for its training log. Pause, replay or expand the map using its controls. Reduced-motion preferences start the map paused. The Hong Kong trails on Share are a separate planning catalog.

No activity GPS, route geometry, exact timestamps, activity IDs, athlete names, free-text locations, heart rate or power enter the synced feed. Raw FIT files and credentials stay in memory. Changes in Garmin visibility do not remove the approved fields. Revisions of the feed remain in public Git history. Links use feed order and can shift after deletions or backfills.

## Offline city lookup

The regional lookup adapts [OCHA China Subnational Administrative Boundaries](https://data.humdata.org/dataset/cod-ab-chn), version 01 (22 February 2024), under [CC BY-IGO 3.0](https://creativecommons.org/licenses/by/3.0/igo/). Run `python tools/build_cities.py chn_admin_boundaries.geojson.zip` with the [public archive](https://data.humdata.org/dataset/17a2aaa2-dea9-4a2e-8b3f-92d1bdfb850c/resource/0482e938-69db-4df9-a33d-8ad0fa7046bc/download/chn_admin_boundaries.geojson.zip) to reproduce the files. The script checks the source digest, retains city-level areas, excludes grid cells crossed by boundaries and rounds public representative points. The importer uses the offline grid when other local checks do not resolve a city. The browser receives only city names from the feed and uses fixed centers, never a coordinate from the activity.

Run `python tools/build_regions.py chn_admin_boundaries.geojson.zip` to build the Journey map layers. The silhouettes use OCHA prefectures, the Hong Kong C&SD land data from the Share guide and Natural Earth’s Macau outline.

## Update behavior

- GitHub schedules a check every five minutes. Runs can queue or be delayed. A visible page checks the public file every minute and again on returning to the tab.
- Every check reconciles activity summaries, including deletions. It downloads FIT files sequentially for new runs and missing splits, with at most 240 files and a time limit for each pass. Split totals must agree with the recorded duration and distance to within 5%. If the duration agrees to within 1%, the original split distances are retained even when the activity distance has changed. The page flags differences over 10 metres and excludes discrepancies over 5% from comparisons. Unusable or incomplete files leave just the summary. Large backlogs continue on subsequent checks. A manual run or the daily retry window (00 UTC) retries missing splits.
- The analysis compares equal-length splits. It excludes any short final lap and skips runs without two comparable splits. Personal bests come from the original export.
- An invalid key, failed search, unverified account or invalid feed stops publication. A rate limit during split retrieval stops further downloads and retains the completed summaries and splits. Check the Actions run if the page is stale. If GitHub disables scheduling due to inactivity, choose **Enable workflow**.

[Garmin Personal API](https://developer.garmin.com/gc-developer-program/personal/personal-api/) · [API reference](https://developer.garmin.com/gc-developer-program/personal/swagger-docs/) · [GitHub schedules](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)

# Run Atlas · Garmin Connect

## Choose a session

Choose **Demo** to see the public log. Bookmarks to individual activities and tabs open after you choose Demo. **Log in** links to Garmin Connect and opens a private dashboard for the latest 10 runs in your FIT or ZIP exports. Read the [personal connector guide](Atlas-Connector.md) for file limits, the optional local Personal API client and how data stays separate. Public sync and publishing below apply only to Demo.

## Reading the dashboard

- **Home** shows running totals, training periods and a heatmap. The calendar uses Garmin's local day for each activity and Hong Kong time for today. A streak counts consecutive days ending today or yesterday. The heatmap opens on distance for the current year. Choose another calendar year or switch to running time. Each active day combines every session, including treadmill runs. Use the arrow keys to browse days and Enter to filter the run list.
- **[Analysis](https://parity-w.github.io/YuchenWang.github.io/run/#analysis)** starts with **All time**. Pick **This month**, **This year** or **Custom** to change the overview, performance panels, reports and log together. Both endpoints count. Totals and average pace include treadmills. The chart shows up to 32 recent non-treadmill runs.
- **Running dynamics** shows the median of recorded run averages for cadence, step length and ground contact time. Each run has equal weight. The sample count for each metric excludes missing readings and all treadmills. [Garmin’s running dynamics guide](https://www8.garmin.com/manuals/webhelp/GUID-607F08F6-33FC-40BF-9727-84E54043D82D/EN-US/GUID-881D7B3A-94EF-4305-90F7-198760859291.html) explains the measurements.
  - **Over time** groups runs by whole-run pace. Choose **Target pace** to include runs within five seconds per kilometre of the target, including both boundaries. Select a chart point for the exact dates and sample size. **By pace** shows all six groups from slow to fast. Each group's lower boundary counts toward that group.
  - The month and year presets compare with the preceding month or year through the corresponding day, capped at its last day. A custom range compares with the immediately preceding span of equal length. All time compares the first and last periods with readings. Terrain, workout type, distance and small samples can affect the comparison.
- **Best efforts** ranks each run’s fastest consecutive 1, 3, 5 or 10 full one-kilometre laps. A lap of any other length breaks the window. Select a result to see its laps. Expand the panels below for split comparisons, cadence by split, other record distances and race estimates. Treadmills are excluded from all performance comparisons.
- **Download analysis** generates an Excel workbook with performance rankings, linked lap sheets, running form and a run log, or a two-page PDF with the training summary and pace comparison. Files are built in the browser. The date selection applies to both files. The target pace applies to running form only.
- **[Run log](https://parity-w.github.io/YuchenWang.github.io/run/#analysis?section=log)** defaults to non-treadmill runs. Choose **All types** or **[Treadmill](https://parity-w.github.io/YuchenWang.github.io/run/#analysis?type=treadmill)** to include them or see them separately. Log filters change only this table and its subtotals.
- **Activity details** show individual laps for all run types. Non-treadmill runs can be compared with a constant pace or a peer. The baseline is the median of at least three other runs within ±15% of the distance. A peer needs at least two equal starting lap lengths. Cumulative gaps stop at the first unequal lap. A gap can differ from the summary if Garmin revised the activity distance.
- **Verification** uses `node --test tools/test_efforts.cjs tools/test_activity.cjs` for the browser calculations. Run `python -B -m unittest discover -s tools -p 'test_garmin*.py'` with the pinned Garmin FIT SDK to check both the importer and geography rules.

## Turn on automatic updates

1. Sign in to the [Garmin Personal API key page](https://connect.garmin.com/app/settings/personalApiToken) with the account linked in Run Atlas. Create a key and choose its expiry.
2. In [repository secrets](https://github.com/Parity-W/YuchenWang.github.io/settings/secrets/actions/new), save the value as `GARMIN_API_KEY`. Never paste it into a file, issue, chat, or workflow input.
3. Open [Garmin running metrics](https://github.com/Parity-W/YuchenWang.github.io/actions/workflows/garmin.yml) and choose **Run workflow** on **master** for an immediate check. Otherwise the next scheduled run will pick it up. A skipped refresh step means no key was available.
4. Check [Analysis](https://parity-w.github.io/YuchenWang.github.io/run/index.html#analysis?section=log) → **About the log** for the counts of synced runs and available splits. A run with no changes makes no commit. To rotate a key, update the existing secret. Revoke it in Garmin Connect to stop access.

## What becomes public

The owner has approved calendar dates and available city names for all past and future running activities, including restricted activities. Garmin visibility stays unchanged. The public `run-data` branch contains each run's local date, running category, distance, pace, optional cadence, corresponding split measurements and a city when verified. The importer paginates across the account's history and keeps only recognized running types. It verifies the owner and filters the response before writing any data.

Version 5 also includes the approved per-run averages for step length (metres) and ground contact time (milliseconds) when Garmin reports them for non-treadmill activities. The importer omits both fields from treadmills and laps. Older grouped statistics are never assigned to individual runs.

The importer resolves city names locally from a list of known names and selected geographic areas, including Hong Kong's district polygons. It omits unknown locations, which are common on treadmills. Choose the [Greater Bay Area](https://www.bayarea.gov.hk/en/about/overview.html) or Shanxi tab to fly between regions. The map stays on your selection until you choose the other tab, even when you return from a city log. Both layers summarize all runs with a verified city in that region, regardless of the heatmap year. The animated flight and arcs are illustrative. Select a city for its training log. Pause, replay or expand the map using its controls. Reduced-motion preferences start the map paused. The Hong Kong trails on Share are a separate planning catalog.

No activity GPS, route geometry, exact timestamps, activity IDs, athlete names, free-text locations, heart rate or power enter the synced feed. Raw FIT files and credentials stay in memory. Changes in Garmin visibility do not remove the approved fields. Revisions of the feed remain in public Git history. Links use feed order and can shift after deletions or backfills.

## Offline city lookup

The regional lookup adapts [OCHA China Subnational Administrative Boundaries](https://data.humdata.org/dataset/cod-ab-chn), version 01 (22 February 2024), under [CC BY-IGO 3.0](https://creativecommons.org/licenses/by/3.0/igo/). Run `python tools/build_cities.py chn_admin_boundaries.geojson.zip` with the [public archive](https://data.humdata.org/dataset/17a2aaa2-dea9-4a2e-8b3f-92d1bdfb850c/resource/0482e938-69db-4df9-a33d-8ad0fa7046bc/download/chn_admin_boundaries.geojson.zip) to reproduce the files. The script checks the source digest, retains city-level areas, excludes grid cells crossed by boundaries and rounds public representative points. The importer uses the offline grid when other local checks do not resolve a city. The browser receives only city names from the feed and uses fixed centers, never a coordinate from the activity.

Run `python tools/build_regions.py chn_admin_boundaries.geojson.zip` to build the Journey map layers. The silhouettes use OCHA prefectures, the Hong Kong C&SD land data from the Share guide and Natural Earth’s Macau outline.

## Update behavior

- GitHub Actions checks Garmin daily at **12:00 noon Hong Kong and Beijing time** (04:00 UTC), even when your computer is off. GitHub may start the job late. Use **Run workflow** for an immediate check. A visible Demo tab checks the published file every minute and when you return to the tab.
- Every check reconciles activity summaries, including deletions. It downloads FIT files sequentially for new runs and missing splits, with at most 240 files and a time limit for each pass. Split totals must agree with the recorded duration and distance to within 5%. If the duration agrees to within 1%, the original split distances are retained even when the activity distance has changed. The page flags differences over 10 metres and excludes discrepancies over 5% from comparisons. Unusable or incomplete files leave just the summary. Daily and manual checks retry missing splits. Large backlogs rotate through batches on successive days.
- The analysis compares equal-length splits. It excludes any short final lap and skips runs without two comparable splits. Records use only the Garmin feed. Consecutive full laps can differ from manually recorded bests or timed segments that start between lap markers. No local file watcher or upload is required.
- An invalid key, failed search, unverified account or invalid feed stops publication. A rate limit during split retrieval stops further downloads and retains the completed summaries and splits. Check the Actions run if the page is stale. If GitHub disables scheduling due to inactivity, choose **Enable workflow**.

[Garmin Personal API](https://developer.garmin.com/gc-developer-program/personal/personal-api/) · [API reference](https://developer.garmin.com/gc-developer-program/personal/swagger-docs/) · [GitHub schedules](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)

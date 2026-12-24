# Run Atlas · Personal connector

[Open Run Atlas](https://parity-w.github.io/YuchenWang.github.io/run/) · [Personal connector](atlas_personal.py) · [FIT reader](../run/fit-import.js) · [MIT license for the plug-in](License-Atlas-Connector.txt)

Run Atlas turns a month of Garmin runs into a training calendar, a split log, best efforts and a comparison of running dynamics at similar paces. The connector keeps your personal session on your computer. This is an independent project with no Garmin affiliation.

## Open your runs in the browser

1. Choose [Log in](https://parity-w.github.io/YuchenWang.github.io/run/index.html#login). Sign in on [Garmin Connect](https://connect.garmin.com/app/activities) itself.
2. Open a run and choose **Export Original** from its settings. See [Garmin’s export instructions](https://support.garmin.com/en-US/?faq=W1TvTPW8JZ6LfJSfK512Q8).
3. Select or drop one or more FIT files or their ZIP archives. The progress bar counts completed files. For ZIP compatibility issues, extract the FIT files first.
4. Choose **End session** when you finish. Reloading the page also clears the in-memory dashboard. Any files you downloaded remain on your device.

The browser accepts up to 100 activities, 24 MiB per file and 128 MiB in total, with limits on expanded archives. It reads supported running sessions and laps. It ignores GPS and heart rate. The activity’s local date comes from the FIT offset when available and otherwise uses your device's time zone. Duplicate start times count once. Missing measurements stay blank. The browser loads ordinary website assets from GitHub Pages and never uploads the files or writes an activity feed.

## Run the connector on your computer

For individual, noncommercial use with **your own account**, the connector can retrieve your recent runs directly from Garmin. See [Garmin’s Personal API FAQ](https://developer.garmin.com/gc-developer-program/personal/personal-faq/). Customer account integrations require a separate [Garmin developer application](https://developer.garmin.com/gc-developer-program/). Never give a personal key to another person, a website, a chat or an issue tracker.

Use a recent Python 3 installation (3.9 or newer). To get the app and its local dependencies without downloading the rest of the site, run these commands in a terminal with Git installed.

```sh
git clone --depth 1 --filter=blob:none --sparse https://github.com/Parity-W/YuchenWang.github.io.git Run-Atlas
cd Run-Atlas
git sparse-checkout set run tools
```

For full split analysis install the optional [Garmin FIT SDK](https://github.com/garmin/fit-python-sdk) in your environment. The connector can also run with summaries only.

```sh
python -m pip install garmin-fit-sdk==21.223.0
python -B tools/atlas_personal.py
```

On Windows, you can also open [Run-Atlas-Personal.cmd](Run-Atlas-Personal.cmd) in the tools folder. It uses the project's Python virtual environment if present.

1. Create a key in your own [Garmin account settings](https://connect.garmin.com/app/settings/personalApiToken). Use it only if you agree to Garmin's terms.
2. Enter it at the hidden terminal prompt. Keep the terminal open while the local dashboard loads. The progress bar counts runs as the connector processes them.
3. Choose **End session**, then close the terminal or press Ctrl+C. Start the connector again for a fresh session. Revoke a lost key in Garmin Connect.

### What travels where

The Python client sends the key to Garmin over HTTPS and exchanges it for a short-lived access token. It requests a rolling month through today's local date. For example, on 24 December it includes 25 November through 24 December. It checks dates again before requesting any original files. Only running sessions count. Treadmills contribute to totals and stay out of performance comparisons.

The private dashboard opens at a temporary address on 127.0.0.1. A single-use session identifier authorizes the local browser to read progress and a filtered summary. This identifier expires if unused for two minutes. The server can continue serving local map files for twenty minutes after the last request. Closing the terminal stops it. The local connector sends no personal feed to the public demo and makes no repository changes. City lookup uses local geographic data. No keys, original activities, GPS tracks, heart rate or account identifiers enter the browser feed.

Split coverage depends on available files and Garmin limits. If requests are throttled, some runs may show summaries only. The public **Demo** uses a separate published training log. A private session cannot update it.

## For contributors

Run the connector tests from the repository root with Python and a recent Node.js (22.15 or newer). Tests use synthetic activities and mocked API calls.

```sh
python -B -m unittest discover -s tools -p "test_atlas_personal.py"
node --test tools/test_fit.cjs
```

The [MIT license](License-Atlas-Connector.txt) covers only the new plug-in files listed below. The dashboard, existing Garmin import code, geographic datasets, Garmin services and third-party dependencies are outside this grant.

- [Local connector](atlas_personal.py) and [Windows launcher](Run-Atlas-Personal.cmd)
- [Browser FIT and ZIP reader](../run/fit-import.js)
- [Connector tests](test_atlas_personal.py), [FIT tests](test_fit.cjs) and this guide

The local connector uses the existing [Garmin client](garmin_sync.py) and [city lookup](garmin_geo.py) from this checkout. For a standalone browser integration, the FIT reader exposes `readGarminFiles(files, {start, end}, progress, signal)`. Supply inclusive ISO dates. The result contains a version 5 feed and counts of skipped, duplicate and out-of-range activities.

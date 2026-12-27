"""Publish running metrics and authorized calendar dates and cities. No tracks."""
import datetime as dt
import io
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from bisect import bisect_right
from pathlib import Path

import garmin_geo as geo

BASE = "https://personal.connectapi.garmin.com"
OWNER = "683bf147-a2ac-4b39-a819-261ced008c27"
START = "1970-01-01"  # Reject invalid local dates, including placeholder years.
RUN_TYPES = {"running", "trail_running", "treadmill_running", "track_running",
             "indoor_running", "ultra_run", "virtual_run", "street_running",
             "obstacle_run", "ultra_running"}
SPORT = {"treadmill_running": "treadmill", "trail_running": "trail", "track_running": "track",
         "indoor_running": "indoor", "virtual_run": "virtual"}
SPORTS = frozenset(SPORT.values()) | {"run"}
MAX_FILES = 240
MAX_BYTES = 24 * 1024 * 1024
VERSION = 5
CACHE_VERSIONS = (2, 3, 4, VERSION)
# Only the old v4 aggregate cache uses pace bins and a minimum group size.
FORM_PACES = (240, 270, 300, 330, 360)
FORM_MINIMUM = 5
# Garmin summary field, divisor, public lower and upper limits, decimal places.
FORM_METRICS = {
    "gct": ("avgGroundContactTime", 1, 50, 600, 1),  # ms
    "stride": ("avgStrideLength", 100, 0.2, 3, 3),  # cm to m per step
}


class SyncError(Exception):
    pass


class RateLimit(SyncError):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    # Never forward an Authorization header to a download redirect.
    def redirect_request(self, *args):
        return None


def request(path, auth, method="GET", *, timeout=35):
    opener = urllib.request.build_opener(NoRedirect)
    req = urllib.request.Request(BASE + path, headers={"Authorization": auth}, method=method)
    try:
        with opener.open(req, timeout=timeout) as response:
            data = response.read(MAX_BYTES + 1)
            if len(data) > MAX_BYTES:
                raise ValueError("Response too large")
            return data
    except urllib.error.HTTPError as error:
        if error.code in (401, 403):
            raise SyncError("Garmin denied access. Check the Personal API key and its expiry.") from None
        if error.code == 429:
            raise RateLimit("Garmin rate limit reached. Keeping the last good feed.") from None
        raise


def authorize(key, *, timeout=35):
    raw = request("/personalapitoken-service/personal-api/personal-api-key/token",
                  "ApiKey " + key, "POST", timeout=timeout).decode().strip()
    if raw.startswith(('"', '{')):
        parsed = json.loads(raw)
        raw = parsed if isinstance(parsed, str) else parsed.get("access_token") or parsed.get("accessToken")
    if not raw or not re.fullmatch(r"[\w.~-]+", raw):
        raise SyncError("Unexpected Garmin token format.")
    return "Bearer " + raw


def search(auth):
    # Include all activity types and all dates. Apply the running allowlist locally
    # so Garmin's search grouping cannot exclude treadmill or other subtypes.
    seen = set()
    for offset in range(0, 10000, 99):
        params = dict(start=offset, limit=99, sortOrder="desc")
        query = urllib.parse.urlencode(params)
        batch = json.loads(request("/activitylist-service/activities/search/activities?" + query, auth))
        if not isinstance(batch, list):
            raise SyncError("Unexpected Garmin search response.")
        for row in batch:
            uid = str(row["activityId"])
            if not uid.isdecimal() or uid in seen:
                raise SyncError("Invalid or repeated activity ID. Retry on the next check.")
            seen.add(uid)
            yield row
        if len(batch) < 99:
            return
    raise SyncError("Pagination limit reached. Refusing a partial update.")


def number(value, zero=False):
    if type(value) not in (float, int) or not math.isfinite(value):
        return None
    return value if 0 < value < 10**8 or (zero and value == 0) else None


def metrics(meters, seconds, cadence):
    """Core measurements allowed on both runs and laps."""
    if not number(meters) or not number(seconds) or meters < 1 or seconds < 1:
        return None
    result = {"dist": round(meters / 1000, 5), "pace": round(seconds * 1000 / meters, 3)}
    if number(cadence) and cadence <= 350:
        result["cad"] = round(cadence, 2)
    return result


def add_form(run, row):
    """Publish only approved averages from non-treadmill activity summaries."""
    if run["sport"] == "treadmill":
        return
    for key, (field, divisor, low, high, decimals) in FORM_METRICS.items():
        raw = row.get(field)
        if type(raw) in (int, float) and low * divisor <= raw <= high * divisor:
            run[key] = round(raw / divisor, decimals)


def valid_form_value(key, value):
    _, _, low, high, decimals = FORM_METRICS[key]
    return (type(value) in (int, float) and low <= value <= high and
            round(value, decimals) == value)


def validate_legacy_form(groups, activities):
    """Accept the previous v4 aggregates for migration, never copy them to v5."""
    error = "Invalid running form aggregates."
    if (not isinstance(groups, list) or len(groups) != len(FORM_PACES) + 2 or
            not groups[0]):
        raise SyncError(error)
    eligible = [0] * len(groups)
    for run in activities:
        if run["sport"] != "treadmill":
            eligible[0] += 1
            eligible[1 + bisect_right(FORM_PACES, run["pace"])] += 1
    for group, limit in zip(groups, eligible):
        if not isinstance(group, dict) or group.keys() - FORM_METRICS.keys():
            raise SyncError(error)
        for key, pair in group.items():
            if not isinstance(pair, list) or len(pair) != 2:
                raise SyncError(error)
            count, value = pair
            if (type(count) is not int or not FORM_MINIMUM <= count <= limit or
                    not valid_form_value(key, value)):
                raise SyncError(error)
    for key in FORM_METRICS:
        total = groups[0][key][0] if key in groups[0] else 0
        shown = sum(group[key][0] for group in groups[1:] if key in group)
        # A missing bin can contain at most four usable readings for this metric.
        hidden = sum(min(limit, FORM_MINIMUM - 1)
                     for group, limit in zip(groups[1:], eligible[1:]) if key not in group)
        if not shown <= total <= shown + hidden:
            raise SyncError(error)


def extract_laps(raw):
    from garmin_fit_sdk import Decoder, Stream
    if raw.startswith(b"PK"):
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            files = [f for f in archive.infolist() if f.filename.lower().endswith(".fit")]
            if len(files) != 1 or files[0].file_size > MAX_BYTES:
                return []
            with archive.open(files[0]) as fit:
                raw = fit.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES or raw[8:12] != b".FIT":
        return []
    messages, errors = Decoder(Stream.from_byte_array(bytearray(raw))).read()
    if errors:
        return []
    laps = []
    for item in messages.get("lap_mesgs", []):
        # FIT reports running cadence in cycles/minute. Garmin activity summaries use steps/minute.
        rpm = number(item.get("avg_cadence")) or number(item.get("avg_running_cadence"))
        fraction = number(item.get("avg_fractional_cadence")) or 0
        lap = metrics(item.get("total_distance"), item.get("total_timer_time"),
                      2 * (rpm + fraction) if rpm else None)
        if lap:
            laps.append(lap)
    return laps


def download(activity, auth):
    try:
        return extract_laps(request("/download-service/files/activity/" + activity, auth))
    except SyncError:
        raise
    except urllib.error.HTTPError as error:
        print(f"Activity file unavailable (HTTP {error.code}).")
        return []
    except (urllib.error.URLError, OSError, ValueError, zipfile.BadZipFile, KeyError, IndexError):
        return []


def validate(feed):
    """Reject extra fields even if injected by the cache or a future parser change."""
    def check(entry, kind):
        if not isinstance(entry, dict):
            raise SyncError("Invalid measurement.")
        allowed = {"dist", "pace", "cad"} | ({"laps"} if kind == "run" else set())
        if kind == "run" and feed["version"] >= 4:
            allowed.add("sport")
            if not isinstance(entry.get("sport"), str) or entry["sport"] not in SPORTS:
                raise SyncError("Invalid run type.")
            if feed["version"] == 5 and entry["sport"] != "treadmill":
                allowed.update(FORM_METRICS)
                for key in FORM_METRICS:
                    if key in entry and not valid_form_value(key, entry[key]):
                        raise SyncError("Invalid running form average.")
        if kind == "run" and feed["version"] >= 3:
            allowed.update(("date", "city"))
            if feed["version"] == 5 or "date" in entry or "city" in entry:
                try:
                    date = dt.date.fromisoformat(entry["date"]).isoformat()
                    if date != entry["date"] or date < START:
                        raise ValueError
                except (KeyError, TypeError, ValueError):
                    raise SyncError("Invalid public date.") from None
                if "city" in entry and (not isinstance(entry["city"], str) or entry["city"] not in geo.CITIES):
                    raise SyncError("Invalid city.")
        if (entry.keys() - allowed or not number(entry.get("dist")) or
                not number(entry.get("pace")) or
                ("cad" in entry and (not number(entry["cad"]) or entry["cad"] > 350))):
            raise SyncError("Unexpected data in the metrics feed.")
    if (not isinstance(feed, dict) or set(feed) - {"version", "revision", "activities", "form"} or
            type(feed.get("revision", 0)) is not int or not 0 <= feed.get("revision", 0) < 10**9 or
            type(feed.get("version")) is not int or feed["version"] not in CACHE_VERSIONS or
            not isinstance(feed.get("activities"), list)):
        raise SyncError("Invalid feed structure.")
    for run in feed["activities"]:
        check(run, "run")
        if not isinstance(run.get("laps"), list):
            raise SyncError("Invalid splits.")
        for lap in run["laps"]:
            check(lap, "split")
    if "form" in feed:
        if feed["version"] != 4:
            raise SyncError("Unexpected running form aggregates.")
        validate_legacy_form(feed["form"], feed["activities"])


def compatible(summary, laps):
    # Garmin may revise the activity distance without rewriting recorded FIT laps.
    # Keep the original metrics if the laps cover the same timer interval.
    distance = sum(lap["dist"] for lap in laps)
    duration = sum(lap["dist"] * lap["pace"] for lap in laps)
    time_error = abs(duration / (summary["pace"] * summary["dist"]) - 1)
    distance_error = abs(distance / summary["dist"] - 1)
    return time_error <= .01 or (time_error <= .05 and distance_error <= .05)


def build(rows, previous, fetch_laps, retry=False):
    from collections import Counter
    # The Garmin identifier is used only in memory for retrieval and duplicate checks.
    # The cache key is a tuple of already-published statistics, not a persistent account ID.
    def key(run):
        return run["dist"], run["pace"], run.get("cad")

    candidates = []
    seen = set()
    for row in rows:
        owner = row.get("ownerDisplayName")
        if not owner or owner != OWNER:
            raise SyncError("The Garmin owner could not be verified. Feed unchanged.")
        kind = (row.get("activityType") or {}).get("typeKey")
        if kind not in RUN_TYPES:
            continue
        local_day = dt.date.fromisoformat(row["startTimeLocal"][:10]).isoformat()
        if local_day < START:
            continue
        uid = str(row["activityId"])
        if not re.fullmatch(r"[0-9]{1,22}", uid) or uid in seen:
            raise SyncError("Invalid or repeated Garmin activity.")
        seen.add(uid)
        summary = metrics(row.get("distance"), row.get("duration"),
                          row.get("averageRunningCadenceInStepsPerMinute"))
        if summary:
            summary["sport"] = SPORT.get(kind, "run")
            # The owner has opted in to local days and city names for all runs,
            # including restricted workouts. Never copy the rest of a summary.
            summary["date"] = local_day
            city = geo.city(row, approved=True)
            if city:
                summary["city"] = city
            add_form(summary, row)
            candidates.append((uid, summary))

    previous_runs = []
    revision = 0
    if previous.get("version") in CACHE_VERSIONS:
        validate(previous)
        previous_runs = previous["activities"]
        revision = previous.get("revision", 0)
    counts = Counter(key(run) for _, run in candidates)
    old_counts = Counter(map(key, previous_runs))
    cached = {key(run): run for run in previous_runs
              if old_counts[key(run)] == counts[key(run)] == 1}

    missing, retry_keys = [], []
    backlog = sum(not r["laps"] for r in previous_runs) > 4
    for uid, summary in candidates:
        old = cached.get(key(summary))
        if not old:
            missing.append(uid)
        elif (retry or backlog) and not old["laps"]:
            retry_keys.append(uid)
    if retry_keys:
        # Advance one batch per day, even when the job starts at the same time.
        offset = (dt.datetime.now(dt.timezone.utc).toordinal() * MAX_FILES) % len(retry_keys)
        retry_keys = retry_keys[offset:] + retry_keys[:offset]
    batch = set((missing + retry_keys)[:MAX_FILES])
    activities = []
    for uid, summary in candidates:
        old = cached.get(key(summary), {})
        laps = old.get("laps", [])
        if uid in batch:
            try:
                new_laps = fetch_laps(uid)
            except RateLimit:
                # Search already completed. Preserve every summary and any successful
                # split downloads and leave the rest for a subsequent scheduled pass.
                batch.clear()
                print("Split downloads paused for rate limiting.")
                new_laps = []
            if new_laps and compatible(summary, new_laps):
                laps = new_laps
            elif new_laps:
                print("Split coverage differs from summary.")
        activities.append({**summary, "laps": laps})
    unchanged = previous.get("version") == VERSION and previous_runs == activities
    feed = {"version": VERSION, "revision": revision if revision and unchanged else revision + 1,
            "activities": activities}
    validate(feed)
    return feed


def visibility_coverage(rows):
    """Report only totals. Never log individual responses or privacy labels."""
    counts = {"public": 0, "restricted": 0, "unknown": 0}
    for row in rows:
        if geo.public(row):
            counts["public"] += 1
        elif geo.restricted(row):
            counts["restricted"] += 1
        else:
            counts["unknown"] += 1
    return counts


def paced_downloads(auth):
    # Bound work below the six-minute Actions timeout. Never run parallel downloads.
    deadline = time.monotonic() + 255
    next_request = 0

    def fetch(uid):
        nonlocal next_request
        if time.monotonic() > deadline:
            return []
        time.sleep(max(0, next_request - time.monotonic()))
        next_request = time.monotonic() + 0.8
        return download(uid, auth)
    return fetch


def main():
    feed = Path(sys.argv[1])
    previous = json.loads(feed.read_text("utf8"))
    key = os.environ.get("GARMIN_API_KEY", "").strip()
    if not key:
        print("Waiting for the GARMIN_API_KEY repository secret.")
        return
    auth = authorize(key)
    rows = [row for row in search(auth)
            if (row.get("activityType") or {}).get("typeKey") in RUN_TYPES]
    # Retry missing splits on each daily or manual check, even if Actions starts late.
    result = build(rows, previous, paced_downloads(auth), retry=True)
    counts = visibility_coverage(rows)
    print("Garmin visibility: {public} public, {restricted} restricted, {unknown} unknown.".format(**counts))
    if result != previous:
        feed.write_text(json.dumps(result, separators=(",", ":"), allow_nan=False)+"\n", "utf8")
        print("Running metrics updated.")
    else:
        print("Running metrics unchanged.")
    count_dates = sum("date" in row for row in result["activities"])
    count_city = sum("city" in row for row in result["activities"])
    print(f"Approved dates: {count_dates}, city labels: {count_city}. GPS excluded.")
    count_treadmill = sum(row["sport"] == "treadmill" for row in result["activities"])
    count_laps = sum(bool(row["laps"]) for row in result["activities"])
    print(f"Run coverage: {len(result['activities'])} runs, {count_treadmill} treadmill, {count_laps} with splits.")
    count_gct = sum("gct" in row for row in result["activities"])
    count_stride = sum("stride" in row for row in result["activities"])
    print(f"Non-treadmill averages: {count_gct} ground contact, {count_stride} step length.")
    if not result["activities"]:
        print("No eligible running summaries.")
    elif any(not r["laps"] for r in result["activities"]):
        print("Some summaries do not have usable splits.")


if __name__ == "__main__":
    try:
        main()
    except SyncError as error:
        sys.exit(str(error))
    except Exception:
        # Never write a response body, request headers or activity export to CI logs.
        sys.exit("Garmin request or data validation failed. Previous data preserved.")

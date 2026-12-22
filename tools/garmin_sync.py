"""Publish running metrics and authorized calendar dates and cities. No tracks."""
import datetime as dt
import io
import json
import math
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

import garmin_geo as geo

BASE = "https://personal.connectapi.garmin.com"
OWNER = "683bf147-a2ac-4b39-a819-261ced008c27"
START = "2026-10-31"  # First day after the bundled training snapshot.
RUN_TYPES = {"running", "trail_running", "treadmill_running", "track_running",
             "indoor_running", "ultra_run", "virtual_run", "street_running",
             "obstacle_run", "ultra_running"}
MAX_FILES = 16
MAX_BYTES = 24 * 1024 * 1024


class SyncError(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    # Never forward an Authorization header to a download redirect.
    def redirect_request(self, *args):
        return None


def request(path, auth, method="GET"):
    opener = urllib.request.build_opener(NoRedirect)
    req = urllib.request.Request(BASE + path, headers={"Authorization": auth}, method=method)
    try:
        with opener.open(req, timeout=35) as response:
            data = response.read(MAX_BYTES + 1)
            if len(data) > MAX_BYTES:
                raise ValueError("Response too large")
            return data
    except urllib.error.HTTPError as error:
        if error.code in (401, 403):
            raise SyncError("Garmin denied access. Check the Personal API key and its expiry.") from None
        if error.code == 429:
            raise SyncError("Garmin rate limit reached. Keep the last good feed.") from None
        raise


def authorize(key):
    raw = request("/personalapitoken-service/personal-api/personal-api-key/token",
                  "ApiKey " + key, "POST").decode().strip()
    if raw.startswith(('"', '{')):
        parsed = json.loads(raw)
        raw = parsed if isinstance(parsed, str) else parsed.get("access_token") or parsed.get("accessToken")
    if not raw or not re.fullmatch(r"[\w.~-]+", raw):
        raise SyncError("Unexpected Garmin token format.")
    return "Bearer " + raw


def search(auth, full_history=False):
    # Reconcile the entire window, including changes and deletions.
    seen = set()
    for offset in range(0, 10000, 99):
        params = dict(start=offset, limit=99, sortOrder="desc")
        if not full_history:
            params.update(startDate=START, activityType="running")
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
    """The only conversion from Garmin readings to public measurements."""
    if not number(meters) or not number(seconds) or meters < 1 or seconds < 1:
        return None
    result = {"dist": round(meters / 1000, 5), "pace": round(seconds * 1000 / meters, 3)}
    if number(cadence) and cadence <= 350:
        result["cad"] = round(cadence, 2)
    return result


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
        if kind == "run" and feed["version"] == 3:
            allowed.update(("date", "city"))
            if "date" in entry or "city" in entry:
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
    if (not isinstance(feed, dict) or set(feed) - {"version", "revision", "activities"} or
            type(feed.get("revision", 0)) is not int or not 0 <= feed.get("revision", 0) < 10**9 or
            feed.get("version") not in (2, 3) or not isinstance(feed.get("activities"), list)):
        raise SyncError("Invalid feed structure.")
    for run in feed["activities"]:
        check(run, "run")
        if not isinstance(run.get("laps"), list):
            raise SyncError("Invalid splits.")
        for lap in run["laps"]:
            check(lap, "split")


def compatible(summary, laps):
    # Garmin may revise the activity distance without rewriting recorded FIT laps.
    # Keep the original metrics if the laps cover the same timer interval.
    distance = sum(lap["dist"] for lap in laps)
    duration = sum(lap["dist"] * lap["pace"] for lap in laps)
    time_error = abs(duration / (summary["pace"] * summary["dist"]) - 1)
    distance_error = abs(distance / summary["dist"] - 1)
    return time_error <= .01 or (time_error <= .05 and distance_error <= .05)


# Frozen measurement triples from the 59 already published summaries in revision 3.
# This is not a moving window. Never authorize a new private run by its position.
APPROVED = frozenset(tuple(v) for v in json.loads(
    Path(__file__).with_name("garmin_approved.json").read_text("utf8")))
APPROVED_THROUGH = "2026-12-22"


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
        if (row.get("activityType") or {}).get("typeKey") not in RUN_TYPES:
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
            candidates.append((uid, summary, row, local_day))

    previous_runs = []
    if previous.get("version") in (2, 3):
        validate(previous)
        previous_runs = previous["activities"]
    counts = Counter(key(run) for _, run, _, _ in candidates)
    old_counts = Counter(map(key, previous_runs))
    cached = {key(run): run for run in previous_runs
              if old_counts[key(run)] == counts[key(run)] == 1}

    # Only the approved numeric snapshot can bootstrap restricted dates. Then
    # require the same previously published date. Drop ambiguous or deleted runs.
    initial = (previous.get("version") == 2 and previous.get("revision") == 3
               and len(previous_runs) == len(APPROVED) and set(old_counts) == APPROVED)
    missing, retry_keys = [], []
    for uid, summary, row, local_day in candidates:
        signature = key(summary)
        old = cached.get(signature)
        approved = (old is not None and signature in APPROVED and local_day <= APPROVED_THROUGH
                    and (initial or old.get("date") == local_day))
        if geo.public(row) or (approved and geo.restricted(row)):
            summary["date"] = local_day
            city = geo.city(row, approved=approved)
            if city:
                summary["city"] = city
        if not old:
            missing.append(uid)
        elif retry and not old["laps"]:
            retry_keys.append(uid)
    if retry_keys:
        offset = (int(dt.datetime.now(dt.timezone.utc).timestamp()) // 300 * MAX_FILES) % len(retry_keys)
        retry_keys = retry_keys[offset:] + retry_keys[:offset]
    batch = set((missing + retry_keys)[:MAX_FILES])
    activities = []
    for uid, summary, _, _ in candidates:
        old = cached.get(key(summary), {})
        laps = old.get("laps", [])
        if uid in batch:
            new_laps = fetch_laps(uid)
            if new_laps and compatible(summary, new_laps):
                laps = new_laps
            elif new_laps:
                print("Split coverage differs from summary.")
        activities.append({**summary, "laps": laps})
    version = 3 if any("date" in entry for entry in activities) else 2
    unchanged = previous.get("version") == version and previous_runs == activities
    revision = previous.get("revision", 0) if previous.get("version") in (2, 3) else 0
    feed = {"version": version, "revision": revision if revision and unchanged else revision + 1,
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


def inventory(rows):
    """Only aggregate counts for eligible types. No dates, IDs, names or locations."""
    types = {"runs": 0, "treadmill": 0, "before_snapshot": 0, "no_metrics": 0, "other_running": 0}
    for row in rows:
        if row.get("ownerDisplayName") != OWNER:
            raise SyncError("The Garmin owner could not be verified. Feed unchanged.")
        activity_type = row.get("activityType") or {}
        kind = activity_type.get("typeKey")
        if kind not in RUN_TYPES:
            if activity_type.get("parentTypeId") == 1 or "running" in str(kind):
                types["other_running"] += 1
            continue
        types["runs"] += 1
        types["treadmill"] += int(kind == "treadmill_running")
        types["before_snapshot"] += int(row["startTimeLocal"][:10] < START)
        types["no_metrics"] += int(not metrics(row.get("distance"), row.get("duration"), None))
    return types


def main():
    feed = Path(sys.argv[1])
    previous = json.loads(feed.read_text("utf8"))
    key = os.environ.get("GARMIN_API_KEY", "").strip()
    if not key:
        print("Waiting for the GARMIN_API_KEY repository secret.")
        return
    auth = authorize(key)
    now = dt.datetime.now(dt.timezone.utc)
    retry = os.environ.get("GITHUB_EVENT_NAME") != "schedule" or now.hour == 0
    if os.environ.get("GITHUB_EVENT_NAME") == "push":
        totals = inventory(search(auth, full_history=True))
        print("Run inventory: {runs} total, {treadmill} treadmill, {before_snapshot} before cutoff, "
              "{no_metrics} without metrics, {other_running} unclassified.".format(**totals))
    rows = list(search(auth))
    result = build(rows, previous, lambda uid: download(uid, auth), retry=retry)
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

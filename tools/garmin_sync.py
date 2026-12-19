"""Publish only distance, pace, cadence and their splits from the Garmin Personal API."""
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


def search(auth):
    # Reconcile the entire window, including changes and deletions.
    seen = set()
    for offset in range(0, 10000, 99):
        query = urllib.parse.urlencode(dict(start=offset, limit=99, startDate=START,
                                            activityType="running", sortOrder="desc"))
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
        raw = request("/download-service/files/activity/" + activity, auth)
        laps = extract_laps(raw)
        if not laps:
            print("No decodable FIT laps.")
        return laps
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
        if (entry.keys() - allowed or not number(entry.get("dist")) or
                not number(entry.get("pace")) or
                ("cad" in entry and (not number(entry["cad"]) or entry["cad"] > 350))):
            raise SyncError("Unexpected data in the metrics feed.")
    if (not isinstance(feed, dict) or set(feed) != {"version", "activities"} or
            feed["version"] != 2 or not isinstance(feed["activities"], list)):
        raise SyncError("Invalid feed structure.")
    for run in feed["activities"]:
        check(run, "run")
        if not isinstance(run.get("laps"), list):
            raise SyncError("Invalid splits.")
        for lap in run["laps"]:
            check(lap, "split")


def compatible(summary, laps):
    # Use seconds internally to verify that the splits cover the recorded activity.
    distance = sum(l["dist"] for l in laps)
    duration = sum(l["dist"] * l["pace"] for l in laps)
    return (abs(distance - summary["dist"]) <= .05 * summary["dist"] and
            abs(duration / (summary["pace"] * summary["dist"]) - 1) <= .05)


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
        if dt.date.fromisoformat(row["startTimeLocal"][:10]).isoformat() < START:
            continue
        uid = str(row["activityId"])
        if not re.fullmatch(r"[0-9]{1,22}", uid) or uid in seen:
            raise SyncError("Invalid or repeated Garmin activity.")
        seen.add(uid)
        summary = metrics(row.get("distance"), row.get("duration"),
                          row.get("averageRunningCadenceInStepsPerMinute"))
        if summary:
            candidates.append((uid, summary))

    previous_runs = []
    if previous.get("version") == 2:
        validate(previous)
        previous_runs = previous["activities"]
    counts = Counter(key(run) for _, run in candidates)
    old_counts = Counter(map(key, previous_runs))
    cached = {key(run): run["laps"] for run in previous_runs
              if old_counts[key(run)] == counts[key(run)] == 1}
    # Give new runs priority and rotate through older incomplete entries on retries.
    retry_keys = [uid for uid, s in candidates if cached.get(key(s)) == []]
    if retry_keys and retry:
        offset = (int(dt.datetime.now(dt.timezone.utc).timestamp()) // 300 * MAX_FILES) % len(retry_keys)
        retry_keys = retry_keys[offset:] + retry_keys[:offset]
    pending = [uid for uid, s in candidates if key(s) not in cached]
    batch = set((pending + (retry_keys if retry else []))[:MAX_FILES])
    activities = []
    for uid, summary in candidates:
        laps = cached.get(key(summary))
        # Distinct runs with identical summaries cannot safely share laps.
        if uid in batch:
            laps = fetch_laps(uid)
            if laps and not compatible(summary, laps):
                print("Split coverage differs from summary.")
                laps = []
        activities.append({**summary, "laps": laps or []})
    feed = {"version": 2, "activities": activities}
    validate(feed)
    return feed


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
    result = build(search(auth), previous, lambda uid: download(uid, auth), retry=retry)
    if result != previous:
        feed.write_text(json.dumps(result, separators=(",", ":"), allow_nan=False)+"\n", "utf8")
        print("Running metrics updated.")
    else:
        print("Running metrics unchanged.")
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

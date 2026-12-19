"""Generate a public, allowlisted Run Atlas feed from the Garmin Personal API."""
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
    # Reconcile the entire window, including removals and privacy changes.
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
    laps, cumulative = [], 0
    for item in messages.get("lap_mesgs", []):
        distance = number(item.get("total_distance"))
        duration = number(item.get("total_timer_time"))
        if not distance or not duration:
            continue
        cumulative += duration
        lap = dict(lap=len(laps)+1, dist=round(distance / 1000, 5), time=round(duration, 3),
                   cum=round(cumulative, 3), pace=round(1000 * duration / distance, 3),
                   kmh=round(3.6 * distance / duration, 3))
        if lap["dist"] <= 0 or lap["time"] <= 0:
            return []
        for dest, src, scale in (
            ("hr", "avg_heart_rate", 1), ("hrmax", "max_heart_rate", 1),
            ("power", "avg_power", 1), ("asc", "total_ascent", 1),
            ("cal", "total_calories", 1), ("gct", "avg_stance_time", 1),
            ("stride", "avg_step_length", .001), ("vo", "avg_vertical_oscillation", .1),
            ("vr", "avg_vertical_ratio", 1)
        ):
            value = number(item.get(src), zero=dest in ("asc", "cal"))
            if value is not None:
                lap[dest] = round(value * scale, 3)
        for prefix, dest in (("avg", "cad"), ("max", "cadmax")):
            rpm = number(item.get(prefix + "_cadence")) or number(item.get(prefix + "_running_cadence"))
            if rpm:
                fraction = number(item.get(prefix + "_fractional_cadence")) or 0
                lap[dest] = round(2 * (rpm + fraction), 2)
        if lap.get("cad") and not lap.get("stride"):
            lap["stride"] = round(60 * distance / duration / lap["cad"], 3)
        laps.append(lap)
    return laps


def download(activity, auth):
    try:
        raw = request("/download-service/files/activity/" + activity, auth)
        return extract_laps(raw)
    except SyncError:
        raise
    except (urllib.error.URLError, OSError, ValueError, zipfile.BadZipFile, KeyError, IndexError):
        # Manual entries and non-FIT uploads can still supply a summary.
        return []


def build(rows, previous, fetch_laps, now, include_hr=False):
    cached = {r["id"]: r for r in previous.get("activities", [])}
    activities = []
    remaining = 8
    for row in rows:
        privacy = (row.get("privacy") or {}).get("typeKey")
        owner = row.get("ownerDisplayName")
        if owner and owner != OWNER:
            raise SyncError("The Garmin owner does not match this Run Atlas profile.")
        # Missing privacy metadata must never be treated as public.
        if privacy != "public" or not owner:
            continue
        activity_type = (row.get("activityType") or {}).get("typeKey", "")
        if activity_type not in RUN_TYPES:
            continue
        date = dt.date.fromisoformat(row["startTimeLocal"][:10]).isoformat()
        duration, meters = number(row.get("duration")), number(row.get("distance"))
        if date < START or not duration or not meters or meters < 1 or duration < 1:
            continue
        activity = str(row["activityId"])
        if not re.fullmatch(r"[0-9]{1,22}", activity):
            raise SyncError("Invalid Garmin activity identifier.")
        uid = "gc_" + activity
        summary = dict(dist=round(meters/1000, 5), time=round(duration, 3))
        for dest, src in (("hr", "averageHR"), ("cad", "averageRunningCadenceInStepsPerMinute"),
                          ("power", "avgPower"), ("asc", "elevationGain")):
            value = number(row.get(src), zero=dest == "asc")
            if value is not None and (dest != "hr" or include_hr):
                summary[dest] = round(value, 3)
        old = cached.get(uid, {})
        same = old.get("summary") == summary and old.get("date") == date
        laps = old.get("laps", []) if same else []
        # Bound API calls on first import. Backfill older files over successive runs.
        attempted = old.get("checked") if same else None
        if not laps and remaining and attempted != now[:10]:
            remaining -= 1
            laps = fetch_laps(activity)
            attempted = now[:10]
            if laps and (abs(sum(l["dist"] for l in laps)-summary["dist"]) > .05*summary["dist"]
                         or abs(laps[-1]["cum"]-duration) > .05*duration):
                laps = []
        if not include_hr:
            for lap in laps:
                lap.pop("hr", None)
                lap.pop("hrmax", None)
        entry = dict(id=uid, date=date, summary=summary, laps=laps)
        if not laps and attempted:
            entry["checked"] = attempted
        activities.append(entry)
    if previous.get("updated") and activities == previous.get("activities"):
        return previous
    return dict(version=1, updated=now, activities=activities)


def empty_reason(rows):
    # CI logs are public. Only emit fixed messages, never Garmin values or private counts.
    if not rows:
        return "No running results in the configured date window."
    public = [r for r in rows if (r.get("privacy") or {}).get("typeKey") == "public"]
    if not public:
        if not any((r.get("privacy") or {}).get("typeKey") for r in rows):
            return "API visibility metadata unavailable. Publication blocked."
        return "No explicitly public runs matched the visibility filter."
    if not any(r.get("ownerDisplayName") for r in public):
        return "Missing public run owner metadata. Publication blocked."
    if not any((r.get("activityType") or {}).get("typeKey") in RUN_TYPES for r in public):
        return "No supported running type among public results."
    return "Public results did not meet the date, duration or distance checks."


def main():
    feed = Path(sys.argv[1])
    previous = json.loads(feed.read_text("utf8"))
    key = os.environ.get("GARMIN_API_KEY", "").strip()
    if not key:
        print("Waiting for the GARMIN_API_KEY repository secret.")
        return
    auth = authorize(key)
    now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    rows = list(search(auth))
    result = build(rows, previous, lambda uid: download(uid, auth), now,
                   os.environ.get("GARMIN_INCLUDE_HEART_RATE") == "true")
    if not result["activities"]:
        print(empty_reason(rows))
    if result != previous:
        feed.write_text(json.dumps(result, separators=(",", ":"), allow_nan=False)+"\n", "utf8")
        print("Public running data updated.")
    else:
        print("No changes to public running data.")


if __name__ == "__main__":
    try:
        main()
    except SyncError as error:
        sys.exit(str(error))
    except Exception:
        # Never write a response body, request headers or activity export to CI logs.
        sys.exit("Garmin request or data validation failed. Previous data preserved.")

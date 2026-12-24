import io
import json
import unittest
from unittest.mock import patch
import zipfile

from garmin_fit_sdk import Encoder
import garmin_sync as api


def activity(**changes):
    row = dict(activityId=12345, ownerDisplayName=api.OWNER, privacy={"typeKey":"private"},
               activityType={"typeKey":"running"}, distance=2000, duration=503,
               averageHR=157, averageRunningCadenceInStepsPerMinute=170,
               startTimeLocal="2026-12-01 18:22:00", activityName="hidden note", startLatitude=22.3)
    return {**row, **changes}


def sample():
    encoder = Encoder()
    for seconds in (251, 252):
        encoder.write_mesg(dict(mesg_num=19, total_distance=1000,
                                total_timer_time=seconds, avg_cadence=85,
                                avg_heart_rate=152, start_position_lat=50000,
                                avg_vertical_oscillation=90, avg_power=300))
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        archive.writestr("original.fit", encoder.close())
    return stream.getvalue()


class TestGarmin(unittest.TestCase):
    def test_private_fit_is_stripped_to_exact_allowlist(self):
        feed = api.build([activity()], {}, lambda _: api.extract_laps(sample()))
        self.assertEqual(feed, {"version": 4, "revision": 1, "activities": [
            {"date": "2026-12-01", "sport": "run", "dist": 2, "pace": 251.5, "cad": 170, "laps": [
                {"dist": 1, "pace": 251, "cad": 170},
                {"dist": 1, "pace": 252, "cad": 170}]}]})
        # Cadence already in steps per minute on the activity summary.
        self.assertEqual(api.build([activity()], feed, self.fail), feed)
        self.assertEqual(api.build([], feed, self.fail)["activities"], [])

    def test_out_of_scope(self):
        for row in (activity(startTimeLocal="0001-01-01"), activity(activityType={"typeKey":"cycling"})):
            self.assertEqual(api.build([row], {}, self.fail)["activities"], [])
        for owner in ("different account", None):
            with self.assertRaises(api.SyncError):
                api.build([activity(ownerDisplayName=owner)], {}, self.fail)

    def test_no_reuse_of_legacy_data(self):
        old = {"version": 1, "updated": "2026-12-03", "activities": [
            {"id":"gc_12345", "date":"2026-12-01", "summary":{"hr":155}, "laps":[]}]}
        for permission in ("private", "subscribers", "public"):
            new = api.build([activity(privacy={"typeKey":permission})], old, lambda _: [])
            expected = {"dist":2, "pace":251.5, "cad":170, "laps":[]}
            expected.update(date="2026-12-01", sport="run")
            self.assertEqual(new["activities"], [expected])
            self.assertEqual(set(new), {"version","revision","activities"})

    def test_rejects_unknown_fields_in_cache_and_laps(self):
        for extra in ({"startTime":"18:22"}, {"hr":150}, {"lat":22.3}, {"power":300},
                      {"cad":"private"}, {"id":12345}, {"dist":float("nan")}):
            with self.assertRaises(api.SyncError):
                api.validate({"version":2,"activities":[{"dist":2,"pace":251.5,"laps":[],**extra}]})
            unsafe = [{"dist":2,"pace":251.5,**extra}]
            with self.assertRaises(api.SyncError):
                api.validate({"version":2,"activities":[{"dist":2,"pace":251.5,"laps":unsafe}]})
        with self.assertRaises(api.SyncError):
            api.build([activity()], {}, lambda _: [{"dist":2,"pace":251.5,"gps":[] }])

    def test_no_routes_even_when_garmin_is_public(self):
        row = activity(privacy={"typeKey": "public"}, startLatitude=22.319, startLongitude=114.169)
        feed = api.build([row], {}, lambda _: api.extract_laps(sample()))
        self.assertEqual(feed["version"], 4)
        result = feed["activities"][0]
        self.assertEqual((result["date"], result["city"]), ("2026-12-01", "Hong Kong"))
        self.assertEqual(set(result), {"date", "city", "dist", "pace", "cad", "laps", "sport"})
        self.assertNotIn("18:22", json.dumps(feed))
        self.assertNotIn("hidden note", json.dumps(feed))
        self.assertEqual(api.build([row], feed, self.fail), feed)
        for privacy in ({"typeKey":"private"}, {"typeKey":"groups"}, {"typeKey":"subscribers"}):
            restricted = api.build([{**row, "privacy":privacy}], feed, self.fail)
            self.assertEqual(restricted, feed)
        for extra in ({"date":"2026-12-32"}, {"date":"2026-12-01 12:00"}, {"city":"My address"},
                      {"route":[[[114150, 22320], [114151, 22319]]]}, {"route":[]},
                      {"lat":22.31}, {"position_long":20}, {"startLongitude":114.162}):
            with self.assertRaises(api.SyncError):
                api.validate({**feed, "activities":[{**result, **extra}]})
        with self.assertRaises(api.SyncError):
            api.validate({**feed, "activities":[{"dist":2,"pace":251.5,"laps":[],"city":"Hong Kong"}]})

    def test_all_running_history_and_treadmill_are_included_once(self):
        rows = [activity(activityId=i+1, activityType={"typeKey":kind}, duration=503+i,
                         startTimeLocal="2020-10-30", locationName="Hong Kong" if i == 0 else None)
                for i, kind in enumerate(("running", "treadmill_running", "trail_running",
                                          "indoor_running", "track_running", "virtual_run", "walking"))]
        rows.append(activity(activityId=10, startTimeLocal="2027-01-01", duration=513))
        runs = api.build(rows, {}, lambda _: [])["activities"]
        self.assertEqual([r["sport"] for r in runs],
                         ["run", "treadmill", "trail", "indoor", "track", "virtual", "run"])
        self.assertEqual(runs[0]["city"], "Hong Kong")
        self.assertNotIn("city", runs[1])
        self.assertEqual(runs[1]["date"], "2020-10-30")
        self.assertEqual(runs[-1]["date"], "2027-01-01")
        for invalid in (None, "Treadmill at an address", [], {"typeKey":"running"}):
            with self.assertRaises(api.SyncError):
                api.validate({"version":4, "activities":[{**runs[0], "sport":invalid}]})

    def test_old_split_cache_upgrade(self):
        old = {"version":3, "revision":4, "activities":[{"dist":2, "pace":251.5, "cad":170,
                "date":"2026-12-01", "laps":api.extract_laps(sample())}]}
        upgraded = api.build([activity(activityType={"typeKey":"treadmill_running"})], old, self.fail)
        self.assertEqual(upgraded["activities"][0]["laps"], old["activities"][0]["laps"])
        self.assertEqual(upgraded["activities"][0]["sport"], "treadmill")
        self.assertEqual(upgraded["revision"], 5)

    def test_grouped_running_form_uses_summary_medians_and_excludes_treadmills(self):
        rows = [activity(activityId=i, distance=1000, duration=pace,
                         avgGroundContactTime=210.234 + j, avgStrideLength=122.34 + j)
                for i, (pace, j) in enumerate((p, n)
                    for p in (239.999, 240, 270, 300, 330, 360) for n in range(5))]
        for kind in ("treadmill_running", "cycling"):
            rows.append(activity(activityId=len(rows), activityType={"typeKey": kind},
                                 avgGroundContactTime=500, avgStrideLength=220))
        feed = api.build(rows, {}, lambda _: [])
        self.assertEqual(len(feed["activities"]), 31)
        self.assertEqual(feed["form"][0], {"gct": [30, 212.2], "stride": [30, 1.243]})
        self.assertEqual(feed["form"][1:], [{"gct": [5, 212.2], "stride": [5, 1.243]}] * 6)
        for run in feed["activities"]:
            self.assertEqual(set(run), {"sport", "date", "dist", "pace", "cad", "laps"})
        for field in ("avgGroundContactTime", "avgStrideLength", "startLatitude", "activityId"):
            self.assertNotIn(field, json.dumps(feed))

    def test_form_threshold_per_metric_and_revision_changes(self):
        rows = [activity(activityId=i, distance=1000, duration=pace, avgGroundContactTime=200 + i)
                for i, pace in enumerate((239.9996, 241, 242, 243, 244, 270))]
        for row in rows[1:]:
            row["avgStrideLength"] = 110
        first = api.build(rows, {}, lambda uid: [{"dist": 1, "pace": rows[int(uid)]["duration"]}])
        self.assertEqual(first["form"], [{"gct": [6, 202.5], "stride": [5, 1.1]},
                                         {}, {"gct": [5, 202]}, {}, {}, {}, {}])
        self.assertEqual(api.build(rows, first, self.fail), first)
        rows[2]["avgGroundContactTime"] = 240
        updated = api.build(rows, first, self.fail)
        self.assertEqual(updated["activities"], first["activities"])
        self.assertEqual(updated["revision"], first["revision"] + 1)
        self.assertEqual(updated["form"][0]["gct"], [6, 203.5])
        for row in rows[:2]:
            row.update(avgGroundContactTime=None, avgStrideLength=0)
        removed = api.build(rows, updated, self.fail)
        self.assertNotIn("form", removed)
        self.assertEqual(removed["revision"], updated["revision"] + 1)
        self.assertEqual(api.build(rows, removed, self.fail), removed)

    def test_form_drops_invalid_private_readings(self):
        for value in (None, False, "123", [], {}, float("inf"), float("nan"), -1, 0, 19, 601):
            rows = [activity(activityId=i, avgStrideLength=value, avgGroundContactTime=value)
                    for i in range(5)]
            self.assertNotIn("form", api.build(rows, {}, lambda _: []))

    def test_form_cache_allows_only_valid_grouped_metrics(self):
        runs = [activity(activityId=i, distance=1000, duration=240 + i,
                         avgGroundContactTime=220) for i in range(5)]
        runs += [activity(activityId=12, activityType={"typeKey": "treadmill_running"})]
        feed = api.build(runs, {}, lambda _: [])
        valid = {"gct": [5, 220]}
        blank = [{} for _ in range(6)]
        for bad in (None, {}, [valid], [valid] + blank + [{}], [{}] + blank,
                    [valid] + blank, [valid, valid] + blank[1:],
                    [valid, {}, {"stride": [5, 1.2]}] + blank[2:],
                    [valid, {"gps": [5, 50]}] + blank[1:], [valid, []] + blank[1:]):
            with self.assertRaises(api.SyncError):
                api.validate({**feed, "form": bad})
        for pair in ([5], [5, 220, 1], "private", [True, 220], [5.0, 220], [4, 220],
                     [6, 220], [5, 0], [5, 601], [5, 200.01], [5, "220"], [5, float("nan")]):
            with self.assertRaises(api.SyncError):
                api.validate({**feed, "form": [{"gct": pair}] + feed["form"][1:]})
        with self.assertRaises(api.SyncError):
            api.validate({"version": 3, "activities": [], "form": feed["form"]})
        for key in ("gct", "stride"):
            with self.assertRaises(api.SyncError):
                api.validate({"version": 4, "activities": [{**feed["activities"][0], key: 100}]})
            with self.assertRaises(api.SyncError):
                api.validate({"version": 4, "activities": [
                    {**feed["activities"][0], "laps": [{"dist": 1, "pace": 240, key: 100}]}]})

    def test_limit_preserves_completed_splits_and_stops_downloads(self):
        rows = [activity(activityId=i, duration=503+i) for i in range(3)]
        calls = []
        def fetch(uid):
            calls.append(uid)
            if len(calls) == 2:
                raise api.RateLimit()
            return api.extract_laps(sample())
        result = api.build(rows, {}, fetch)
        self.assertEqual(len(calls), 2)
        self.assertEqual([len(r["laps"]) for r in result["activities"]], [2,0,0])

    def test_visibility_coverage(self):
        rules = [{"typeKey": key} for key in ("public", "private", "groups", "subscribers", "other")]
        result = api.visibility_coverage([activity(privacy=rule) for rule in rules + [None, {}]])
        self.assertEqual(result, {"public": 1, "restricted": 3, "unknown": 3})

    def test_summary_and_retry(self):
        before = api.build([activity()], {}, lambda _: [])
        self.assertEqual(before["activities"][0]["laps"], [])
        self.assertEqual(api.build([activity()], before, self.fail), before)
        improved = api.build([activity()], before, lambda _: api.extract_laps(sample()), retry=True)
        self.assertEqual(len(improved["activities"][0]["laps"]), 2)
        self.assertEqual(improved["revision"], before["revision"] + 1)
        for revision in ("2026-12-01", -1, None, True):
            with self.assertRaises(api.SyncError):
                api.validate({**improved, "revision": revision})

    def test_recorded_splits_after_distance_adjustment(self):
        original = api.extract_laps(sample())
        updated = api.build([activity(distance=2500)], {}, lambda _: original)
        self.assertEqual(updated["activities"][0]["laps"], original)
        self.assertEqual(updated["activities"][0]["dist"], 2.5)
        incomplete = api.build([activity()], {}, lambda _: original[:1])
        self.assertEqual(incomplete["activities"][0]["laps"], [])

    def test_backfill_in_batches(self):
        with patch.object(api, "MAX_FILES", 2):
            rows = [activity(activityId=i, duration=503+i) for i in range(4)]
            first = api.build(rows, {}, lambda _: api.extract_laps(sample()))
            second = api.build(rows, first, lambda _: api.extract_laps(sample()), retry=True)
            self.assertEqual(sum(bool(run["laps"]) for run in first["activities"]), 2)
            self.assertTrue(all(run["laps"] for run in second["activities"]))
            self.assertEqual(second, api.build(rows, second, self.fail, retry=True))

    def test_same_totals_are_not_same_run(self):
        rows = [activity(activityId=1),activity(activityId=2)]
        rebuilt = api.build(rows, {}, lambda i: [{"dist":2,"pace":251.5,"cad":170+int(i)}])
        self.assertEqual([r["laps"][0]["cad"] for r in rebuilt["activities"]],[171,172])
        with self.assertRaises(api.SyncError):
            api.build([rows[0], rows[0]], {}, lambda _: [])

    def test_pagination_and_token(self):
        first = [activity(activityId=i) for i in range(99)]
        with patch.object(api, "request", side_effect=[b"example.jwt.token", json.dumps(first), "[]"]) as req:
            token = api.authorize("example-key")
            self.assertEqual(len(list(api.search(token))), 99)
            self.assertEqual(token, "Bearer example.jwt.token")
            self.assertIn("start=99", req.call_args.args[0])
            self.assertNotIn("activityType=", req.call_args.args[0])
            self.assertNotIn("startDate=", req.call_args.args[0])


if __name__ == "__main__":
    unittest.main()

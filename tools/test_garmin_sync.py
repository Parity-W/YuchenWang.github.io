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
        self.assertEqual(feed, {"version": 2, "revision": 1, "activities": [
            {"dist": 2, "pace": 251.5, "cad": 170, "laps": [
                {"dist": 1, "pace": 251, "cad": 170},
                {"dist": 1, "pace": 252, "cad": 170}]}]})
        # Cadence already in steps per minute on the activity summary.
        self.assertEqual(api.build([activity()], feed, self.fail), feed)
        self.assertEqual(api.build([], feed, self.fail)["activities"], [])

    def test_out_of_scope(self):
        for row in (activity(startTimeLocal="2026-10-30"), activity(activityType={"typeKey":"cycling"})):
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
            if permission == "public":
                expected["date"] = "2026-12-01"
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
        self.assertEqual(feed["version"], 3)
        result = feed["activities"][0]
        self.assertEqual((result["date"], result["city"]), ("2026-12-01", "Hong Kong"))
        self.assertEqual(set(result), {"date", "city", "dist", "pace", "cad", "laps"})
        self.assertNotIn("18:22", json.dumps(feed))
        self.assertNotIn("hidden note", json.dumps(feed))
        self.assertEqual(api.build([row], feed, self.fail), feed)
        for privacy in ({"typeKey":"private"}, {"typeKey":"groups"}, {"typeKey":"subscribers"}, {}, None):
            hidden = api.build([{**row, "privacy":privacy}], feed, self.fail)
            self.assertEqual(set(hidden["activities"][0]), {"dist","pace","cad","laps"})
            self.assertEqual(hidden["revision"], feed["revision"]+1)
        for extra in ({"date":"2026-12-32"}, {"date":"2026-12-01 12:00"}, {"city":"My address"},
                      {"route":[[[114150, 22320], [114151, 22319]]]}, {"route":[]},
                      {"lat":22.31}, {"position_long":20}, {"startLongitude":114.162}):
            with self.assertRaises(api.SyncError):
                api.validate({**feed, "activities":[{**result, **extra}]})
        with self.assertRaises(api.SyncError):
            api.validate({**feed, "activities":[{"dist":2,"pace":251.5,"laps":[],"city":"Hong Kong"}]})

    def test_frozen_approval_never_follows_position_or_new_runs(self):
        self.assertEqual(len(api.APPROVED), 59)
        row = activity(startLongitude=114.169, startLatitude=22.319)
        old = api.build([row], {}, lambda _: api.extract_laps(sample()))
        old["revision"] = 3
        with patch.object(api, "APPROVED", {(2, 251.5, 170)}):
            new_row = activity(activityId=15, distance=2050, locationName="London")
            feed = api.build([new_row, row], old, lambda _: [])
            new, approved = feed["activities"]
            self.assertNotIn("date", new)
            self.assertNotIn("city", new)
            self.assertEqual(approved["date"], "2026-12-01")
            self.assertEqual(approved["city"], "Hong Kong")
            self.assertEqual(approved["laps"], old["activities"][0]["laps"])
            self.assertEqual(api.build([new_row, row], feed, self.fail), feed)
            for change in ({"startTimeLocal":"2026-12-20"}, {"privacy":None}, {"privacy":{}},
                           {"startTimeLocal":"2026-12-23"}):
                self.assertNotIn("date", api.build([{**row, **change}], feed, self.fail)["activities"][0])
            duplicate = api.build([row, {**row, "activityId":15}], old, lambda _: [])
            self.assertTrue(all("date" not in r and "city" not in r for r in duplicate["activities"]))
            gone = api.build([], feed, self.fail)
            self.assertNotIn("date", api.build([row], gone, lambda _: [])["activities"][0])

    def test_inventory(self):
        rows = [activity(), activity(activityType={"typeKey":"treadmill_running"}, startTimeLocal="2025-01-02"),
                activity(activityType={"typeKey":"cycling"}), activity(distance=0)]
        self.assertEqual(api.inventory(rows), {"runs":3, "treadmill":1, "before_snapshot":1,
                                               "no_metrics":1, "other_running":0})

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
            self.assertIn("activityType=running", req.call_args.args[0])


if __name__ == "__main__":
    unittest.main()

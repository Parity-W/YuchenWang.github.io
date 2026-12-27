import io
import json
import tempfile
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
                                avg_stance_time=219, avg_step_length=1180,
                                avg_vertical_oscillation=90, avg_power=300))
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        archive.writestr("original.fit", encoder.close())
    return stream.getvalue()


class TestGarmin(unittest.TestCase):
    def test_private_fit_is_stripped_to_exact_allowlist(self):
        feed = api.build([activity()], {}, lambda _: api.extract_laps(sample()))
        self.assertEqual(feed, {"version": 5, "revision": 1, "activities": [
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
        self.assertEqual(feed["version"], 5)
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
                api.validate({"version":5, "activities":[{**runs[0], "sport":invalid}]})

    def test_old_split_cache_upgrade(self):
        old = {"version":3, "revision":4, "activities":[{"dist":2, "pace":251.5, "cad":170,
                "date":"2026-12-01", "laps":api.extract_laps(sample())}]}
        upgraded = api.build([activity(activityType={"typeKey":"treadmill_running"})], old, self.fail)
        self.assertEqual(upgraded["activities"][0]["laps"], old["activities"][0]["laps"])
        self.assertEqual(upgraded["activities"][0]["sport"], "treadmill")
        self.assertEqual(upgraded["revision"], 5)

    def test_form_only_uses_approved_non_treadmill_summary_averages(self):
        rows = [activity(activityId=i, activityType={"typeKey": kind},
                         avgGroundContactTime=210.268, avgStrideLength=122.34,
                         avgVerticalOscillation=86, avgPower=242)
                for i, kind in enumerate(("running", "treadmill_running", "track_running", "cycling"))]
        feed = api.build(rows, {}, lambda _: api.extract_laps(sample()))
        self.assertEqual(set(feed), {"version", "revision", "activities"})
        self.assertEqual(feed["version"], 5)
        outdoor, treadmill, track = feed["activities"]
        core = {"sport", "date", "dist", "pace", "cad", "laps"}
        self.assertEqual(set(treadmill), core)
        self.assertEqual(treadmill["sport"], "treadmill")
        for run in (outdoor, track):
            self.assertEqual(set(run), core | {"gct", "stride"})
            self.assertEqual((run["gct"], run["stride"]), (210.3, 1.223))
        for run in feed["activities"]:
            self.assertEqual(len(run["laps"]), 2)
            for lap in run["laps"]:
                self.assertEqual(set(lap), {"dist", "pace", "cad"})
        for field in ("avgGroundContactTime", "avgStrideLength", "startLatitude", "activityId",
                      "avgVerticalOscillation", "avgPower", "averageHR", "ownerDisplayName"):
            self.assertNotIn(field, json.dumps(feed))

    def test_form_only_changes_revision_when_published_readings_change(self):
        rows = [activity(avgGroundContactTime=210.01, avgStrideLength=110)]
        first = api.build(rows, {}, lambda _: api.extract_laps(sample()))
        rows[0]["avgGroundContactTime"] = 210.02
        self.assertEqual(api.build(rows, first, self.fail), first)
        rows[0]["avgGroundContactTime"] = 240
        updated = api.build(rows, first, self.fail)
        self.assertEqual(updated["activities"], [{**first["activities"][0], "gct": 240}])
        self.assertEqual(updated["revision"], first["revision"] + 1)
        rows[0].update(avgGroundContactTime=None, avgStrideLength=0)
        removed = api.build(rows, updated, self.fail)
        self.assertNotIn("gct", removed["activities"][0])
        self.assertNotIn("stride", removed["activities"][0])
        self.assertEqual(removed["revision"], updated["revision"] + 1)
        self.assertEqual(api.build(rows, removed, self.fail), removed)

    def test_form_drops_invalid_private_readings(self):
        for value in (None, False, "123", [], {}, float("inf"), float("nan"), -1, 0, 19.99, 601):
            row = activity(avgStrideLength=value, avgGroundContactTime=value)
            result = api.build([row], {}, lambda _: [])["activities"][0]
            self.assertFalse({"gct", "stride"} & result.keys())
        for gct, stride, expected in ((50, 20, {"gct": 50, "stride": 0.2}),
                                      (600, 300, {"gct": 600, "stride": 3}),
                                      (49.99, 110, {"stride": 1.1}),
                                      (600.01, 150, {"stride": 1.5}),
                                      (230, 300.01, {"gct": 230})):
            row = activity(avgGroundContactTime=gct, avgStrideLength=stride)
            actual = api.build([row], {}, lambda _: [])["activities"][0]
            self.assertEqual({k: actual[k] for k in ("gct", "stride") if k in actual}, expected)

    def test_v5_rejects_raw_or_misplaced_fields_in_cache(self):
        feed = api.build([activity()], {}, lambda _: api.extract_laps(sample()))
        run = feed["activities"][0]
        for key, value in (("gct", 210.3), ("stride", 1.284)):
            for bad in (None, False, str(value), [value], {}, float("inf"), float("nan"),
                        0, value / 10 if key == "gct" else 0.199,
                        600.1 if key == "gct" else 3.001, value + 0.0001):
                with self.assertRaises(api.SyncError):
                    api.validate({**feed, "activities": [{**run, key: bad}]})
            lap = {**run["laps"][0], key: value}
            for bad_run in ({**run, "sport": "treadmill", key: value}, {**run, "laps": [lap]}):
                with self.assertRaises(api.SyncError):
                    api.build([activity()], {**feed, "activities": [bad_run]}, self.fail)
        with self.assertRaises(api.SyncError):
            api.validate({**feed, "activities": [{k: v for k, v in run.items() if k != "date"}]})
        for field in ("avgStrideLength", "avgGroundContactTime", "hr", "lat", "gps", "power"):
            with self.assertRaises(api.SyncError):
                api.validate({**feed, "activities": [{**run, field: 120}]})

    def test_upgrade_v4_preserves_cache_without_copying_aggregates(self):
        rows = [activity(activityId=i, distance=1000, duration=240 + i,
                         avgGroundContactTime=205 + i, avgStrideLength=130)
                for i in range(5)]
        runs = [{"dist": 1, "pace": 240 + i, "date": "2026-12-01", "sport": "run", "cad": 170,
                 "laps": [{"dist": 1, "pace": 240 + i, "cad": 174}]} for i in range(5)]
        aggregate = {"gct": [5, 207], "stride": [5, 1.3]}
        old = {"version": 4, "revision": 8, "activities": runs}
        for previous in (old, {**old, "form": [aggregate, {}, aggregate, {}, {}, {}, {}]}):
            current = api.build(rows, previous, self.fail)
            self.assertEqual(current, {"version": 5, "revision": 9, "activities": [
                {**run, "gct": 205 + i, "stride": 1.3} for i, run in enumerate(runs)]})
            self.assertEqual(api.build(rows, current, self.fail), current)
            with self.assertRaises(api.SyncError):
                api.validate({**current, "form": [aggregate, {}, aggregate, {}, {}, {}, {}]})

    def test_form_cache_allows_only_valid_grouped_metrics(self):
        runs = [activity(activityId=i, distance=1000, duration=240 + i) for i in range(5)]
        runs += [activity(activityId=12, activityType={"typeKey": "treadmill_running"})]
        feed = api.build(runs, {}, lambda _: [])
        valid = {"gct": [5, 220]}
        feed.update(version=4, form=[valid, {}, valid, {}, {}, {}, {}])
        api.validate(feed)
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

    def test_delayed_daily_sync_imports_new_run_and_retries_missing_splits(self):
        previous = api.build([activity()], {}, lambda _: [])
        latest = activity(activityId=67890, startTimeLocal="2026-12-02 09:10:00")
        delayed = api.dt.datetime(2026, 12, 2, 5, 15, tzinfo=api.dt.timezone.utc)
        with tempfile.TemporaryDirectory() as folder:
            path = api.Path(folder) / "garmin.json"
            path.write_text(json.dumps(previous), "utf8")
            with patch.dict(api.os.environ, GARMIN_API_KEY="test-only", GITHUB_EVENT_NAME="schedule"), \
                 patch.object(api.sys, "argv", ["garmin_sync.py", str(path)]), \
                 patch.object(api.dt, "datetime") as clock, \
                 patch.object(api, "authorize", return_value="test-token"), \
                 patch.object(api, "search", return_value=[latest, activity()]), \
                 patch.object(api, "paced_downloads", return_value=lambda _: api.extract_laps(sample())), \
                 patch("builtins.print"):
                clock.now.return_value = delayed
                api.main()
            feed = json.loads(path.read_text("utf8"))
        self.assertEqual(feed["revision"], previous["revision"] + 1)
        self.assertEqual([len(r["laps"]) for r in feed["activities"]], [2, 2])
        api.validate(feed)

    def test_daily_retry_rotates_through_large_backlogs(self):
        rows = [activity(activityId=i, duration=503+i) for i in range(4)]
        previous = api.build(rows, {}, lambda _: [])
        noon = api.dt.datetime(2026, 12, 1, 4, tzinfo=api.dt.timezone.utc)
        calls = []
        with patch.object(api, "MAX_FILES", 2), patch.object(api.dt, "datetime") as clock:
            for day in (0, 1):
                clock.now.return_value = noon + api.dt.timedelta(days=day)
                api.build(rows, previous, calls.append, retry=True)
        self.assertCountEqual(calls, ["0", "1", "2", "3"])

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

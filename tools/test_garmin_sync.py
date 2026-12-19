import io
import json
import unittest
from unittest.mock import patch
import zipfile

from garmin_fit_sdk import Encoder
import garmin_sync as api

NOW = "2026-12-19T00:00:00Z"


def activity(**changes):
    row = dict(activityId=12345, ownerDisplayName=api.OWNER, privacy={"typeKey":"public"},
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
    def test_fit_and_privacy(self):
        output = api.build([activity()], {}, lambda _: api.extract_laps(sample()), NOW)
        run = output["activities"][0]
        self.assertEqual(run["date"], "2026-12-01")
        self.assertEqual(run["summary"]["dist"], 2)
        self.assertEqual(run["laps"][0]["cad"], 170)
        self.assertEqual(run["laps"][0]["vo"], 9)
        self.assertEqual(run["laps"][1]["cum"], 503)
        for field in ("latitude", "position", "hidden note", "18:22", api.OWNER, '"hr"'):
            self.assertNotIn(field, json.dumps(run).lower())
        self.assertEqual(api.build([activity()], output, self.fail, "2026-12-20T00:00:00Z"), output)

    def test_reconcile(self):
        previous = api.build([activity()], {}, lambda _: [], NOW, True)
        self.assertEqual(previous["activities"][0]["summary"]["hr"], 157)
        for row in (activity(privacy=None), activity(privacy={"typeKey":"subscribers"}),
                    activity(privacy={"typeKey":"private"}), activity(ownerDisplayName=None),
                    activity(startTimeLocal="2026-10-30"), activity(activityType={"typeKey":"cycling"})):
            self.assertEqual(api.build([row], previous, self.fail, NOW)["activities"], [])
        with self.assertRaises(api.SyncError):
            api.build([activity(ownerDisplayName="someone else")], {}, self.fail, NOW)

    def test_empty_reasons_are_fixed_and_distinct(self):
        cases = [[], [activity(privacy=None)], [activity(privacy={"typeKey":"private"})],
                 [activity(ownerDisplayName=None)], [activity(activityType={"typeKey":"cycling"})],
                 [activity(duration=0)]]
        messages = {api.empty_reason(rows) for rows in cases}
        self.assertEqual(len(messages), len(cases))
        for message in messages:
            for private in ("hidden note", "12345", "18:22", api.OWNER):
                self.assertNotIn(private, message)

    def test_summary_and_retry(self):
        result = api.build([activity()], {}, lambda _: [], NOW)
        self.assertEqual(result["activities"][0]["laps"], [])
        self.assertEqual(api.build([activity()], result, self.fail, NOW), result)
        recovery = api.build([activity()], result, lambda _: api.extract_laps(sample()), "2026-12-20T00:00:00Z")
        self.assertEqual(len(recovery["activities"][0]["laps"]), 2)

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

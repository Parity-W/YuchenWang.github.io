# SPDX-License-Identifier: MIT
"""Local personal mode tests. Garmin calls are always mocked."""
import datetime as dt
import http.client
import json
import threading
import unittest
from unittest.mock import Mock, call, patch
from urllib.parse import parse_qs, urlsplit

import atlas_personal as atlas

TODAY = dt.date(2026, 12, 24)
FAKE = "example-key-for-testing-only"
TOKEN = "test-token"


def activity(uid, day="2026-12-24", sport="running", **extra):
    return {
        "activityId": uid, "ownerDisplayName": "test-owner",
        "activityType": {"typeKey": sport}, "startTimeLocal": day + " 18:22:30",
        "distance": 1000, "duration": 300, "averageRunningCadenceInStepsPerMinute": 170,
        "avgGroundContactTime": 246, "avgStrideLength": 117,
        "activityName": "Private free text", "averageHR": 130,
        "privacy": {"typeKey": "private"}, "locationName": "London",
        "startLatitude": 51.5, "startLongitude": -0.12, **extra,
    }


class PersonalFeed(unittest.TestCase):
    def setUp(self):
        def fake(target, **kwargs):
            p = patch(target, **kwargs)
            self.addCleanup(p.stop)
            return p.start()

        self.request = fake("garmin_sync.request")
        self.fit = fake("atlas_personal._download_laps", return_value=[{"dist": 1, "pace": 300}])
        fake("time.sleep")
        self.progress = Mock()

    def fetch(self, *batches, **kwargs):
        self.request.side_effect = [TOKEN.encode()] + [json.dumps(b).encode() for b in batches]
        return atlas.personal_feed(FAKE, TODAY, self.progress, **kwargs)

    def test_rolling_month(self):
        for today, start in [("2026-12-24", "2026-11-25"), ("2026-01-01", "2025-12-02"),
                             ("2024-03-29", "2024-03-01"), ("2024-03-28", "2024-02-29"),
                             ("2023-03-31", "2023-03-01"), ("2026-02-28", "2026-01-29")]:
            self.assertEqual(atlas.month_start(dt.date.fromisoformat(today)).isoformat(), start)

    def test_date_bounds_fields_and_progress(self):
        feed = self.fetch([activity(1, "2026-11-25", "treadmill_running"),
                           activity(2, "2026-11-24"), activity(3, "2026-12-25"),
                           activity(4, sport="cycling"), activity(5), activity(6, duration=0)])
        self.assertEqual(self.request.call_args_list[0].args[1:], ("ApiKey " + FAKE, "POST"))
        path, auth = self.request.call_args.args
        self.assertEqual(auth, "Bearer " + TOKEN)
        q = parse_qs(urlsplit(path).query)
        self.assertEqual(q["startDate"], ["2026-11-25"])
        self.assertEqual(q["endDate"], ["2026-12-24"])
        self.assertEqual([c.args[0] for c in self.fit.call_args_list], ["5", "1"])
        self.assertEqual(self.progress.call_args_list, [call(0, 2), call(1, 2), call(2, 2)])
        basic = dict(dist=1, pace=300, cad=170, city="London", laps=[dict(dist=1, pace=300)])
        self.assertEqual(feed, {"version": 5, "activities": [
            dict(basic, date="2026-12-24", sport="run", stride=1.17, gct=246),
            dict(basic, date="2026-11-25", sport="treadmill")]})

    def test_pagination_no_results(self):
        first = [activity(i, sport="cycling") for i in range(1, 100)]
        self.assertEqual(self.fetch(first, []), {"version": 5, "activities": []})
        self.assertEqual(self.request.call_count, 3)
        query = parse_qs(urlsplit(self.request.call_args.args[0]).query)
        self.assertEqual(query["start"], ["99"])
        self.assertEqual(query["startDate"], ["2026-11-25"])
        self.progress.assert_called_once_with(0, 0)
        self.fit.assert_not_called()

    def test_invalid_summaries_stop_before_any_file_request(self):
        for bad in (activity(1), activity(2, ownerDisplayName="other"), activity(2, ownerDisplayName=""),
                    activity("../3"), activity("001"), activity(True)):
            with self.assertRaises(atlas.garmin.SyncError):
                self.fetch([activity(1), bad])
        self.fit.assert_not_called()

    def test_cancel_before_next_download(self):
        check = Mock(side_effect=[None, None, None, atlas._TabClosed()])
        with self.assertRaises(atlas._TabClosed):
            self.fetch([activity(1), activity(2)], check=check)
        self.fit.assert_called_once_with("1", "Bearer " + TOKEN)

    def test_optional_fit_and_rate_limiting(self):
        self.fit.side_effect = [[dict(dist=3, pace=300)], atlas.garmin.RateLimit()]
        rows = self.fetch([activity(1), activity(2), activity(3)])["activities"]
        self.assertEqual([r["laps"] for r in rows], [[], [], []])
        self.assertEqual(self.fit.call_count, 2)
        self.fit.side_effect = atlas.garmin.SyncError("Access denied")
        self.assertEqual(self.fetch([activity(1)])["activities"][0]["laps"], [])
        self.assertEqual(self.fit.call_count, 3)

    def test_no_access_to_summaries_stops_import(self):
        self.request.side_effect = [TOKEN.encode(), atlas.garmin.SyncError("Access denied")]
        with self.assertRaises(atlas.garmin.SyncError):
            atlas.personal_feed(FAKE, TODAY, self.progress)
        self.fit.assert_not_called()

    def test_missing_dashboard_fails_before_input(self):
        with patch("atlas_personal.ROOT", atlas.ROOT / "missing"), patch("getpass.getpass") as prompt:
            with patch("sys.argv", ["atlas_personal.py"]), self.assertRaises(SystemExit):
                atlas.main()
            prompt.assert_not_called()

    def test_defensive_validation(self):
        self.fit.return_value = [dict(dist=1, pace=300, heartRate=160)]
        with self.assertRaises(atlas.garmin.SyncError):
            self.fetch([activity(1)])
        self.request.reset_mock()
        for bad in ("", "bad\ninput", "a b"):
            with self.assertRaises(atlas.garmin.SyncError):
                atlas.personal_feed(bad, TODAY, self.progress)
        self.request.assert_not_called()


class LocalDashboard(unittest.TestCase):
    def setUp(self):
        patcher = patch("atlas_personal.personal_feed")
        self.feed = patcher.start()
        self.addCleanup(patcher.stop)
        self.server = atlas.LocalAtlas(FAKE)
        self.addCleanup(self.server.server_close)
        worker = threading.Thread(target=self.server.serve_forever, args=(0.02,), daemon=True)
        worker.start()
        self.addCleanup(self.server.shutdown)
        self.headers = {"Origin": "http://" + self.server.host, "X-Atlas-Session": self.server.secret}

    def request(self, method="POST", path="/personal", body=None, **headers):
        client = http.client.HTTPConnection(self.server.host, timeout=3)
        try:
            client.request(method, path, body=body, headers=headers)
            response = client.getresponse()
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
            return response.status, response.read()
        finally:
            client.close()

    def test_assets(self):
        for name in ("index.html", "atlas.css?v=5", "home.js", "regions.json", "atlas.svg"):
            self.assertEqual(self.request("GET", "/" + name)[0], 200)
        for name in ("", "../tools/atlas_personal.py", "garmin.json", "sub/index.html", "personal"):
            self.assertEqual(self.request("GET", "/" + name)[0], 404)
        self.assertEqual(self.request("GET", "/index.html", Host="other.test")[0], 403)
        self.feed.assert_not_called()

    def test_one_use_post_and_progress(self):
        def mock_feed(key, today, progress, *, check):
            check()
            self.assertEqual(key, FAKE)
            progress(0, 0)
            return {"version": 5, "activities": []}
        self.feed.side_effect = mock_feed
        for headers in ({}, {"Origin": "null"}, {"Origin": "https://example.org"},
                        {"X-Atlas-Session": "expired"}, {"Host": "example.org"}, {"body": FAKE}):
            params = {**self.headers, **headers} if headers else {}
            self.assertEqual(self.request(**params)[0], 403)
        self.feed.assert_not_called()
        status, raw = self.request(**self.headers)
        self.assertEqual(status, 200)
        self.assertEqual(list(map(json.loads, raw.splitlines())), [
            {"done": 0, "total": 0}, {"feed": {"version": 5, "activities": []}}])
        self.assertEqual(self.request(**self.headers)[0], 403)
        self.assertIsNone(self.server.secret)
        self.assertIsNone(self.server.key)
        self.feed.assert_called_once()

    def test_error_does_not_echo_key_or_server_response(self):
        self.feed.side_effect = TimeoutError(FAKE)
        status, raw = self.request(**self.headers)
        self.assertEqual(status, 200)
        self.assertEqual(set(json.loads(raw)), {"error"})
        self.assertNotIn(FAKE.encode(), raw)


if __name__ == "__main__":
    unittest.main()

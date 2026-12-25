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

    def test_latest_ten_with_same_day_starts_are_sorted_before_any_download(self):
        batch = [activity(i, startTimeLocal=f"2026-01-01 {i:02}:30:00") for i in range(1, 11)]
        feed = self.fetch(batch)
        self.assertEqual(len(feed["activities"]), 10)
        self.assertEqual([c.args[0] for c in self.fit.call_args_list], [str(i) for i in range(10, 0, -1)])
        self.assertEqual(self.request.call_count, 2)
        self.assertEqual(self.progress.call_args_list, [call(i, 10) for i in range(11)])

    def test_fetch_more_only_to_replace_exclusions_or_duplicates(self):
        first = [activity(i) for i in range(1, 9)] + [activity(9, duration=0), activity(10, sport="cycling")]
        second = [activity(8)] + [activity(i, f"2026-01-{30-i}") for i in range(11, 20)]
        feed = self.fetch(first, second)
        self.assertEqual(len(feed["activities"]), 10)
        self.assertEqual([c.args[0] for c in self.fit.call_args_list], list("12345678") + ["11", "12"])
        self.assertEqual(self.request.call_count, 3)
        self.assertIn("start=10", self.request.call_args.args[0])
        self.assertNotIn("activityId", json.dumps(feed))
        self.assertNotIn("startTime", json.dumps(feed))

    def test_repeating_full_pages_do_not_loop(self):
        batch = [activity(i, sport="cycling") for i in range(1, 11)]
        with self.assertRaisesRegex(atlas.SessionProblem, "ACTIVITIES-PAGES"):
            self.fetch(batch, batch)
        self.assertEqual(self.request.call_count, 3)
        self.fit.assert_not_called()

    def test_date_bounds_fields_and_progress(self):
        feed = self.fetch([activity(1, "2026-11-25", "treadmill_running"),
                           activity(2, "2026-11-24"), activity(3, "2026-12-25"),
                           activity(4, sport="cycling"), activity(5), activity(6, duration=0)])
        self.assertEqual(self.request.call_args_list[0].args[1:], ("ApiKey " + FAKE, "POST"))
        path, auth = self.request.call_args.args
        self.assertEqual(auth, "Bearer " + TOKEN)
        q = parse_qs(urlsplit(path).query)
        self.assertEqual(q, {"start": ["0"], "limit": ["10"], "sortOrder": ["desc"], "activityType": ["running"]})
        self.assertEqual([c.args[0] for c in self.fit.call_args_list], ["5", "1", "2"])
        self.assertEqual(self.progress.call_args_list, [call(i, 3) for i in range(4)])
        basic = dict(dist=1, pace=300, cad=170, city="London", laps=[dict(dist=1, pace=300)])
        self.assertEqual(feed, {"version": 5, "activities": [
            dict(basic, date="2026-12-24", sport="run", stride=1.17, gct=246),
            dict(basic, date="2026-11-25", sport="treadmill"),
            dict(basic, date="2026-11-24", sport="run", stride=1.17, gct=246)]})

    def test_pagination_no_results(self):
        first = [activity(i, sport="cycling") for i in range(1, 11)]
        self.assertEqual(self.fetch(first, []), {"version": 5, "activities": []})
        self.assertEqual(self.request.call_count, 3)
        query = parse_qs(urlsplit(self.request.call_args.args[0]).query)
        self.assertEqual(query["start"], ["10"])
        self.assertNotIn("startDate", query)
        self.progress.assert_called_once_with(0, 0)
        self.fit.assert_not_called()

    def test_invalid_summaries_stop_before_any_file_request(self):
        for bad in (activity(2, ownerDisplayName="other"), activity(2, ownerDisplayName=""),
                    activity("../3"), activity("001"), activity(True)):
            with self.assertRaises(atlas.garmin.SyncError):
                self.fetch([activity(1), bad])
        self.fit.assert_not_called()

    def test_cancel_before_next_download(self):
        check = Mock(side_effect=[None, None, None, atlas._TabClosed()])
        with self.assertRaises(atlas._TabClosed):
            self.fetch([activity(1), activity(2)], check=check)
        self.fit.assert_called_once_with("1", "Bearer " + TOKEN, timeout=8)

    def test_optional_fit_and_rate_limiting(self):
        self.fit.side_effect = [[dict(dist=3, pace=300)], atlas.garmin.RateLimit()]
        rows = self.fetch([activity(1), activity(2), activity(3)])["activities"]
        self.assertEqual([r["laps"] for r in rows], [[], [], []])
        self.assertEqual(self.fit.call_count, 2)
        self.fit.side_effect = atlas.garmin.SyncError("Access denied")
        self.assertEqual(self.fetch([activity(1)])["activities"][0]["laps"], [])
        self.assertEqual(self.fit.call_count, 3)

    def test_slow_split_stops_downloads_and_keeps_all_summaries(self):
        self.fit.side_effect = TimeoutError(FAKE)
        feed = self.fetch([activity(1), activity(2)])
        self.assertEqual(len(feed["activities"]), 2)
        self.fit.assert_called_once()
        self.progress.assert_called_with(2, 2)

    def test_expired_split_budget_uses_summaries(self):
        with patch("atlas_personal.time.monotonic", side_effect=[0, 21, 22]):
            feed = self.fetch([activity(1), activity(2)])
        self.assertEqual(len(feed["activities"]), 2)
        self.fit.assert_not_called()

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


class LoginDiagnostics(unittest.TestCase):
    def test_malformed_paste_reprompts_before_opening_browser(self):
        with patch("sys.argv", ["atlas_personal.py"]), patch("builtins.print") as output, \
             patch("getpass.getpass", side_effect=["\x16", "ApiKey " + FAKE, ""]), \
             patch("atlas_personal.LocalAtlas") as server, patch("garmin_sync.request") as req:
            atlas.main()
        messages = " ".join(str(c.args[0]) for c in output.call_args_list)
        self.assertIn("[PASTE]", messages)
        self.assertIn("[INPUT]", messages)
        self.assertNotIn(FAKE, messages)
        server.assert_not_called()
        req.assert_not_called()

    @patch("time.sleep")
    def test_http_status_matches_stage_and_hides_request_contents(self, sleep):
        for status in (400, 401, 403, 429, 503):
            for first, stage in [(True, "SIGNIN"), (False, "ACTIVITIES")]:
                denial = atlas.urllib.error.HTTPError("https://example.invalid/", status, FAKE, {}, None)
                replies = [denial] if first else [Mock(read=Mock(return_value=TOKEN.encode())), denial]
                if not first:
                    wrapped = Mock()
                    wrapped.__enter__ = Mock(return_value=replies[0])
                    wrapped.__exit__ = Mock(return_value=False)
                    replies[0] = wrapped
                if status == 503:
                    replies.append(denial)
                with patch("garmin_sync.urllib.request.build_opener") as opener:
                    opener.return_value.open.side_effect = replies
                    with self.assertRaises(atlas.SessionProblem) as caught:
                        atlas.personal_feed(FAKE, TODAY, Mock())
                self.assertEqual(opener.return_value.open.call_count, len(replies))
                self.assertIn(f"[{stage}-{status}]", str(caught.exception))
                self.assertNotIn(FAKE, str(caught.exception))
                self.assertNotIn(TOKEN, str(caught.exception))

    def test_account_validation_does_not_blame_the_key(self):
        bad = json.dumps([activity(7, ownerDisplayName="")]).encode()
        with patch("garmin_sync.request", side_effect=[TOKEN.encode(), bad]):
            with self.assertRaisesRegex(atlas.SessionProblem, r"\[ACTIVITIES-OWNER\].*Sign-in succeeded"):
                atlas.personal_feed(FAKE, TODAY, Mock())

    @patch("time.sleep")
    def test_timeout_then_success_and_transient_activity_error(self, sleep):
        status = Mock()
        error = atlas.urllib.error.HTTPError("", 502, FAKE, {}, None)
        with patch("garmin_sync.request", side_effect=[TimeoutError(FAKE), TOKEN.encode(), error, b"[]"]) as request:
            result = atlas.personal_feed(FAKE, TODAY, Mock(), notify=status)
        self.assertEqual(result["activities"], [])
        self.assertEqual([c.kwargs["timeout"] for c in request.call_args_list], [12, 23, 12, 23])
        self.assertEqual(sleep.call_args_list, [call(1), call(1)])
        self.assertIn("Retrying sign-in", status.call_args_list[0].args[0])
        self.assertIn("Retrying activity search", status.call_args_list[-1].args[0])
        self.assertNotIn(FAKE, str(status.mock_calls))

    def test_rejected_key_requires_manual_input_once(self):
        denial = atlas.urllib.error.HTTPError("", 401, FAKE, {}, None)
        prompt = Mock(return_value="new-test-input")
        status = Mock()
        with patch("garmin_sync.request", side_effect=[denial, TOKEN.encode(), b"[]"]) as req:
            atlas.personal_feed(FAKE, TODAY, Mock(), notify=status, reprompt=prompt)
            self.assertEqual(req.call_args_list[1].args[1], "ApiKey new-test-input")
        prompt.assert_called_once()
        self.assertIn("SIGNIN-401", status.call_args_list[0].args[0])
        self.assertNotIn("new-test-input", str(status.mock_calls))
        for replacement, count in [("", 1), ("another", 2)]:
            prompt = Mock(return_value=replacement)
            with patch("garmin_sync.request", side_effect=[denial, denial]) as req:
                with self.assertRaisesRegex(atlas.SessionProblem, "SIGNIN-401"):
                    atlas.personal_feed(FAKE, TODAY, Mock(), reprompt=prompt)
                self.assertEqual(req.call_count, count)
            prompt.assert_called_once()

    def test_certificate_errors_are_not_retried(self):
        error = atlas.urllib.error.URLError(atlas.ssl.SSLCertVerificationError(FAKE))
        with patch("garmin_sync.request", side_effect=error) as req:
            with self.assertRaisesRegex(atlas.SessionProblem, "SIGNIN-NETWORK"):
                atlas.personal_feed(FAKE, TODAY, Mock())
        req.assert_called_once()

    @patch("time.sleep")
    def test_network_and_token_failures_are_distinct(self, sleep):
        for response, code in [(TimeoutError(FAKE), "SIGNIN-NETWORK"), (b"{}", "SIGNIN-RESPONSE")]:
            with patch("garmin_sync.request", side_effect=[response, response]):
                with self.assertRaises(atlas.SessionProblem) as caught:
                    atlas.personal_feed(FAKE, TODAY, Mock())
                self.assertIn(code, str(caught.exception))
                self.assertNotIn(FAKE, str(caught.exception))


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
        def mock_feed(key, today, progress, *, check, notify, reprompt):
            check()
            notify("Connected")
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
            {"status": "Connected"}, {"done": 0, "total": 0}, {"feed": {"version": 5, "activities": []}}])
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

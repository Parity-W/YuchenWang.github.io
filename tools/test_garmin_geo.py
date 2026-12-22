import datetime as dt
import math
import unittest

from garmin_geo import CITIES, city, generalized_route, public, valid_route


def record(lon, lat=22.31):
    return {"position_long": round(lon * 2**31 / 180),
            "position_lat": round(lat * 2**31 / 180),
            "heart_rate": 122, "unknown": "do not publish"}


def straight(count=250, lon=114.1704):
    # About ten metres per sample at this latitude.
    return [record(lon + i * .0001) for i in range(count + 1)]


class TestGeo(unittest.TestCase):
    def test_privacy_is_opt_in(self):
        for rule in [None, "", [], {}, "public", {"typeKey": "Public"},
                     {"typeKey": "private"}, {"typeKey": "subscribers"},
                     {"typeKey": "groups"}, {"typeKey": True}]:
            row = {"privacy": rule, "locationName": "Hong Kong", "startLatitude": 22.31,
                   "startLongitude": 114.17}
            self.assertFalse(public(row))
            self.assertIsNone(city(row))
        self.assertFalse(public(None))
        self.assertTrue(public({"privacy": {"typeKey": "public"}}))

    def test_conflicting_numeric_visibility_never_opens_a_run(self):
        for flag in (False, True, "1", 2, 3, 4, None):
            self.assertFalse(public({"privacy":{"typeKey":"public", "typeId":flag}}))
        self.assertTrue(public({"privacy":{"typeKey":"public", "typeId":1}}))

    def test_city_only(self):
        allowed = {"privacy": {"typeKey": "public"}, "activityName": "London"}
        for raw, label in [("九龍, 香港", "Hong Kong"), ("广州市", "Guangzhou"),
                           ("深圳市，广东省", "Shenzhen"), (" CENTRAL, hong kong ", "Hong Kong"),
                           ("New York City", "New York"), ("Hong Kong, Shenzhen", None),
                           ("exact address", None), ("Hong Kong<script>", None),
                           (None, None), (["Paris"], None)]:
            self.assertEqual(city(dict(allowed, locationName=raw)), label)
        for label in CITIES:
            self.assertEqual(city(dict(allowed, locationName=label)), label)
        for lon, lat, label in [(114.17, 22.31, "Hong Kong"), (114.06, 22.54, "Shenzhen"),
                                (113.28, 23.13, "Guangzhou"), (114.08, 22.5, None),
                                (0, 0, None), (114.0, None, None), ("114", 22.4, None),
                                (114.17, float("nan"), None), (114.17, 180, None)]:
            self.assertEqual(city(dict(allowed, startLongitude=lon, startLatitude=lat)), label)
        self.assertIsNone(city(dict(allowed, locationName="Shenzhen", startLongitude=114.17,
                                    startLatitude=22.31)))

    def test_wire_shape_limits(self):
        self.assertTrue(valid_route([]))
        self.assertTrue(valid_route([[[114100, 22300], [114101, 22301]]]))
        for value in [None, {}, [None], [[]], [[[114000, 22300]]],
                      [[[1000, 2000], [1001, 2000]]] * 257]:
            self.assertFalse(valid_route(value))
        for point in [None, {}, [0, 0], [True, 2000], [1001.0, 2000], [1000, 2000],
                      [1001, 2000, 9], [180001, 2000], [1001, -90001], [1500, 2000]]:
            self.assertFalse(valid_route([[[1000, 2000], point]]))

    def test_missing_or_invalid_endpoints_fail_closed(self):
        for value in [None, [], {}, straight(80)]:
            self.assertEqual(generalized_route(value), [])
        for bad in [{}, None, record(0, 0), record(114, 94),
                    dict(record(114), position_long=2**31-1),
                    dict(record(114), position_lat=False), record(135)]:
            records = straight()
            for track in [[bad] + records, records + [bad]]:
                self.assertEqual(generalized_route(track), [])

    def test_trim_and_round_both_ends(self):
        route = generalized_route(straight())
        self.assertTrue(valid_route(route))
        self.assertEqual(len(route), 1)
        # 114.175 is under 500 m from the true start at 114.1704, even
        # though the raw sample which rounded there may have been outside.
        self.assertGreaterEqual(route[0][0][0], 114176)
        self.assertLessEqual(route[0][-1][0], 114190)
        self.assertTrue(all(lat == 22310 for lon, lat in route[0]))

    def test_discontinuities_remain_separate(self):
        for bad in [{}, record(128), record(114.1829, -22.31)]:
            track = straight()
            track[125] = bad
            route = generalized_route(track)
            self.assertTrue(valid_route(route))
            self.assertEqual(len(route), 2)
        for shift in [120, -12]:
            track = straight()
            for i, sample in enumerate(track):
                sample["timestamp"] = dt.datetime(2026, 1, 1) + dt.timedelta(
                    seconds=i + (shift if i > 125 else 0))
            self.assertEqual(len(generalized_route(track)), 2)

    def test_revisiting_start_redacts_the_middle(self):
        leg = straight(160)
        loop = leg + leg[-2::-1]
        route = generalized_route(loop + loop[1:])
        self.assertTrue(valid_route(route))
        self.assertEqual(len(route), 2)
        self.assertTrue(all(lon >= 114176 for segment in route for lon, lat in segment))

    def test_revisiting_finish_and_start_redacts_both(self):
        leg = straight(160)
        route = generalized_route(leg + leg[-2::-1] + leg[1:])
        self.assertTrue(valid_route(route))
        self.assertEqual(len(route), 3)
        for segment in route:
            for lon, lat in segment:
                self.assertGreaterEqual(lon, 114176)
                self.assertLessEqual(lon, 114181)

    def test_nearby_chords_cannot_cross_the_exclusion_zone(self):
        # A point near the fence can round into it, or a chord can cross it.
        def circle():
            return [record(114.17 + .00525 * math.cos(i * math.pi / 100),
                           22.31 + .00486 * math.sin(i * math.pi / 100)) for i in range(201)]
        leg = straight(53, 114.17)
        route = generalized_route(leg + circle() * 2 + leg[::-1])
        self.assertTrue(route)
        self.assertTrue(valid_route(route))
        for segment in route:
            for (x1, y1), (x2, y2) in zip(segment, segment[1:]):
                for t in [0, .25, .5, .75, 1]:
                    x = x1 + t * (x2 - x1) - 114170
                    y = y1 + t * (y2 - y1) - 22310
                    self.assertGreater(math.hypot(x * 103, y * 111), 500)

    def test_long_run_is_bounded(self):
        route = generalized_route(straight(7000))
        self.assertTrue(route)
        self.assertTrue(valid_route(route))
        self.assertLessEqual(sum(map(len, route)), 512)
        self.assertGreater(route[-1][-1][0], 114860)

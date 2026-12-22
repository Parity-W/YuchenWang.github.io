import unittest

from garmin_geo import CITIES, NAMED_CITIES, city, public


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
        for label in NAMED_CITIES:
            self.assertEqual(city(dict(allowed, locationName=label)), label)
        for lon, lat, label in [(114.17, 22.31, "Hong Kong"), (114.06, 22.54, "Shenzhen"),
                                (113.28, 23.13, "Guangzhou"), (114.08, 22.5, "Hong Kong"),
                                (0, 0, None), (114.0, None, None), ("114", 22.4, None),
                                (114.17, float("nan"), None), (114.17, 180, None)]:
            self.assertEqual(city(dict(allowed, startLongitude=lon, startLatitude=lat)), label)
        self.assertIsNone(city(dict(allowed, locationName="Shenzhen", startLongitude=114.17,
                                    startLatitude=22.31)))

    def test_city_boundaries(self):
        self.assertGreater(len(CITIES), 300)
        for lon, lat, result in [(116.4,39.9,"Beijing"), (104.07,30.67,"Chengdu"),
                                 (114.30,30.59,"Wuhan"), (120.13,30.27,"Hangzhou"),
                                 (120.16,30.27,None),  # cell intersects a boundary
                                 (138.0,34.0,None), (-55,0,None)]:
            row = {"privacy":{"typeKey":"private"}, "startLongitude":lon, "startLatitude":lat}
            self.assertEqual(city(row, approved=True), result)
            self.assertIsNone(city(row))

    def test_city_only_with_approval(self):
        for flag in ("private", "subscribers", "groups"):
            row = {"privacy":{"typeKey":flag}, "locationName":"九龍"}
            self.assertIsNone(city(row))
            self.assertEqual(city(row, approved=True), "Hong Kong")
        for flag in ("other", None):
            self.assertIsNone(city({"privacy":{"typeKey":flag}, "locationName":"London"}, approved=True))
        row = {"privacy":{"typeKey":"private"}, "startLongitude":114.137, "startLatitude":22.495}
        self.assertEqual(city(row, approved=True), "Hong Kong")
        self.assertIsNone(city({**row, "locationName":"London"}, approved=True))
        self.assertIsNone(city({"privacy":{"typeKey":"private"}, "locationName":"An address"}, approved=True))

if __name__ == "__main__":
    unittest.main()

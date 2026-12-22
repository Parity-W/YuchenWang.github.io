"""Resolve approved city labels locally without returning any Garmin coordinates."""
import json
import re
from functools import lru_cache
from pathlib import Path

NAMED_CITIES = frozenset((
    "Hong Kong", "Shenzhen", "Guangzhou", "Macau", "Zhuhai", "Beijing", "Shanghai",
    "Chengdu", "Hangzhou", "Nanjing", "Wuhan", "Xiamen", "Taipei", "Singapore", "Tokyo",
    "Osaka", "Seoul", "Sydney", "London", "Paris", "Berlin", "Boston", "Chicago",
    "New York", "San Francisco", "Los Angeles", "Vancouver", "Toronto",
))
_GRID = json.loads(Path(__file__).with_name("city_grid.json").read_text("utf8"))
CITIES = NAMED_CITIES.union(_GRID)
_NAMES = {name.casefold(): name for name in NAMED_CITIES}
_NAMES.update({
    "香港": "Hong Kong", "香港特別行政區": "Hong Kong", "香港特别行政区": "Hong Kong",
    "hong kong sar": "Hong Kong", "hong kong island": "Hong Kong",
    "kowloon": "Hong Kong", "九龍": "Hong Kong", "九龙": "Hong Kong",
    "new territories": "Hong Kong", "新界": "Hong Kong",
    "深圳": "Shenzhen", "廣州": "Guangzhou", "广州": "Guangzhou",
    "macao": "Macau", "澳門": "Macau", "澳门": "Macau", "珠海": "Zhuhai",
    "北京": "Beijing", "上海": "Shanghai", "成都": "Chengdu", "杭州": "Hangzhou",
    "南京": "Nanjing", "武汉": "Wuhan", "武漢": "Wuhan", "厦门": "Xiamen",
    "廈門": "Xiamen", "台北": "Taipei", "臺北": "Taipei", "新加坡": "Singapore",
    "東京": "Tokyo", "大阪": "Osaka", "서울": "Seoul", "new york city": "New York",
})


def public(row):
    rule = row.get("privacy") if isinstance(row, dict) else None
    # Reject contradictory rule IDs even when the text claims public access.
    return (isinstance(rule, dict) and rule.get("typeKey") == "public"
            and ("typeId" not in rule or type(rule["typeId"]) is int and rule["typeId"] == 1))


def restricted(row):
    rule = row.get("privacy") if isinstance(row, dict) else None
    return isinstance(rule, dict) and rule.get("typeKey") in ("private", "subscribers", "groups")


@lru_cache(maxsize=1)
def _land():
    # Existing government district polygons in the Share guide's local grid.
    path = Path(__file__).resolve().parents[1] / "run" / "hong-kong.json"
    return json.loads(path.read_text("utf8"))["land"]


def _hong_kong(lon, lat):
    if not (113.8 <= lon <= 114.5 and 22.13 <= lat <= 22.57):
        return False
    x, y = (lon - 113.8) * 10300, (22.57 - lat) * 11100
    for ring in _land():
        inside = False
        x1, y1 = ring[-2:]
        for i in range(0, len(ring), 2):
            x2, y2 = ring[i:i+2]
            if (y1 > y) != (y2 > y) and x < (x2-x1) * (y-y1) / (y2-y1) + x1:
                inside = not inside
            x1, y1 = x2, y2
        if inside:
            return True
    return False


@lru_cache(maxsize=1)
def _spans():
    # Public city interiors only. The grid contains no activity data.
    lookup = {}
    for city_name, spans in _GRID.items():
        for y, left, right in spans:
            lookup.setdefault(y, []).append((left, right, city_name))
    return lookup


def _interior(lon, lat):
    x = int(lon * 20)
    for left, right, name in _spans().get(int(lat * 20), []):
        if left <= x <= right:
            return name
    return None


def city(row, *, approved=False):
    """Only return known city names, never free text, addresses or GPS."""
    if not (public(row) or (approved and restricted(row))):
        return None
    name = row.get("locationName")
    tokens = re.split("[,，]", name.casefold()) if isinstance(name, str) else []
    matches = {_NAMES.get(token.strip().removesuffix("市")) for token in tokens}
    matches.discard(None)
    if len(matches) > 1:
        return None
    named = next(iter(matches), None)
    lon, lat = row.get("startLongitude"), row.get("startLatitude")
    if lon is None or lat is None or lon == lat == 0:
        return named
    if (type(lon) not in (int, float) or type(lat) not in (int, float)
            or not -180 <= lon <= 180 or not -90 <= lat <= 90):
        return None
    inferred = None
    if _hong_kong(lon, lat):
        inferred = "Hong Kong"
    elif 113.87 <= lon <= 114.23 and 22.55 <= lat <= 22.68:
        inferred = "Shenzhen"
    elif 114.03 <= lon <= 114.12 and 22.535 <= lat < 22.55:
        inferred = "Shenzhen"
    elif 113.23 <= lon <= 113.44 and 23.05 <= lat <= 23.23:
        inferred = "Guangzhou"
    else:
        inferred = _interior(lon, lat)
    if named and inferred and named != inferred:
        return None
    return named or inferred

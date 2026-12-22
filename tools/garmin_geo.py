"""Limit Garmin public metadata to known cities and endpoint-redacted route segments."""
import datetime as dt
import math
import re

CITIES = frozenset((
    "Hong Kong", "Shenzhen", "Guangzhou", "Macau", "Zhuhai", "Beijing", "Shanghai",
    "Chengdu", "Hangzhou", "Nanjing", "Wuhan", "Xiamen", "Taipei", "Singapore", "Tokyo",
    "Osaka", "Seoul", "Sydney", "London", "Paris", "Berlin", "Boston", "Chicago",
    "New York", "San Francisco", "Los Angeles", "Vancouver", "Toronto",
))
_NAMES = {name.casefold(): name for name in CITIES}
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


def city(row):
    """Resolve locally. Never return an arbitrary Garmin label or send a geocoding request."""
    if not public(row):
        return None
    name = row.get("locationName")
    tokens = re.split("[,，]", name.casefold()) if isinstance(name, str) else []
    matches = {_NAMES.get(token.strip().removesuffix("市")) for token in tokens}
    matches.discard(None)
    if len(matches) > 1:
        return None
    named = next(iter(matches), None)
    lon, lat = row.get("startLongitude"), row.get("startLatitude")
    if lon is None and lat is None:
        return named
    if (type(lon) not in (int, float) or type(lat) not in (int, float)
            or not -180 <= lon <= 180 or not -90 <= lat <= 90 or (lon == lat == 0)):
        return None
    # Conservative core areas. Leave a gap at the Hong Kong / Shenzhen border.
    inferred = None
    if (113.85 <= lon <= 114.39 and 22.19 <= lat <= 22.42
            or 114.12 <= lon <= 114.30 and 22.42 < lat <= 22.49):
        inferred = "Hong Kong"
    elif 113.87 <= lon <= 114.23 and 22.535 <= lat <= 22.68:
        inferred = "Shenzhen"
    elif 113.23 <= lon <= 113.44 and 23.05 <= lat <= 23.23:
        inferred = "Guangzhou"
    if named and inferred and named != inferred:
        return None
    return named or inferred


# Keep a margin beyond the 500 m minimum for spherical distance approximations.
_BUFFER = 510
_MAX_POINTS = 512
_MAX_EDGE = 400


def _position(record):
    if not isinstance(record, dict):
        return None
    x, y = record.get("position_long"), record.get("position_lat")
    # SDK Record coordinates are signed semicircles, unlike activity summaries.
    if (type(x) is not int or type(y) is not int or not -(2**31) <= x < 2**31 - 1
            or abs(y) > 2**30 or x == y == 0):
        return None
    return x * 180 / 2**31, y * 180 / 2**31


def _metres(a, b):
    dx = math.radians(b[0] - a[0])
    dy = math.radians(b[1] - a[1])
    h = math.sin(dy / 2)**2 + math.cos(math.radians(a[1])) * math.cos(
        math.radians(b[1])) * math.sin(dx / 2)**2
    return 12_742_000 * math.asin(min(1, math.sqrt(h)))


def _continuous(previous, current, length):
    if length > 200:
        return False
    a, b = previous.get("timestamp"), current.get("timestamp")
    if a is None and b is None:
        return True
    if isinstance(a, dt.datetime) and isinstance(b, dt.datetime) and a.tzinfo == b.tzinfo:
        seconds = (b - a).total_seconds()
    elif type(a) in (float, int) and type(b) in (float, int):
        seconds = b - a
    else:
        return False
    return 0 < seconds <= 60 and length <= 14 * seconds + 10


def _degrees(cell):
    return cell[0] / 1000, cell[1] / 1000


def _edge_ok(left, right, endpoints=()):
    if left == right or abs(left[0] - right[0]) > 180000:
        return False
    a, b = _degrees(left), _degrees(right)
    length = _metres(a, b)
    # Triangle inequality protects the whole line, including chords after thinning.
    return length <= _MAX_EDGE and all(
        _metres(a, p) + _metres(b, p) >= 2 * _BUFFER + length for p in endpoints)


def valid_route(value):
    """Validate the public wire format. Only the original FIT can verify redaction."""
    if not isinstance(value, list):
        return False
    count = 0
    for segment in value:
        if not isinstance(segment, list) or not 2 <= len(segment) <= _MAX_POINTS - count:
            return False
        count += len(segment)
        for i, cell in enumerate(segment):
            if (not isinstance(cell, list) or len(cell) != 2
                    or any(type(v) is not int for v in cell)
                    or abs(cell[0]) > 180000 or abs(cell[1]) > 90000 or cell == [0, 0]
                    or i and not _edge_ok(segment[i-1], cell)):
                return False
    return True


def _bounded(segments, endpoints):
    # Never merge separate segments, or cut corners through either hidden area.
    excess = sum(map(len, segments)) - _MAX_POINTS
    while excess > 0:
        before = excess
        for n, segment in enumerate(segments):
            kept = [segment[0]]
            for i in range(1, len(segment)-1):
                # At most every other point per pass, including on tight loops.
                if i % 2 and excess and _edge_ok(kept[-1], segment[i+1], endpoints):
                    excess -= 1
                else:
                    kept.append(segment[i])
            segments[n] = kept + [segment[-1]]
        if excess == before:
            return []
    return segments


def generalized_route(records):
    """For public activities only. Return segments of integer [lon, lat] thousandths."""
    if not isinstance(records, (list, tuple)) or len(records) < 3:
        return []
    endpoints = (_position(records[0]), _position(records[-1]))
    if None in endpoints:
        return []
    # Track distance only on continuous stretches. Gaps contribute no mileage.
    samples = []
    total, previous = 0, None
    for i, record in enumerate(records):
        point = _position(record)
        if point is not None and previous is not None:
            step = _metres(previous, point)
            if _continuous(records[i-1], record, step):
                total += step
            else:
                samples.append(None)
        samples.append((point, total) if point is not None else None)
        previous = point
    if total <= 2 * _BUFFER or samples[1] is None or samples[-2] is None:
        return []

    segments, segment = [], []
    for sample in samples:
        if sample is None:
            segment = []
            continue
        point, distance = sample
        cell = [round(v * 1000) for v in point]
        if (min(distance, total-distance) < _BUFFER or cell == [0, 0]
                or any(_metres(position, end) < _BUFFER
                       for end in endpoints for position in (point, _degrees(cell)))):
            segment = []
            continue
        if segment and segment[-1] == cell:
            continue
        if segment and not _edge_ok(segment[-1], cell, endpoints):
            segment = []
        segment.append(cell)
        if len(segment) == 2:
            segments.append(segment)
    return _bounded(segments, endpoints)

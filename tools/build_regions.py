"""Build the two Journey map layers. No activity data is used.

Run python -B tools/build_regions.py chn_admin_boundaries.geojson.zip
Optionally pass a local copy of ne_10m_admin_0_countries.geojson as argument 2.

Mainland cities from OCHA China Subnational Administrative Boundaries (HDX
COD-AB, version 01, 22 February 2024), https://data.humdata.org/dataset/cod-ab-chn
CC BY-IGO 3.0 https://creativecommons.org/licenses/by/3.0/igo/
Selected exterior polygons are rounded for display.
Hong Kong coastline © HKSAR Government, Census and Statistics Department,
DATA.GOV.HK. Adjacent land districts from run/hong-kong.json are dissolved
and simplified. Macau from Natural Earth, public domain, 1:10m, v5.1.2.
"""
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import sys
from urllib.request import urlopen
from zipfile import ZipFile

from build_cities import SHA256

RUN = Path(__file__).resolve().parents[1] / "run"
NATURAL_EARTH = ("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/"
                 "v5.1.2/geojson/ne_10m_admin_0_countries.geojson")
NE_SHA256 = "239eec57ac17f100a11e2536cffc56752c318b50ae765b0918ff7aab4ce8f255"
# https://www.bayarea.gov.hk/en/about/overview.html
GUANGDONG = ("Guangzhou", "Shenzhen", "Zhuhai", "Foshan", "Huizhou",
             "Dongguan", "Zhongshan", "Jiangmen", "Zhaoqing")


def simplify(line):
    """Retain the coastline to within 15 grid units (about 150 m)."""
    x, y = line[0]
    dx, dy = line[-1][0] - x, line[-1][1] - y
    norm = dx*dx + dy*dy
    maximum, split = 15**2, None
    for i, (a, b) in enumerate(line[1:-1], 1):
        u, v = a-x, b-y
        t = min(1, max(0, (u*dx + v*dy) / norm)) if norm else 0
        distance = (u-dx*t)**2 + (v-dy*t)**2
        if distance > maximum:
            maximum, split = distance, i
    if split is None:
        return [line[0], line[-1]]
    return simplify(line[:split+1])[:-1] + simplify(line[split:])


def hong_kong():
    # The source is a set of consistently oriented, closed district rings.
    # Oppositely directed copies of one edge mark a district's shared border.
    land = json.loads((RUN / "hong-kong.json").read_text("utf8"))["land"]
    rings = [list(zip(row[::2], row[1::2])) for row in land]
    edges = {(a,b) for ring in rings for a,b in zip(ring,ring[1:]) if a != b}
    outgoing = defaultdict(list)
    for a,b in sorted(edges):
        if (b,a) not in edges:
            outgoing[a].append(b)
    # Decompose each walk at repeated vertices where islands touch.
    while outgoing:
        path, seen = [], {}
        point = next(iter(outgoing))
        while True:
            if point in seen:
                i = seen[point]
                ring = path[i:] + [point]
                for p in path[i:]:
                    del seen[p]
                del path[i:]
                area = sum(a*d-b*c for (a,b),(c,d) in zip(ring, ring[1:]))
                if area < 0:
                    yield [(113.8+x/10300, 22.57-y/11100) for x,y in simplify(ring)]
                if not path:
                    break
            seen[point] = len(path)
            path.append(point)
            point = outgoing[path[-1]].pop()
            if not outgoing[path[-1]]:
                del outgoing[path[-1]]


def exteriors(feature):
    geometry = feature["geometry"]
    if geometry["type"] != "MultiPolygon":
        raise ValueError("Unexpected source geometry")
    return [polygon[0] for polygon in geometry["coordinates"]]


def compact(rings):
    result = []
    for ring in rings:
        points = []
        for x,y in ring:
            pt = [round(x,4), round(y,4)]
            if not points or pt != points[-1]:
                points.append(pt)
        if len(points) < 4 or points[-1] != points[0]:
            continue
        area = sum(a*d-b*c for (a,b),(c,d) in zip(points, points[1:]))
        if abs(area) > 1e-10:
            result.append(points if area > 0 else points[::-1])
    return result


def build(archive, natural_earth=None):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != SHA256:
        raise ValueError("Unexpected OCHA download")
    with ZipFile(archive) as z:
        features = json.loads(z.read("chn_admin2.geojson"))["features"]
    gba, shanxi = {}, {}
    for feature in features:
        props = feature["properties"]
        name, province = props["adm2_name"], props["adm1_name"]
        if province == "Shanxi Province":
            shanxi[name] = compact(exteriors(feature))
        elif province == "Guangdong Province" and name in GUANGDONG:
            gba[name] = compact(exteriors(feature))

    if natural_earth:
        raw = natural_earth.read_bytes()
    else:
        with urlopen(NATURAL_EARTH, timeout=45) as response:
            raw = response.read()
    if hashlib.sha256(raw).hexdigest() != NE_SHA256:
        raise ValueError("Unexpected Natural Earth download")
    macau, = [f for f in json.loads(raw)["features"] if f["properties"]["ADM0_A3"] == "MAC"]
    gba["Macau"] = compact(exteriors(macau))
    gba["Hong Kong"] = compact(hong_kong())
    regions = {"gba": gba, "shanxi": shanxi}
    for cities in regions.values():
        if len(cities) != 11 or not all(cities.values()):
            raise ValueError("Incomplete regional boundaries")
    data = json.dumps(regions, separators=(",",":"), sort_keys=True, allow_nan=False)
    (RUN / "regions.json").write_bytes((data + "\n").encode("ascii"))


if __name__ == "__main__":
    build(*map(Path, sys.argv[1:]))

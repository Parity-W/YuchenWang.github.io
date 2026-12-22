"""Build offline city lookup from OCHA China Subnational Administrative Boundaries.

https://data.humdata.org/dataset/cod-ab-chn, version 01, 22 Feb 2024.
CC BY-IGO 3.0, https://creativecommons.org/licenses/by/3.0/igo/
Convert only city polygons to interior cells and round public map center points.
Run with the original chn_admin_boundaries.geojson.zip as the only argument.
"""
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import re
import sys
from zipfile import ZipFile

SHA256 = "43d3276ae1dff849fbc4d4e2d3f6d413e90322138e5696f1bb4e967b815db974"
TOOLS = Path(__file__).resolve().parent
SCALE = 20  # 0.05 degree cells. Omit all cells intersecting an edge.


def cells(polygon):
    # Scan each row through its middle using even-odd parity, including holes.
    cuts = defaultdict(list)
    edge = defaultdict(set)
    for ring in polygon:
        for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
            x1, y1, x2, y2 = x1*SCALE, y1*SCALE, x2*SCALE, y2*SCALE
            if y1 > y2:
                x1, y1, x2, y2 = x2, y2, x1, y1
            lo, hi = math.floor(min(x1,x2)), math.floor(max(x1,x2))
            for row in range(math.floor(y1), math.floor(y2)+1):
                # Exclude the bounding box of every edge segment, even if
                # it misses the scanline itself.
                edge[row].update(range(lo, hi+1))
                if y1 <= row+.5 < y2:
                    cuts[row].append(x1 + (row+.5-y1)*(x2-x1)/(y2-y1))
    for row, xs in cuts.items():
        xs.sort()
        for a, b in zip(xs[::2], xs[1::2]):
            for x in range(math.floor(a)+1, math.floor(b)):
                if x not in edge[row]:
                    yield row, x


def build(archive):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != SHA256:
        raise ValueError("Unexpected OCHA download")
    with ZipFile(archive) as z:
        areas = json.loads(z.read("chn_admin2.geojson"))["features"]
        centers = {f["properties"]["pcode"]:f["geometry"]["coordinates"]
                   for f in json.loads(z.read("chn_adminpoints.geojson"))["features"]}
    count = Counter(f["properties"]["adm2_name"] for f in areas)
    grid, points = {}, {}
    for f in areas:
        props = f["properties"]
        raw = props["adm2_name"]
        name = raw.removesuffix(" Municipality").removesuffix(" City")
        if not re.fullmatch("[A-Za-z']+", name):
            continue  # Never derive a county, district or other smaller place.
        if count[raw] > 1:
            name += " (" + props["adm1_name"].removesuffix(" Province") + ")"
        center = centers.get(props["adm2_pcode"])
        if not center or not re.fullmatch("[A-Za-z' ()]+",name):
            continue
        points[name] = [round(t,2) for t in center]
        for polygon in f["geometry"]["coordinates"]:
            for cell in cells(polygon):
                if cell in grid and grid[cell] != name:
                    grid[cell] = None
                else:
                    grid[cell] = name
    rows = defaultdict(list)
    for (row,x),name in sorted(grid.items()):
        if not name:
            continue
        spans = rows[name]
        if spans and spans[-1][0] == row and spans[-1][2]+1 == x:
            spans[-1][2] = x
        else:
            spans.append([row,x,x])
    def pack(data):
        return "{\n" + ",\n".join(json.dumps(name)+":"+json.dumps(data[name],separators=(",",":"))
                                  for name in sorted(data)) + "\n}"
    with (TOOLS/"city_grid.json").open("w",encoding="utf8",newline="\n") as out:
        out.write(pack(rows)+"\n")
    with (TOOLS.parent/"run"/"cities.js").open("w",encoding="utf8",newline="\n") as out:
        out.write("// Rounded public center points from OCHA COD-AB China, CC BY-IGO 3.0. See tools/build_cities.py.\n")
        out.write("const regionalCenters = "+pack({k:points[k] for k in rows})+";\n")
    print(len(rows),"city regions")


if __name__ == "__main__":
    build(Path(sys.argv[1]))

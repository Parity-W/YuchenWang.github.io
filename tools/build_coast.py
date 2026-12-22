"""Rebuild run/coast.json with Python 3.9+ using python -B tools/build_coast.py.

Made with Natural Earth, public domain under https://www.naturalearthdata.com/about/terms-of-use/
The 1:110 million and 1:10 million land layers use the pinned v5.1.2 GeoJSON below.
Hong Kong coastline © HKSAR Government, Census and Statistics Department, DATA.GOV.HK
https://data.gov.hk/en-data/dataset/hk-censtatd-census_geo-2021-population-census-by-dcd

The local layer reuses only the district land polygons from run/hong-kong.json.
The regional layer replaces the global layer inside 104–126° E, 15–32° N.
Each ring is a list of [longitude, latitude] pairs. Close the path when drawing.
"""
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen

RUN = Path(__file__).resolve().parents[1] / 'run'
SOURCE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_{}m_land.geojson'
CHECKSUM = {110: '9e0729ee253ca7d7a5c4ae9395fb1902264c5377c52e224d13dd85010e2835d9',
            10: '1ac90796408bc6ad6911d69448485d3c4dbf2190370080368a09976e1c9f7416'}
REGION = (104, 15, 126, 32)


def land(scale):
    with urlopen(SOURCE.format(scale), timeout=90) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != CHECKSUM[scale]:
        raise ValueError('Unexpected Natural Earth layer')
    for feature in json.loads(data)['features']:
        geometry = feature['geometry']
        rings = geometry['coordinates']
        for polygon in [rings] if geometry['type'] == 'Polygon' else rings:
            yield polygon[0]  # Exterior coastline only.


def clip(points):
    """Intersect a closed polygon with the four edges of REGION."""
    for i, bound in enumerate(REGION):
        if not points:
            break
        axis = i % 2
        output = []
        prev = points[-1]
        for point in points:
            if (point[axis] < bound) != (prev[axis] < bound):
                fraction = (bound - prev[axis]) / (point[axis] - prev[axis])
                cut = [a + fraction * (b - a) for a, b in zip(prev, point)]
                cut[axis] = bound
                output.append(cut)
            if (point[axis] >= bound if i < 2 else point[axis] <= bound):
                output.append(point)
            prev = point
        points = output
    return points


def compact(points, decimals):
    ring = []
    for x, y in points:
        p = (round(x, decimals), round(y, decimals))
        if not ring or ring[-1] != p:
            ring.append(p)
    if ring and ring[0] == ring[-1]:
        ring.pop()
    area = sum(a*d-b*c for (a, b), (c, d) in zip(ring, ring[1:] + ring[:1]))
    if len(ring) < 3 or abs(area) < 1e-10:
        return []
    return ring if area > 0 else ring[::-1]


def nearest(points, x, y):
    i = min(range(len(points)), key=lambda j: (points[j][0]-x)**2 + (points[j][1]-y)**2)
    if abs(points[i][0]-x) > .001 or abs(points[i][1]-y) > .001:
        raise ValueError('Coastline junction changed. Check source maps.')
    return i


def regional():
    # Match the local grid conversion used for the public routes in routes.js.
    grid = json.loads((RUN / 'hong-kong.json').read_text(encoding='utf8'))['land']
    local = [compact([(113.8 + x/10300, 22.57 - y/11100)
                      for x, y in zip(row[::2], row[1::2])], 4) for row in grid]
    # Join the mainland at Sha Tau Kok and Deep Bay. The adjacent land
    # polygons supply the harbour, peninsulas and islands at the finer scale.
    north = max(local, key=lambda p: max(y for x, y in p))
    first = nearest(north, 114.2242, 22.5447)
    north = north[first:] + north[:first]
    border = north[:nearest(north, 114.0797, 22.5273)+1]
    joined = False
    for points in land(10):
        ring = compact(clip(points), 3)
        if not ring:
            continue
        if (114.227, 22.547) in ring:
            # Both land layers use counterclockwise rings. Reverse the
            # shared edge on the mainland to match the district boundary.
            west = nearest(ring, 114.0791, 22.5276)
            east = nearest(ring, 114.2272, 22.5471)
            if west >= east:
                raise ValueError('Unexpected order of mainland junctions')
            ring = ring[:west+1] + border[::-1] + ring[east:]
            joined = True
        elif all(113.82 < x < 114.43 and 22.12 < y < 22.565 for x, y in ring):
            continue  # Replace the small-scale islands with the local polygons.
        yield ring
    if not joined:
        raise ValueError('Hong Kong junction missing')
    yield from local


if __name__ == '__main__':
    world = [compact(points, 2) for points in land(110)]
    coast = {'world': world, 'detail': list(regional())}
    for layer, rings in coast.items():
        print(layer, len(rings), 'rings', sum(map(len, rings)), 'vertices')
    out = RUN / 'coast.json'
    out.write_text(json.dumps(coast, separators=(',', ':')) + '\n', encoding='utf8')
    print(out.stat().st_size, 'bytes')

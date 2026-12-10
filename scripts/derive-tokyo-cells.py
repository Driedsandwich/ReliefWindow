#!/usr/bin/env python3
"""Build the Kyojima public damage inputs using local copies of the source files."""
import argparse
import csv
import json
import math
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

HEADER = {
    "datasets": {
        "SHAKE": {
            "id": "tokyo-2022-damage-estimate/tosin-toubu-chokka/50m",
            "title": "Tokyo Metropolitan Government 2022 damage estimate, 都心東部直下地震, 50 m scenario seismic intensity",
            "license": "CC BY (version unspecified in the source catalog)",
            "attribution": "出典：東京都総務局『震度分布・液状化（令和4年度首都直下型地震等による東京の被害想定結果） 計測震度50mメッシュ別_都心東部直下地震』（https://www.opendata.metro.tokyo.lg.jp/soumu/2_keisokusinndo50m_tosinntoubutyokka.csv）を加工して作成（CC BY）",
        },
        "FRAGILITY": {
            "id": "plateau-2025/13107-sumida/bldg/53394655",
            "title": "PLATEAU 2025 Sumida-ku building model, mesh 53394655",
            "license": "PDL 1.0 (CC BY 4.0 compatible) per the PLATEAU site policy where no separate rights notice applies",
            "attribution": "出典：国土交通省 PLATEAUウェブサイト (https://www.mlit.go.jp/plateau/) を加工して作成",
        },
    },
}
CLASSES = ("1001", "1002", "1003", "1011")
MESH, FIRST_ROW, FIRST_COL, SIZE = "53394655", 5, 2, 6
GML = "{http://www.opengis.net/gml}"
BLDG = "{http://www.opengis.net/citygml/building/2.0}"
METERS_PER_LON = 111320 * math.cos(math.radians(35.71))
METERS_PER_LAT = 110574


def mesh_indices(code):
    p, q = int(code[:2]), int(code[2:4])
    r, s, t, u = map(int, code[4:8])
    # The 1/20 split runs south to north and west to east. This orientation
    # was inferred from intensity smoothness across mesh borders.
    row, col = int(code[8:10]), int(code[10:12])
    return ((p * 8 + r) * 10 + t) * 20 + row, ((q * 8 + s) * 10 + u) * 20 + col


def read_intensities(path, wanted):
    result = {}
    with path.open(encoding="cp932", newline="") as file:
        reader = csv.reader(file)
        next(reader)
        for code, intensity, *_ in (row for row in reader if row):
            code = code.strip()
            if code in wanted:
                if code in result:
                    raise ValueError(f"Duplicate intensity for mesh {code}")
                value = float(intensity)
                if not math.isfinite(value):
                    raise ValueError(f"Invalid intensity for mesh {code}")
                result[code] = value
    missing = wanted - result.keys()
    if missing:
        raise ValueError(f"Missing intensities: {', '.join(sorted(missing))}")
    return result


def ring_points(ring):
    pos_list = ring.find(f"{GML}posList")
    if pos_list is not None:
        dimension = int(pos_list.get("srsDimension", ring.get("srsDimension", "3")))
        coords = list(map(float, (pos_list.text or "").split()))
        if dimension not in (2, 3) or len(coords) % dimension:
            raise ValueError("Invalid GML coordinate dimension")
        points = [tuple(coords[i:i + dimension]) for i in range(0, len(coords), dimension)]
    else:
        points = [tuple(map(float, (pos.text or "").split())) for pos in ring.findall(f"{GML}pos")]
    return points[:-1] if points and points[0] == points[-1] else points


def polygon_footprint(points):
    if len(points) < 3:
        return None
    # EPSG:6697 lists latitude, longitude, height. Shift before the shoelace sum.
    lat_origin, lon_origin = points[0][:2]
    xy = [(lon - lon_origin, lat - lat_origin) for lat, lon, *_ in points]
    edges = [(x, y, u, v, x * v - u * y) for (x, y), (u, v) in zip(xy, xy[1:] + xy[:1])]
    twice_area = math.fsum(cross for _, _, _, _, cross in edges)
    if twice_area == 0:
        return None
    lat = lat_origin + math.fsum((y + v) * cross for _, y, _, v, cross in edges) / (3 * twice_area)
    lon = lon_origin + math.fsum((x + u) * cross for x, _, u, _, cross in edges) / (3 * twice_area)
    return abs(twice_area) * METERS_PER_LAT * METERS_PER_LON / 2, lat, lon


def footprint(building):
    exterior = f".//{GML}exterior/{GML}LinearRing"
    for tag in ("lod0FootPrint", "lod0RoofEdge"):
        polygons = (polygon_footprint(ring_points(ring))
                    for node in building.findall(f"./{BLDG}{tag}") for ring in node.findall(exterior))
        parts = [part for part in polygons if part is not None]
        if parts:
            area = math.fsum(part[0] for part in parts)
            return (area, math.fsum(a * lat for a, lat, _ in parts) / area,
                    math.fsum(a * lon for a, _, lon in parts) / area)
    rings = [ring_points(ring) for ring in building.findall(exterior)]
    rings = [points for points in rings if points and len(points[0]) == 3]
    rings.sort(key=lambda points: math.fsum(point[2] for point in points) / len(points))
    for points in rings:
        part = polygon_footprint(points)
        if part is not None:
            return part
    return None


def building_areas(path, indices):
    areas = {code: {cls: [] for cls in CLASSES} for code in indices.values()}
    stack = []
    for event, element in ET.iterparse(path, events=("start", "end")):
        if event == "start":
            stack.append(element)
            continue
        stack.pop()
        if element.tag != f"{BLDG}Building":
            continue
        result = footprint(element)
        if result is not None:
            area, lat, lon = result
            code = indices.get((math.floor(lat * 2400), math.floor((lon - 100) * 1600)))
            if code is not None:
                cls = next((node.text.strip() for node in element.iter()
                            if node.tag.rsplit("}", 1)[-1] == "fireproofStructureType" and node.text), "1011")
                if cls not in CLASSES:
                    raise ValueError(f"Unexpected fireproofStructureType {cls} in mesh {code}")
                areas[code][cls].append(area)
        if stack:
            stack[-1].remove(element)
        element.clear()
    return areas


def derive(csv_path, gml_path):
    codes = [f"{MESH}{FIRST_ROW + row:02d}{FIRST_COL + col:02d}"
             for row in range(SIZE) for col in range(SIZE)]
    intensities = read_intensities(csv_path, set(codes))
    areas = building_areas(gml_path, {mesh_indices(code): code for code in codes})
    cells = []
    for i, code in enumerate(codes):
        y, x = mesh_indices(code)
        by_class = areas[code]
        cells.append({
            "mesh_code": code, "row": i // SIZE, "col": i % SIZE, "Y": y, "X": x,
            "sw_lat": y / 2400, "sw_lon": 100 + x / 1600,
            "ne_lat": (y + 1) / 2400, "ne_lon": 100 + (x + 1) / 1600,
            "intensity_tosin_toubu_chokka": intensities[code],
            "buildings": {
                "count": sum(map(len, by_class.values())),
                "footprint_area_m2": round(math.fsum(a for group in by_class.values() for a in group), 1),
                "by_fireproof_class": {
                    cls: {"count": len(group), "footprint_area_m2": round(math.fsum(group), 1)}
                    for cls, group in by_class.items()
                },
            },
        })
    return {"header": HEADER, "cells": cells}


def differences(expected, actual, path="$"):
    if isinstance(expected, dict) and isinstance(actual, dict):
        for key in sorted(expected.keys() | actual.keys()):
            field = f"{path}.{key}"
            if key not in expected:
                yield f"{field}: unexpected {actual[key]!r}"
            elif key not in actual:
                yield f"{field}: missing (expected {expected[key]!r})"
            else:
                yield from differences(expected[key], actual[key], field)
    elif isinstance(expected, list) and isinstance(actual, list):
        if len(expected) != len(actual):
            yield f"{path}: expected {len(expected)} items, derived {len(actual)}"
        for i, (old, new) in enumerate(zip(expected, actual)):
            yield from differences(old, new, f"{path}[{i}]")
    elif expected != actual:
        yield f"{path}: expected {expected!r}, derived {actual!r}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, help="Tokyo scenario CSV (Shift_JIS)")
    parser.add_argument("gml", type=Path, help="PLATEAU building GML (EPSG:6697)")
    output = parser.add_mutually_exclusive_group()
    output.add_argument("--output", type=Path, help="write JSON here (default: stdout)")
    output.add_argument("--check", type=Path, help="compare against an existing JSON file")
    args = parser.parse_args()
    try:
        derived = derive(args.csv, args.gml)
        if args.check:
            expected = json.loads(args.check.read_text(encoding="utf-8"))
            changes = list(differences(expected, derived))
            if changes:
                print(*changes, sep="\n")
                return 1
            print(f"{args.check}: matches all {len(derived['cells'])} cells and dataset metadata.")
        else:
            contents = json.dumps(derived, ensure_ascii=False, indent=2) + "\n"
            if args.output:
                args.output.write_text(contents, encoding="utf-8")
            else:
                sys.stdout.write(contents)
    except (OSError, ValueError, ET.ParseError, StopIteration) as error:
        parser.exit(2, f"{parser.prog}: {error}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Extract PLATEAU building footprints and measured heights for the 36 Kyojima blocks.

Reads a local copy of the PLATEAU 2025 Sumida-ku building GML (mesh 53394655, EPSG:6697)
and data/tokyo/kyojima-cells.json, and writes data/tokyo/kyojima-buildings.json for the
3D view. Coordinates are metres east (x) and north (y) of the south-west corner of the
6 x 6 block grid. Buildings without a measured height are left out and counted.
"""
import argparse
import json
import math
import xml.etree.ElementTree as ET
from pathlib import Path

GML = "{http://www.opengis.net/gml}"
BLDG = "{http://www.opengis.net/citygml/building/2.0}"
METERS_PER_LON = 111320 * math.cos(math.radians(35.71))
METERS_PER_LAT = 110574
ROOT = Path(__file__).resolve().parent.parent


def ring_points(ring):
    pos_list = ring.find(f"{GML}posList")
    if pos_list is not None:
        dimension = int(pos_list.get("srsDimension", ring.get("srsDimension", "3")))
        coords = list(map(float, (pos_list.text or "").split()))
        points = [tuple(coords[i:i + dimension]) for i in range(0, len(coords), dimension)]
    else:
        points = [tuple(map(float, (pos.text or "").split())) for pos in ring.findall(f"{GML}pos")]
    return points[:-1] if points and points[0] == points[-1] else points


def footprint_rings(building):
    exterior = f".//{GML}exterior/{GML}LinearRing"
    for tag in ("lod0FootPrint", "lod0RoofEdge"):
        rings = [ring_points(ring) for node in building.findall(f"./{BLDG}{tag}") for ring in node.findall(exterior)]
        rings = [r for r in rings if len(r) >= 3]
        if rings:
            return rings
    return []


def area_centroid(xy):
    edges = [(x, y, u, v, x * v - u * y) for (x, y), (u, v) in zip(xy, xy[1:] + xy[:1])]
    twice = math.fsum(c for *_, c in edges)
    if twice == 0:
        return 0.0, None
    cx = math.fsum((x + u) * c for x, _, u, _, c in edges) / (3 * twice)
    cy = math.fsum((y + v) * c for _, y, _, v, c in edges) / (3 * twice)
    return abs(twice) / 2, (cx, cy)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gml", type=Path, help="PLATEAU building GML (EPSG:6697)")
    parser.add_argument("--output", type=Path, default=ROOT / "data/tokyo/kyojima-buildings.json")
    args = parser.parse_args()

    cells = json.loads((ROOT / "data/tokyo/kyojima-cells.json").read_text())
    lat0 = min(c["sw_lat"] for c in cells["cells"])
    lon0 = min(c["sw_lon"] for c in cells["cells"])
    boxes = {c["mesh_code"]: ((c["sw_lon"] - lon0) * METERS_PER_LON, (c["sw_lat"] - lat0) * METERS_PER_LAT,
                              (c["ne_lon"] - lon0) * METERS_PER_LON, (c["ne_lat"] - lat0) * METERS_PER_LAT)
             for c in cells["cells"]}
    by_index = {(math.floor(c["sw_lat"] * 2400 + 0.5), math.floor((c["sw_lon"] - 100) * 1600 + 0.5)): c["mesh_code"]
                for c in cells["cells"]}

    buildings, skipped_no_height, seen = [], 0, 0
    stack = []
    for event, element in ET.iterparse(args.gml, events=("start", "end")):
        if event == "start":
            stack.append(element)
            continue
        stack.pop()
        if element.tag == f"{BLDG}Building":
            seen += 1
            rings = footprint_rings(element)
            if rings:
                polys, total, sx, sy = [], 0.0, 0.0, 0.0
                for ring in rings:
                    xy = [((lon - lon0) * METERS_PER_LON, (lat - lat0) * METERS_PER_LAT) for lat, lon, *_ in ring]
                    area, centre = area_centroid(xy)
                    if centre is None:
                        continue
                    polys.append(xy)
                    total += area
                    sx += area * centre[0]
                    sy += area * centre[1]
                if polys and total > 0:
                    cx, cy = sx / total, sy / total
                    lat = lat0 + cy / METERS_PER_LAT
                    lon = lon0 + cx / METERS_PER_LON
                    code = by_index.get((math.floor(lat * 2400), math.floor((lon - 100) * 1600)))
                    if code is not None:
                        height_node = element.find(f"./{BLDG}measuredHeight")
                        height = float(height_node.text) if height_node is not None and height_node.text else None
                        if height is None or not math.isfinite(height) or height <= 0:
                            skipped_no_height += 1
                        else:
                            cls = next((n.text.strip() for n in element.iter()
                                        if n.tag.rsplit("}", 1)[-1] == "fireproofStructureType" and n.text), "1011")
                            buildings.append({
                                "cell": code,
                                "h": round(height, 1),
                                "cls": cls,
                                "rings": [[[round(x, 1), round(y, 1)] for x, y in xy] for xy in polys],
                            })
            if stack:
                stack[-1].remove(element)
            element.clear()

    out = {
        "header": {
            "source": cells["header"]["datasets"]["FRAGILITY"],
            "note": "Footprints (lod0) and measuredHeight of PLATEAU buildings whose footprint centroid falls in one of the 36 Kyojima blocks. Metres east/north of the grid's south-west corner.",
            "origin": {"lat": lat0, "lon": lon0},
            "buildingsInGml": seen,
            "keptInBlocks": len(buildings),
            "inBlocksWithoutMeasuredHeight": skipped_no_height,
        },
        "blocks": {code: [round(v, 1) for v in box] for code, box in boxes.items()},
        "buildings": buildings,
    }
    args.output.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(json.dumps(out["header"], ensure_ascii=False))


if __name__ == "__main__":
    main()

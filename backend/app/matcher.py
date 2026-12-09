from datetime import date
from math import asin, cos, radians, sin, sqrt
from typing import Any

from intervaltree import Interval, IntervalTree

CHUKA_GATE_LAT = -0.3197
CHUKA_GATE_LON = 37.6574


def _to_ordinal_day(iso_date: str) -> int:
    return date.fromisoformat(iso_date).toordinal()


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    dlat = radians(lat2 - lat1)
    dlon = radians(lon2 - lon1)
    a = (
        sin(dlat / 2) ** 2
        + cos(radians(lat1)) * cos(radians(lat2)) * sin(dlon / 2) ** 2
    )
    return 2 * r * asin(sqrt(a))


def match_cohort_listings(
    listings: list[dict[str, Any]],
    query_start: str,
    query_end: str,
    zone: str | None = None,
) -> list[dict[str, Any]]:
    q_start = _to_ordinal_day(query_start)
    q_end = _to_ordinal_day(query_end)
    if q_end < q_start:
        raise ValueError("query_end must be on or after query_start")

    tree = IntervalTree()
    by_id: dict[str, dict[str, Any]] = {}

    for item in listings:
        if zone and item.get("zone") != zone:
            continue
        start_ord = _to_ordinal_day(item["available_from"])
        end_ord = _to_ordinal_day(item["available_to"]) + 1
        if end_ord > start_ord:
            tree.add(Interval(start_ord, end_ord, item["listing_id"]))
            by_id[item["listing_id"]] = item

    candidates = [iv for iv in tree.at(q_start) if iv.end > q_end]

    matches: list[dict[str, Any]] = []
    for iv in candidates:
        listing = dict(by_id[iv.data])
        listing["distance_to_gate_km"] = round(
            haversine_km(
                CHUKA_GATE_LAT,
                CHUKA_GATE_LON,
                float(listing["latitude"]),
                float(listing["longitude"]),
            ),
            2,
        )
        matches.append(listing)

    matches.sort(key=lambda x: (x["distance_to_gate_km"], x["daily_rate_kes"]))
    return matches
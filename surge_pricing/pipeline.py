"""A bounded, single-partition replay of Chicago pickups in event time."""

import csv
import math
import sqlite3
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

WINDOW_SECONDS = 10
RADIUS_KM = 0.5
# Representative pickup locations. A pickup can contribute to each nearby site.
SITES = {
    "Loop": (41.8820, -87.6290),
    "River North": (41.8890, -87.6350),
    "West Loop": (41.8822, -87.6470),
}


@dataclass(frozen=True)
class Pickup:
    offset: int
    timestamp: datetime
    latitude: float
    longitude: float


def location_topic(path: Path):
    """Yield one validated message per CSV row in single-partition offset order."""
    seen = set()
    previous = None
    with path.open(encoding="utf-8", newline="") as source:
        reader = csv.DictReader(source, strict=True)
        if reader.fieldnames != ["event_id", "picked_up_at", "latitude", "longitude"]:
            raise ValueError("Expected columns event_id,picked_up_at,latitude,longitude")
        for offset, row in enumerate(reader):
            try:
                if None in row or None in row.values():
                    raise ValueError("wrong number of columns")
                key = row["event_id"].strip()
                if not key or key in seen:
                    raise ValueError("event_id must be unique and nonempty")
                timestamp = datetime.fromisoformat(row["picked_up_at"].replace("Z", "+00:00"))
                if timestamp.tzinfo is None:
                    raise ValueError("timestamp requires a timezone")
                timestamp = timestamp.astimezone(timezone.utc)
                if previous and timestamp < previous:
                    raise ValueError("timestamps must be in event-time order")
                lat, lon = float(row["latitude"]), float(row["longitude"])
                if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                    raise ValueError("coordinates outside geographic bounds")
            except (ValueError, OverflowError) as exc:
                raise ValueError(f"{path}, row {reader.line_num}: {exc}") from exc
            seen.add(key)
            previous = timestamp
            yield Pickup(offset, timestamp, lat, lon)
        if previous is None:
            raise ValueError("Expected at least one pickup")


def distance_km(lat, lon, site):
    lat1, lat2 = math.radians(lat), math.radians(site[0])
    dlon = math.radians(site[1] - lon)
    hav = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 6371.0088 * 2 * math.asin(math.sqrt(min(1, hav)))


def multiplier(count):
    return min(2.0, 1.0 + 0.25 * max(0, count - 1))


def replay(messages, db: sqlite3.Connection):
    """Append all windows to history and overwrite the in-memory latest snapshot."""
    latest = {}
    counts = Counter()
    window = None
    first_window = None

    def publish(start):
        latest.clear()
        for name in SITES:
            latest[name] = (counts[name], multiplier(counts[name]))
        db.executemany("INSERT INTO history VALUES (?, ?, ?, ?)",
                       [(start, name, *values) for name, values in latest.items()])
        counts.clear()

    with db:
        db.execute("""CREATE TABLE history (
            window_start INTEGER NOT NULL, site TEXT NOT NULL, pickups INTEGER NOT NULL,
            multiplier REAL NOT NULL, PRIMARY KEY (window_start, site))""")
        db.execute("""CREATE TABLE pickups (
            offset INTEGER PRIMARY KEY, window_start INTEGER NOT NULL, event_time TEXT NOT NULL,
            latitude REAL NOT NULL, longitude REAL NOT NULL)""")
        db.execute("""CREATE TABLE matches (
            offset INTEGER NOT NULL REFERENCES pickups(offset), site TEXT NOT NULL,
            distance_km REAL NOT NULL, PRIMARY KEY(offset, site))""")
        for msg in messages:
            # Discard fractional seconds before converting to Unix time.
            second = int(msg.timestamp.replace(microsecond=0).timestamp())
            start = second - second % WINDOW_SECONDS
            if window is None:
                window = first_window = start
            # Bound dense output for accidental long gaps in a showcase fixture.
            if start - first_window >= 3600:
                raise ValueError("Demo supports at most 360 ten-second windows per replay")
            while window < start:
                publish(window)
                window += WINDOW_SECONDS
            db.execute("INSERT INTO pickups VALUES (?, ?, ?, ?, ?)",
                       (msg.offset, start, msg.timestamp.isoformat(), msg.latitude, msg.longitude))
            for name, site in SITES.items():
                distance = distance_km(msg.latitude, msg.longitude, site)
                # One micrometre of slack absorbs floating-point error at the radius.
                if distance <= RADIUS_KM + 1e-9:
                    db.execute("INSERT INTO matches VALUES (?, ?, ?)", (msg.offset, name, distance))
                    counts[name] += 1
        if window is not None:
            publish(window)
    return latest

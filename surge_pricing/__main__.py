"""Run a replay and publish its history and offline map in a fresh directory."""

import argparse
from collections import defaultdict
import csv
import json
import sqlite3
import sys
from contextlib import closing
from itertools import groupby
from pathlib import Path
from tempfile import TemporaryDirectory

from .pipeline import RADIUS_KM, WINDOW_SECONDS, SITES, location_topic, replay

PACKAGE = Path(__file__).parent


def run(source: Path, output: Path):
    if output.exists() or output.is_symlink():
        raise ValueError(f"Output already exists: {output}. Choose a new --output directory.")
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as staging:
        # Renaming the completed directory keeps failed replays out of the published result.
        bundle = Path(staging) / "result"
        bundle.mkdir()
        with closing(sqlite3.connect(bundle / "history.sqlite3")) as db:
            latest = replay(location_topic(source), db)
            rows = db.execute("SELECT window_start, site, pickups, multiplier FROM history ORDER BY window_start, site")
            frames = [(start, [row[1:] for row in group]) for start, group in groupby(rows, lambda row: row[0])]
            events = defaultdict(list)
            matches = defaultdict(dict)
            for offset, site, km in db.execute("SELECT * FROM matches ORDER BY offset, site"):
                matches[offset][site] = round(km * 1000, 1)
            for offset, start, stamp, lat, lng in db.execute("SELECT * FROM pickups ORDER BY offset"):
                events[start].append(dict(offset=offset, time=stamp, lat=lat, lng=lng, matches=matches[offset]))
        template = (PACKAGE / "report.html").read_text(encoding="utf-8")
        payload = json.dumps({"frames": frames, "sites": SITES, "events": events,
                              "radius": RADIUS_KM * 1000, "seconds": WINDOW_SECONDS})
        (bundle / "report.html").write_text(template.replace("__DATA__", payload)
                                            .replace("/* STYLES */", (PACKAGE / "report.css").read_text())
                                            .replace("/* SCRIPT */", (PACKAGE / "report.js").read_text()), encoding="utf-8")
        bundle.rename(output)
    return latest, len(frames)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=PACKAGE / "pickups.csv")
    parser.add_argument("--output", type=Path, default=Path("demo-output"))
    args = parser.parse_args()
    try:
        latest, windows = run(args.input, args.output)
    except (ValueError, OSError, csv.Error, sqlite3.Error) as exc:
        parser.exit(1, f"Replay failed: {exc}\n")
    print(f"Replayed {windows} windows. Latest demand:")
    for name, (count, price) in latest.items():
        print(f"  {name:<12} {count} pickups   {price:.2f}×")
    print(f"Open {(args.output / 'report.html').resolve().as_uri()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

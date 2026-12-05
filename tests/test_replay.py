import math
import sqlite3
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from surge_pricing.__main__ import PACKAGE, run
from surge_pricing.pipeline import SITES, location_topic, replay


class ReplayTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.target = self.root / "results"

    def fixture(self, *rows):
        path = self.root / "custom.csv"
        path.write_text("event_id,picked_up_at,latitude,longitude\n" + "\n".join(rows))
        return path

    def test_showcase(self):
        latest, count = run(PACKAGE / "pickups.csv", self.target)
        self.assertEqual((count, latest["River North"]), (4, (3, 1.5)))
        with closing(sqlite3.connect(self.target / "history.sqlite3")) as db:
            rows = db.execute("SELECT pickups, multiplier FROM history WHERE site='Loop' ORDER BY window_start")
            self.assertEqual(list(rows), [(1, 1.0), (5, 2.0), (0, 1.0), (1, 1.0)])
            self.assertEqual(db.execute("SELECT COUNT(*) FROM history").fetchone()[0], 12)
        first = (self.target / "report.html").read_bytes()
        run(PACKAGE / "pickups.csv", self.root / "again")
        self.assertEqual(first, (self.root / "again/report.html").read_bytes())
        with self.assertRaisesRegex(ValueError, "already exists"):
            run(PACKAGE / "pickups.csv", self.target)

    def test_radius_and_event_time(self):
        lat, lon = SITES["Loop"]
        near = lat + math.degrees(0.499 / 6371.0088)
        boundary = lat + math.degrees(0.500 / 6371.0088)
        far = lat + math.degrees(0.501 / 6371.0088)
        path = self.fixture(f"a,2026-06-01T13:00:09.999-05:00,{near},{lon}",
                            f"b,2026-06-01T18:00:10Z,{far},{lon}",
                            f"c,2026-06-01T18:00:20Z,{boundary},{lon}")
        with closing(sqlite3.connect(":memory:")) as db:
            replay(location_topic(path), db)
            self.assertEqual(list(db.execute("SELECT pickups FROM history WHERE site='Loop' ORDER BY window_start")), [(1,), (0,), (1,)])

    def test_failed_input_never_publishes(self):
        for bad in ("a,2026-06-01T18:00:11Z,40,-87",
                    "b,2026-06-01T17:59:59Z,40,-87",
                    "b,2026-06-01T18:00:11Z,nan,-87",
                    "b,2026-06-01T18:00:11,40,-87",
                    "b,2026-06-01T20:00:11Z,40,-87"):
            with self.subTest(row=bad), self.assertRaises(ValueError):
                run(self.fixture("a,2026-06-01T18:00:10Z,40,-87", bad), self.target)
            self.assertFalse(self.target.exists())

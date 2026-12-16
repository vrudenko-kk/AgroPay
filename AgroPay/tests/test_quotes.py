import csv
import json
import tempfile
import unittest
from pathlib import Path

from agropay.analytics import basket
from agropay.import_csv import Fixture
from agropay.quotes import HEADER, ROOT, load


class Quotes(unittest.TestCase):
    def setUp(self):
        self.data = Fixture()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "quotes.csv"
        with (ROOT / "tests/fixtures/quotes_demo.csv").open(encoding="utf-8") as f:
            self.a, self.b = list(csv.reader(f, delimiter=";"))[1:]

    def read(self, *rows):
        with self.path.open("w", encoding="utf-8-sig", newline="") as f:
            csv.writer(f, delimiter=";").writerows([HEADER, *rows])
        return load(self.path, self.data.initial["catalog"])["rows"]

    def test_isolation_and_cost(self):
        model = basket(self.data)
        self.assertEqual(model["quotes"], {"rows": []})
        a, b = model["example"]["rows"]
        self.assertEqual((a["total"], b["total"]), (34000000, 33800000))
        self.assertEqual(b["unitCost"], 8450)
        self.assertFalse(b["checked"])
        model["example"]["rows"].clear()
        self.assertEqual(len(basket(self.data)["example"]["rows"]), 2)
        self.assertFalse(self.read(self.a)[0]["checked"])

    def test_bad_terms(self):
        for index, value in [(0, "?"), (1, "К4"), (2, "3999"), (3, "т"), (4, "84"),
                             (5, ""), (6, "2027-04-31"), (7, "2026-12-31"),
                             (8, "самовывоз"), (9, "-1"), (9, "NaN"), (10, "без НДС"),
                             (11, "4001"), (12, "-2"), (12, "")]:
            with self.subTest(index=index, value=value):
                fields = self.a.copy()
                fields[index] = value
                good, bad = self.read(self.b, fields)
                self.assertEqual(bad["line"], 3)
                self.assertIn("error", bad)
                self.assertNotIn("error", good)
        self.assertIn("error", self.read(self.a[:-1])[0])

    def test_duplicates(self):
        self.assertTrue(all("error" in r for r in self.read(self.a, self.a)))
        self.a[13] = self.b[13] = "KP-AB-1"
        self.assertTrue(all("error" in r for r in self.read(self.a, self.b)))

    def test_rounding_and_zero(self):
        self.a[9], self.a[12] = "82,005", "0"
        row = self.read(self.a)[0]
        self.assertEqual(row["total"], 8201 * 4000)
        self.a[12] = "19.995"
        self.assertEqual(self.read(self.a)[0]["unitCost"], 8202)

    def test_private_fields(self):
        self.a[5] = "<script>secret@example.org</script>" * 500
        self.a[13:] = ["/secret/document", "secret"]
        row = self.read(self.a)[0]
        self.assertNotIn("secret", json.dumps(row))
        self.assertFalse(row["checked"])
        self.a[13:] = ["KP-AB-1", "да"]
        self.assertTrue(self.read(self.a)[0]["checked"])

    def test_file_errors(self):
        for raw in [None, b"\xff", b"invalid", (";".join(HEADER) + '\n"').encode()]:
            if raw is not None:
                self.path.write_bytes(raw)
            self.assertIn("error", load(self.path, self.data.initial["catalog"]))

import json
import tempfile
import unittest
from contextlib import redirect_stdout
from copy import deepcopy
from io import StringIO
from pathlib import Path

from agropay.analytics import basket
from agropay.defense import browser_page
from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.storage import Store
from agropay.verify import verify
from agropay.web import App


class Analytics(unittest.TestCase):
    def setUp(self):
        self.data = Fixture()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)

    def test_price_scenarios(self):
        original = deepcopy(self.data.initial)
        model = basket(self.data)
        self.assertEqual(
            [r["reference"] for r in model["rows"]],
            [2600000, 2150000, 6369500, 138616, 72956, 8296],
        )
        self.assertEqual(
            [v["total"] for v in model["estimates"].values()],
            [155850000, 163642500, 171435000, 179227500, 187020000],
        )
        self.assertEqual(model["estimates"]["0"]["amounts"], original["plans"])
        self.assertEqual(original, self.data.initial)
        for scenario in model["estimates"].values():
            self.assertEqual(
                sum(v["cost"] for v in scenario["lines"]), scenario["total"]
            )

    def test_limits_are_separate(self):
        model = basket(self.data)["estimates"]["10"]
        policy = self.data.initial["policy"]
        short = [max(0, n - policy["limits"][k]) for k, n in model["amounts"].items()]
        self.assertEqual(model["total"] - policy["amount"], 1435000)
        self.assertEqual(sum(short), 3120000)
        self.assertEqual(sum(x > 0 for x in short), 3)

    def test_unit_rounding_first(self):
        item = self.data.initial["catalog"]["FUEL-01"]
        item.update(price=1001, plan="0.5")
        row = basket(self.data)["estimates"]["10"]["lines"][-1]
        self.assertEqual(row, {"price": 1101, "cost": 551})

    def test_reference_independent(self):
        base = basket(self.data)
        for r in self.data.rows:
            if r["id"] == "PRICE-SEED":
                r["unit"] = "RUB/l"
            if r["id"] == "PRICE-NP":
                r["quantity"] = "bad"
        modified = basket(self.data)
        self.assertEqual(modified["estimates"], base["estimates"])
        for i in (0, 2):
            self.assertIsNone(modified["rows"][i]["reference"])

    def test_analytics_roles(self):
        engine = Engine(Store(self.folder / "tmp.sqlite"), self.data)
        app = App(engine, "example", clock=lambda: "2026-12-17T07:00:00+00:00")
        before = engine.read(app.start)
        for role, actor in [
            ("farmer", before["owner"]),
            ("bank", "bank"),
            ("supplier", "D04"),
        ]:
            session = [app.start, role, actor]
            state = json.loads(app.handle(session, "/api/state", {}))
            self.assertEqual(bool(state["basket"]), role != "supplier")
            self.assertEqual(state["defense"], role != "supplier")
            if role == "supplier":
                for path in ("/export/defense.html", "/export/notebook.html"):
                    with self.assertRaises(ValueError):
                        app.handle(session, path, {})
            else:
                self.assertEqual(
                    app.handle(session, "/export/defense.html", {}), "example"
                )
        self.assertEqual(engine.read(app.start), before)

    def test_notebook_repeats_outputs(self):
        with redirect_stdout(StringIO()):
            self.assertEqual(verify("demo_data.csv", self.folder), 0)
        nb = json.loads((self.folder / "AgroPay.ipynb").read_text())
        scope = {}
        for cell in nb["cells"]:
            if cell["cell_type"] == "code":
                with redirect_stdout(StringIO()) as out:
                    exec("".join(cell["source"]), scope)  # noqa: S102 - cells just generated from our pinned local fixture
                self.assertEqual(
                    out.getvalue(), "".join("".join(x["text"]) for x in cell["outputs"])
                )
        row = scope["data"]["cases"]["MAIN"]["ledger"][1]
        row["recipient"] = "unexpected"
        with self.assertRaises(AssertionError):
            scope["reconcile"](scope["data"])

    def test_defense_is_verified(self):
        path = Path("demo_data.csv")
        with redirect_stdout(StringIO()):
            self.assertEqual(verify(path, self.folder), 0)
        page = (self.folder / "defense.html").read_text(encoding="utf-8")
        raw = page.split('id="data">')[1].split("</script>")[0]
        data = json.loads(raw)
        self.assertEqual(len(data["speech"]), 9)
        self.assertEqual(data["verified"], 42)
        self.assertEqual(
            data["audit"], json.loads((self.folder / "audit.json").read_text())
        )
        for name in ("MAIN", "REFUND"):
            for e in json.loads((self.folder / (name + "-events.json")).read_text()):
                if e["sequence"] and e["case"] == name:
                    for k, v in data["events"][e["id"]].items():
                        self.assertEqual(v, e[k])
        changed = self.folder / "custom.csv"
        changed.write_bytes(path.read_bytes() + b"\n")
        self.assertIsNone(browser_page(changed))
        with redirect_stdout(StringIO()):
            self.assertEqual(verify(changed, self.folder), 0)
        self.assertNotIn(
            'id="presentation"', (self.folder / "defense.html").read_text()
        )

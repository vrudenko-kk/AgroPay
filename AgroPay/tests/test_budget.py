import tempfile
import unittest
from pathlib import Path

from agropay.analytics import basket
from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.reports import html
from agropay.storage import Store


class ExpenseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "db.sqlite"
        self.data = Fixture()
        self.e = Engine(Store(self.path), self.data)
        self.rid = self.e.create(active=True)
        self.info = {
            "title": "Полив",
            "product": "Орошение поля",
            "qty": "10",
            "price": 170000,
            "unit": "ha",
            "seller": "D04",
        }
        self.cmd = dict(
            self.info, kind="ADD_EXPENSE", version=2, share=100, donor="FUEL", future=0
        )

    def execute(self, c, role="bank"):
        actor = {
            "farmer": self.data.initial["owner"],
            "bank": "BANK-DEMO",
            "supplier": "D04",
        }[role]
        return self.e.execute(self.rid, c, role, actor)

    def read(self):
        return self.e.read(self.rid)

    def sign(self, v=3):
        return self.execute({"kind": "SIGN", "version": v}, "farmer")

    def test_proposal_and_scope(self):
        t = self.execute(dict(self.info, kind="ASK_EXPENSE", version=2), "farmer")[
            "task"
        ]
        self.assertEqual(
            self.execute(dict(self.cmd, task=t, price=1234))["code"], "TERMS_CHANGED"
        )
        self.assertEqual(
            self.execute(dict(self.cmd, task=t, key="change"))["code"], "OK_PROPOSE"
        )
        self.assertEqual(
            self.execute(dict(self.cmd, task=t, key="change"))["result"], "REPLAY"
        )
        self.assertNotIn("EXT3", self.read()["spent"])
        self.assertNotIn("AGRO-EXT3", self.read()["catalog"])
        self.assertEqual(self.sign(2)["code"], "TERMS_CHANGED")
        self.assertEqual(self.sign()["code"], "OK_SIGN")
        s = self.read()
        self.assertTrue(s["tasks"][t]["resolved"])
        self.assertEqual(s["policy"]["limits"]["EXT3"], 1700000)
        self.assertEqual(s["plans"]["EXT3"], 1700000)
        self.assertEqual(s["available"]["FUEL"], 34000000)
        self.assertEqual(sum(s["policy"]["limits"].values()), 170000000)
        self.assertEqual(s["audit"]["errors"], [])
        self.assertEqual(
            basket(self.data, s)["estimates"]["10"]["amounts"]["EXT3"], 1870000
        )
        self.assertIn("Полив", html(s))
        self.assertNotIn("EXT3", s["history"][0]["shares"])
        self.assertNotIn("EXT3", self.e.read(self.e.create(active=True))["spent"])
        self.assertIn("EXT3", self.e.read(self.e.create(parent=self.rid))["spent"])
        self.assertIn(
            "EXT3", Engine(Store(self.path), self.data).read(self.rid)["spent"]
        )

    def test_invalid_allocation(self):
        for bad in (
            {"share": 99},
            {"share": -1},
            {"future": 34000001},
            {"future": None},
            {"title": " Семена "},
            {"seller": "D05"},
            {"title": "<html>"},
            {"product": "FUEL-01"},
            {"price": 1, "qty": "0.1"},
            {"version": 1},
        ):
            with self.subTest(bad=bad):
                self.assertEqual(
                    self.execute(dict(self.cmd, **bad))["result"], "REJECTED"
                )
        for role in ("supplier", "farmer"):
            self.assertEqual(self.execute(self.cmd, role)["code"], "UNAUTHORIZED")
        self.assertIsNone(self.read()["proposal"])
        self.assertEqual(len(self.read()["ledger"]), 1)

    def test_withdraw_and_version_reuse(self):
        self.execute(self.cmd)
        self.execute({"kind": "REVOKE_SUPPLIER", "seller": "D04", "note": "Приостановка"})
        self.assertEqual(self.sign()["code"], "SUPPLIER_NOT_ALLOWED")
        self.assertEqual(
            self.execute({"kind": "WITHDRAW", "version": 3})["code"], "OK_WITHDRAW"
        )
        self.execute(dict(self.cmd, seller="D02"))
        self.assertEqual(self.sign(3)["code"], "TERMS_CHANGED")
        self.assertEqual(self.sign(4)["code"], "OK_SIGN")
        self.assertNotIn("EXT3", self.read()["spent"])
        self.assertEqual(self.read()["audit"]["errors"], [])

    def test_draft_and_repeat_addition(self):
        self.rid = self.e.create()
        self.assertEqual(self.execute(self.cmd)["code"], "OK_CONFIG")
        self.assertEqual(self.sign()["code"], "OK_SIGN")
        self.assertEqual(self.execute({"kind": "ISSUE"})["code"], "OK_ISSUE")
        self.e.tick(self.rid, self.read()["policy"]["start"])
        self.assertEqual(
            self.execute(
                dict(self.cmd, title="Ремонт", product="Ремонт насоса", version=3)
            )["code"],
            "OK_PROPOSE",
        )
        self.assertEqual(self.sign(4)["code"], "OK_SIGN")
        self.assertEqual(len(self.read()["spent"]), 6)
        self.assertEqual(self.read()["audit"]["errors"], [])
        self.assertEqual(self.execute(dict(self.cmd, version=4))["result"], "REJECTED")

    def test_donor_spending_before_sign(self):
        self.execute(dict(self.cmd, donor="SEEDS", future=50000000))
        self.assertEqual(
            self.execute(self.data.stream["MAIN"][4].payload(), "farmer")["code"], "OK"
        )
        self.assertEqual(self.sign()["code"], "CATEGORY_LIMIT")
        self.assertNotIn("EXT3", self.read()["spent"])
        self.assertEqual(self.read()["audit"]["errors"], [])

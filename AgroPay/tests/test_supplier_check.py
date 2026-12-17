import json
import tempfile
import unittest
from pathlib import Path

from agropay.domain import BANK
from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.storage import Store
from agropay.web import App


class SupplierCheck(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.engine = Engine(Store(Path(folder.name) / "inn.sqlite"), Fixture())
        self.run = self.engine.create(active=True)
        self.app = App(self.engine, clock=None)
        self.owner = self.engine.data.initial["owner"]

    def lookup(self, inn, cat="", role="farmer"):
        session = [self.run, role, {"bank": BANK, "farmer": self.owner, "supplier": "D01"}[role]]
        body = dict(action="supplier_check", inn=inn, cat=cat, role=role, run=self.run)
        return json.loads(self.app.handle(session, "/api/action", body))

    def test_scope_and_live_status(self):
        before = self.engine.read(self.run)
        info = self.lookup("00000 00064", "CPP")
        self.assertTrue(info["matches"])
        self.assertEqual(info["seller"], "D06")
        self.assertEqual(info["cats"], ["FERT", "CPP"])
        self.assertFalse(self.lookup("0000000064", "FUEL")["matches"])
        self.assertEqual(self.lookup("0000000057")["status"], "PENDING")
        self.assertEqual(self.engine.read(self.run), before)
        self.engine.execute(self.run, dict(kind="REVOKE_SUPPLIER", seller="D06", note="QA"), "bank", BANK)
        self.assertEqual(self.lookup("0000000064", "FERT", "bank")["status"], "REVOKED")

    def test_reference_cannot_receive_money(self):
        info = self.lookup("0250010107", "SEEDS")
        self.assertEqual(info["status"], "REFERENCE")
        self.assertTrue(info["matches"])
        self.assertEqual(info["okved"], "01.11.2")
        self.assertNotIn("address", info)
        self.assertNotIn("seller", info)
        self.assertNotIn("http", str(info))
        self.assertFalse(self.lookup("5225002704", "FUEL")["matches"])
        cmd = dict(self.engine.data.stream["MAIN"][4].payload(), seller="R01", inn=info["inn"])
        result = self.engine.execute(self.run, cmd, "farmer", self.owner, preview=True)
        self.assertEqual(result["code"], "SUPPLIER_NOT_ALLOWED")

    def test_invalid_unknown_and_supplier_access(self):
        for inn in ["", "0" * 10, "0250010108", "12345678AB", "500100732250"]:
            self.assertEqual(self.lookup(inn)["status"], "INVALID")
        for inn in ["7707083893", "500100732259"]:
            self.assertEqual(self.lookup(inn)["status"], "UNKNOWN")
        with self.assertRaises(ValueError):
            self.lookup("0000000025", role="supplier")
        with self.assertRaises(ValueError):
            self.lookup("0000000025", "FRAUD")

    def test_payment_still_rechecks_identity_and_category(self):
        info = self.lookup("0000000025", "FERT")
        for cat, inn, code in [
            ("FERT", "0000000064", "RECIPIENT_MISMATCH"),
            ("FUEL", info["inn"], "SUPPLIER_CATEGORY_NOT_ALLOWED"),
        ]:
            cmd = dict(self.engine.data.stream["MAIN"][4].payload(), seller=info["seller"],
                       inn=inn, cat=cat, address=info["address"])
            result = self.engine.execute(self.run, cmd, "farmer", self.owner, preview=True)
            self.assertEqual(result["code"], code)

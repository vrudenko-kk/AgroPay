"""A bank's external evidence may stop acceptance, never move money."""
import json
import tempfile
import unittest
from pathlib import Path

from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.monitor import export_checks
from agropay.reports import html, signals
from agropay.storage import Store
from agropay.web import App, visible


class Evidence(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        data = Fixture()
        self.engine = Engine(Store(Path(tmp.name) / "db.sqlite"), data)
        self.owner = data.initial["owner"]
        self.run = self.engine.create(active=True)
        pay = data.stream["MAIN"][4].payload()
        self.assertEqual(self.execute(pay, "farmer")["code"], "OK")
        doc = dict(pay, kind="SUBMIT", ref=pay["id"], id="UPD", batch="B-1", key="submit")
        self.assertEqual(self.execute(doc, "supplier")["code"], "OK_DOCUMENT")
        self.check = dict(kind="VERIFY_DELIVERY", key="check1", ref="UPD", revision=0,
                          evidence=dict(source="warehouse", number="WH-001", batch="B-1",
                                        item="SEED-01", unit="t", qty="10.000"))
        self.accept = {"kind": "ACCEPT", "ref": "UPD"}

    def execute(self, cmd, role="bank", **kwargs):
        actor = {"farmer": self.owner, "supplier": "D01", "bank": "bank"}[role]
        return self.engine.execute(self.run, cmd, role, actor, **kwargs)

    def view(self, role="bank"):
        return visible(self.engine.read(self.run), role, "D01")

    def test_discrepancy_blocks_receipt_until_corrected(self):
        before = self.view()
        bad = dict(self.check, evidence={**self.check["evidence"], "item": "OUT-01"})
        self.assertEqual(self.execute(bad)["code"], "EVIDENCE_MISMATCH")
        self.assertEqual(self.execute(bad)["code"], "IDEMPOTENT_REPLAY")
        rejected = self.execute(self.accept, "farmer")
        self.assertEqual(rejected["code"], "DELIVERY_MISMATCH")
        self.assertEqual(rejected["result"], "REJECTED")
        bank = self.view()
        self.assertIn("UPD", bank["pending"])
        self.assertIn("WH-001", export_checks(bank, "bank"))
        self.assertIn("Сверка поставки", html(bank, True))
        for role in ("farmer", "supplier"):
            self.assertNotIn("WH-001", json.dumps(self.view(role)))
        self.assertEqual(self.execute(dict(self.check, key="stale"))["code"], "TERMS_CHANGED")
        fixed = dict(self.check, key="check2", revision=1)
        self.assertEqual(self.execute(fixed)["code"], "OK_EVIDENCE")
        self.assertEqual(self.execute(self.accept, "farmer")["code"], "MATCHED")
        after = self.view()
        self.assertEqual(len(after["delivery_checks"]["UPD"]), 2)
        self.assertIn("UPD", after["docs"])
        self.assertEqual(after["ledger"], before["ledger"])
        self.assertEqual(after["balance"], before["balance"])
        self.assertEqual(after["audit"]["errors"], [])

    def test_roles_preview_and_bad_inputs(self):
        for role in ("supplier", "farmer"):
            self.assertEqual(self.execute(self.check, role)["code"], "UNAUTHORIZED")
        self.assertEqual(self.execute(self.check, preview=True)["code"], "OK_EVIDENCE")
        for field, value in (("source", "farmer"), ("qty", "0"), ("number", " ")):
            bad = dict(self.check, key=field, evidence={**self.check["evidence"], field: value})
            self.assertEqual(self.execute(bad)["result"], "REJECTED")
        self.assertFalse(self.view().get("delivery_checks"))

    def test_http_and_all_categories_after_acceptance(self):
        self.run = self.engine.control_demo()
        app = App(self.engine, clock=None)
        session = [self.run, "bank", "bank"]
        original = self.view()
        categories = set()
        for ref, doc in original["docs"].items():
            if doc["kind"] != "DELIVERY_ACCEPTED" or doc["cat"] in categories:
                continue
            categories.add(doc["cat"])
            body = dict(action="execute", kind="VERIFY_DELIVERY", role="bank", run=self.run,
                        key=ref, ref=ref, revision="0", source="carrier", number="A-" + ref,
                        batch=doc["batch"], item=doc["item"], unit=doc["unit"], qty=doc["qty"])
            self.assertEqual(json.loads(app.handle(session, "/api/action", body))["event"]["code"],
                             "OK_EVIDENCE")
        self.assertEqual(categories, {"SEEDS", "FERT", "FUEL", "CPP"})
        duplicate = dict(self.check, ref="UPD-P007",
                         evidence=dict(self.check["evidence"], source="carrier", number="a-upd-p001"))
        self.assertEqual(self.execute(duplicate)["code"], "EVIDENCE_REUSED")
        self.assertEqual(self.view()["ledger"], original["ledger"])

    def test_batch_unit_and_fraction_checked_separately(self):
        for field, value in (("batch", "B-2"), ("unit", "kg"), ("qty", "9.999999")):
            with self.subTest(field=field):
                bad = dict(self.check, evidence={**self.check["evidence"], field: value})
                self.assertEqual(self.execute(bad, preview=True)["code"], "EVIDENCE_MISMATCH")

    def test_repeated_unverified_deliveries_and_volume_after_acceptance(self):
        self.run = self.engine.control_demo()
        state = self.view()
        doc = state["docs"]["UPD-P001"]
        def repeated(view):
            return any("INV-P001" in row[0] and "по 2 УПД" in row[2] for row in view["signals"])
        self.assertTrue(repeated(state))
        self.check.update(ref=doc["id"])
        self.check["evidence"]["batch"] = doc["batch"]
        self.assertEqual(self.execute(self.check)["code"], "OK_EVIDENCE")
        self.assertFalse(repeated(self.view()))
        self.check.update(ref="UPD-P007", key="check2")
        self.check["evidence"].update(number="WH-002", batch="LOT-UPD-P007", item="FUEL-01",
                                      qty="1800", unit="l")
        self.assertEqual(self.execute(self.check)["code"], "EVIDENCE_MISMATCH")
        self.assertEqual(self.view()["audit"], state["audit"])

    def test_plan_is_shared_between_sellers(self):
        # Each supplier is under the six-ton plan for this SKU, the farm is over it.
        state = self.view()
        state["paid"] = {seller: dict(invoice=seller, seller=seller,
            lines=[dict(item="FERT-02", price=6800000, qty="4")]) for seller in ("D02", "D06")}
        self.assertTrue(any("Закуплено 8" in row[2] for row in signals(state)))

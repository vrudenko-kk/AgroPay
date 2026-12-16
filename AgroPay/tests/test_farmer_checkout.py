import tempfile
import unittest
from pathlib import Path

from agropay.domain import BANK
from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.storage import Store
from agropay.web import command, visible


class FarmerCheckout(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.engine = Engine(Store(Path(tmp.name) / "checkout.sqlite"), Fixture())
        self.run_id = self.engine.scenario(8)
        self.state = self.engine.read(self.run_id)
        self.owner = self.state["owner"]
        self.body = dict(
            kind="PAY", key="checkout", fromInvoice="yes", invoice="INV-T011",
            amount="24000", version=2, revision=1,
        )

    def build(self, **fields):
        return command({**self.body, **fields}, self.state, "farmer", self.owner)

    def test_details_from_invoice_and_one_debit(self):
        cmd = self.build(seller="D04", address="wrong", inn="wrong", cat="FUEL")
        doc = self.state["invoices"]["INV-T011"]
        for key in ("seller", "inn", "address", "cat"):
            self.assertEqual(cmd[key], doc[key])
        args = (self.run_id, cmd, "farmer", self.owner)
        self.assertEqual(self.engine.execute(*args, preview=True)["code"], "OK")
        self.assertEqual(self.engine.read(self.run_id)["balance"], self.state["balance"])
        self.assertEqual(self.engine.execute(*args)["code"], "OK")
        self.assertEqual(self.engine.execute(*args)["result"], "REPLAY")
        after = self.engine.read(self.run_id)
        self.assertEqual(after["balance"], self.state["balance"] - doc["amount"])
        self.assertNotIn(doc["id"], visible(after, "farmer", self.owner)["payable"])

    def test_amount_revision_and_policy_are_checked(self):
        for fields, reason in [
            (dict(amount="24000.01"), "AMOUNT_MISMATCH"),
            (dict(version=1), "TERMS_CHANGED"),
            (dict(revision=2), "INVOICE_MISMATCH"),
        ]:
            with self.subTest(reason=reason):
                event = self.engine.execute(
                    self.run_id, self.build(**fields), "farmer", self.owner, preview=True
                )
                self.assertEqual(event["code"], reason)
        self.assertEqual(self.engine.read(self.run_id)["balance"], self.state["balance"])

    def test_invalid_or_foreign_invoice(self):
        with self.assertRaises(ValueError):
            self.build(invoice="missing")
        with self.assertRaises(ValueError):
            command(self.body, self.state, "bank", BANK)
        for field in ("version", "revision"):
            data = self.body.copy()
            del data[field]
            with self.assertRaises(ValueError):
                command(data, self.state, "farmer", self.owner)
        self.state["invoices"]["INV-T011"]["owner"] = "another"
        with self.assertRaises(ValueError):
            self.build()

    def test_invoice_lists_respect_scope_and_payment_status(self):
        for role, actor in (("farmer", self.owner), ("bank", BANK)):
            s = self.engine.read(self.run_id)
            s["invoices"]["INV-T013"]["owner"] = "another"
            view = visible(s, role, actor)
            for key in ("invoices", "payable", "invoice_checks"):
                self.assertNotIn("INV-P008", view[key])  # not issued yet
                self.assertNotIn("INV-T013", view[key])
            self.assertIn("INV-T011", view["payable"])
            self.assertEqual(view["invoice_checks"]["INV-T014"]["code"], "CATEGORY_LIMIT")
            self.assertNotIn("INV-P001", view["payable"])
            self.assertNotIn("INV-P001", view["invoice_checks"])
            self.assertEqual(view.get("suggested"), "INV-T011" if role == "farmer" else None)
        supplier = visible(self.engine.read(self.run_id), "supplier", "D06")
        self.assertNotIn("payable", supplier)
        self.assertNotIn("invoice_checks", supplier)

    def test_checkout_cannot_advance_clock_or_pay_future_invoice(self):
        future = self.state["invoices"]["INV-P008"]
        cmd = self.build(invoice=future["id"], amount="32000", date=future["time"], time=future["time"])
        self.assertNotIn("date", cmd)
        self.assertNotIn("time", cmd)
        def hidden(event):
            self.assertIsNone(event["document"])
            self.assertTrue({"seller", "inn", "address", "cat"}.isdisjoint(event))
            self.assertIsNone(event["seller_version"])
            self.assertIsNone(event["category_spent"])
            self.assertEqual(event["postings"], [])
        for body, preview, expected in [
            (cmd, True, "INVOICE_FUTURE"),
            (cmd, False, "INVOICE_FUTURE"),
            (cmd, False, "IDEMPOTENT_REPLAY"),
            (dict(cmd, amount=1), False, "ID_CONFLICT"),
            (dict(cmd, key="stale", version=1), False, "TERMS_CHANGED"),
        ]:
            event = self.engine.execute(self.run_id, body, "farmer", self.owner, preview=preview)
            self.assertEqual(event["code"], expected)
            hidden(event)
        after = self.engine.read(self.run_id)
        self.assertEqual(after["time"], self.state["time"])
        self.assertEqual(after["ledger"], self.state["ledger"])
        for event in after["events"][len(self.state["events"]):]:
            hidden(event)
        # Previously saved runs may still have invoice details attached to a replay.
        after["events"][-1].update(cmd, document=future)
        hidden(visible(after, "farmer", self.owner)["events"][-1])
        self.engine.tick(self.run_id, future["time"])
        replay = self.engine.execute(self.run_id, cmd, "farmer", self.owner)
        self.assertEqual(replay["code"], "IDEMPOTENT_REPLAY")
        self.assertEqual(replay["receipt"]["code"], "INVOICE_FUTURE")
        self.assertEqual(replay["postings"], [])

    def test_pending_deliveries_reserve_quantities_and_batches(self):
        def submit(number, batch, qty):
            body = dict(
                kind="SUBMIT", ref="P006", key=number, number=number, batch=batch,
                item="FUEL-01", unit="l", qty=str(qty), amount=str(qty * 83),
            )
            cmd = command(body, self.engine.read(self.run_id), "supplier", "D04")
            return self.engine.execute(self.run_id, cmd, "supplier", "D04")["code"]

        self.assertEqual(submit("A", "LOT-A", 1000), "OK_DOCUMENT")
        self.assertEqual(submit("A", "LOT-A", 1000), "IDEMPOTENT_REPLAY")
        self.assertEqual(submit("B", "LOT-A", 1000), "INVALID_REQUEST")
        self.assertEqual(submit("C", "LOT-C", 1001), "INVALID_REQUEST")
        self.assertEqual(submit("D", "LOT-D", 1000), "OK_DOCUMENT")
        pending = self.engine.read(self.run_id)
        self.assertEqual(set(pending["pending"]), {"A", "D"})
        self.assertEqual(pending["docs"], self.state["docs"])
        self.assertEqual(pending["tasks"], self.state["tasks"])
        for ref, code in [("D", "SHORT"), ("A", "MATCHED")]:
            cmd = dict(kind="ACCEPT", ref=ref)
            event = self.engine.execute(self.run_id, cmd, "farmer", self.owner)
            self.assertEqual(event["code"], code)
            if code == "MATCHED":
                self.assertIsNone(event["task"])
        after = self.engine.read(self.run_id)
        self.assertFalse(after["pending"])
        self.assertEqual(after["ledger"], self.state["ledger"])
        self.assertEqual(after["audit"]["errors"], [])

    def test_checkout_rechecks_freeze_after_preview(self):
        args = (self.run_id, self.build(), "farmer", self.owner)
        self.assertEqual(self.engine.execute(*args, preview=True)["code"], "OK")
        self.engine.execute(self.run_id, dict(kind="FREEZE", note="Проверка"), "bank", BANK)
        self.assertEqual(self.engine.execute(*args)["code"], "FROZEN")
        view = visible(self.engine.read(self.run_id), "farmer", self.owner)
        self.assertFalse(view.get("payable"))
        self.assertFalse(view.get("suggested"))
        self.assertEqual(view["ledger"], self.state["ledger"])

    def test_delivery_issue_requires_real_payment_and_does_not_move_money(self):
        def report(ref, **fields):
            return self.engine.execute(
                self.run_id, dict(kind="REQUEST", ref=ref, note="Где партия?", **fields),
                "farmer", self.owner,
            )

        self.assertEqual(report("missing")["code"], "PAYMENT_NOT_FOUND")
        self.assertEqual(report("P006", invoice="INV-T011")["code"], "INVOICE_MISMATCH")
        self.assertEqual(report("P006", version=1)["code"], "TERMS_CHANGED")
        first = report("P006", key="delivery-issue")
        self.assertEqual(first["code"], "OK_REQUEST")
        self.assertEqual(report("P006", key="delivery-issue")["result"], "REPLAY")
        self.assertEqual(report("P006")["result"], "REJECTED")
        after = self.engine.read(self.run_id)
        task = after["tasks"][first["task"]]
        self.assertEqual((task["invoice"], task["type"]), ("INV-P006", "delivery"))
        self.assertEqual(after["balance"], self.state["balance"])
        self.assertEqual(after["ledger"], self.state["ledger"])
        self.assertEqual(after["docs"], self.state["docs"])

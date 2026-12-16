import tempfile
import unittest
from pathlib import Path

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
            kind="PAY", key="checkout", fromInvoice="yes", invoice="INV-P008",
            amount="32000", version=2, revision=1, date=self.state["time"],
        )

    def build(self, **fields):
        return command({**self.body, **fields}, self.state, "farmer", self.owner)

    def test_details_from_invoice_and_one_debit(self):
        cmd = self.build(seller="D04", address="wrong", inn="wrong", cat="FUEL")
        doc = self.state["invoices"]["INV-P008"]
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
            (dict(amount="32000.01"), "AMOUNT_MISMATCH"),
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
            command(self.body, self.state, "bank", "BANK-DEMO")
        self.state["invoices"]["INV-P008"]["owner"] = "another"
        with self.assertRaises(ValueError):
            self.build()

    def test_delivery_issue_requires_real_payment_and_does_not_move_money(self):
        def report(ref, **fields):
            return self.engine.execute(
                self.run_id, dict(kind="REQUEST", ref=ref, note="Где партия?", **fields),
                "farmer", self.owner,
            )

        self.assertEqual(report("missing")["code"], "PAYMENT_NOT_FOUND")
        self.assertEqual(report("P006", invoice="INV-P008")["code"], "INVOICE_MISMATCH")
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

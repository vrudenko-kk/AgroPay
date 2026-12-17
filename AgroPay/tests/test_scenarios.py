"""A selected check stops at its own decision, even after a restart."""

import json
import tempfile
import unittest
from pathlib import Path

from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.storage import Store
from agropay.web import App


class ScenarioTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = Store(Path(folder.name) / "cases.sqlite")
        self.engine = Engine(self.store, Fixture())
        self.app = App(self.engine)
        self.session = [self.app.start, "bank", "BANK-DEMO"]

    def call(self, action, **values):
        body = dict(action=action, run=self.session[0], role=self.session[1], **values)
        return json.loads(self.app.handle(self.session, "/api/action", body))

    def test_finish_only_selected_scenario(self):
        for number, codes, balance, status in [
            (1, ["OK"], 142000000, "ACTIVE"),
            (2, ["SUPPLIER_NOT_ALLOWED"], 142000000, "ACTIVE"),
            (3, ["CATEGORY_LIMIT"], 52000000, "ACTIVE"),
            (4, ["OK_EXPIRE", "EXPIRED", "OK_RETURN", "OK_CLOSE"], 0, "CLOSED"),
            (5, ["OK_REVOKE", "SUPPLIER_REVOKED"], 142000000, "ACTIVE"),
            (6, ["OK_FREEZE", "FROZEN"], 33950000, "FROZEN"),
        ]:
            with self.subTest(number=number):
                start = self.call("scenario", number=number)["s"]
                end = self.call("step", step=start["step"], all=True)
                s = end["s"]
                self.assertIsNone(end["next"])
                self.assertEqual(s["scenario"], number)
                self.assertEqual((s["status"], s["balance"]), (status, balance))
                events = [e for e in s["events"][len(start["events"]):] if e["sequence"]]
                self.assertEqual([e["code"] for e in events], codes)
                self.assertFalse(s["audit"]["errors"])
                if number in (2, 3, 5, 6):
                    self.assertEqual(s["ledger"], start["ledger"])
                if number == 1:
                    self.assertEqual(s["available"]["SEEDS"], 29800000)
                if number == 4:
                    self.assertEqual(s["reports"][-1]["status"], "CLOSED")
                    self.assertEqual(s["audit"]["returned"], 14150000)
                if number == 6:
                    self.assertTrue(s["hold"])
                    self.assertFalse(any(s["available"].values()))
                    self.assertIn("мошенничеств", events[0]["note"])
                with self.assertRaisesRegex(ValueError, "Прогон завершён"):
                    self.call("step", step=s["step"])
                self.assertEqual(self.engine.read(s["id"])["ledger"], s["ledger"])

    def test_reopen_and_copy(self):
        start = self.call("scenario", number=6)["s"]
        frozen = self.call("step", step=start["step"])
        self.assertEqual(frozen["next"]["kind"], "PAY")
        copy = self.call("new", type="copy")["s"]
        self.assertFalse(copy.get("scenario"))
        self.assertTrue(copy["hold"])
        self.app = App(Engine(self.store, Fixture()))
        self.call("open", value=start["id"])
        result = self.call("step", step=frozen["s"]["step"], all=True)
        self.assertEqual(result["event"]["code"], "FROZEN")
        self.assertIsNone(result["next"])

    def test_only_six_numbers_create_checks(self):
        before = self.store.runs()
        for number in (-1, 0, 7, 8, 9, True, 1.7):
            with self.assertRaises(ValueError):
                self.call("scenario", number=number)
        self.assertEqual(before, self.store.runs())

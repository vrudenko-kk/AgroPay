"""The two-step revocation demo starts after P001, independently of MAIN."""

import json
import tempfile
import unittest
from pathlib import Path

from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.storage import Store
from agropay.web import App


class RevocationDemo(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = Store(Path(folder.name) / "demo.sqlite")
        self.engine = Engine(self.store, Fixture())
        self.run_id = self.engine.scenario(5)
        self.start = self.engine.read(self.run_id)

    def check_result(self, state):
        revoke, refused = state["events"][-2:]
        self.assertEqual(state["step"], 2)
        self.assertEqual(revoke["code"], "OK_REVOKE")
        self.assertEqual(refused["code"], "SUPPLIER_REVOKED")
        self.assertEqual(refused["invoice"], "INV-P002")
        self.assertLess(revoke["time"], refused["time"])
        self.assertLessEqual(refused["document"]["time"], refused["time"])
        self.assertFalse(refused["postings"])
        self.assertEqual(list(state["paid"]), ["P001"])
        self.assertEqual(state["paid"], self.start["paid"])
        self.assertEqual(state["ledger"], self.start["ledger"])
        self.assertEqual(state["balance"], 142000000)
        self.assertEqual(state["audit"]["gross"], 28000000)
        self.assertEqual(state["audit"]["ACCEPTED"], 1)
        self.assertFalse(state["audit"]["errors"])

    def test_step_resume_and_parent_isolation(self):
        self.assertEqual(self.start["events"][-1]["id"], "P001")
        self.assertEqual(self.start["sellers"]["D01"]["status"], "ALLOWLISTED")
        self.engine.step(self.run_id)
        resumed = Engine(self.store, Fixture())
        middle = resumed.read(self.run_id)
        self.assertEqual(middle["sellers"]["D01"]["status"], "REVOKED")
        self.assertLess(self.start["time"], middle["time"])
        resumed.step(self.run_id)
        self.check_result(resumed.read(self.run_id))
        with self.assertRaisesRegex(ValueError, "Прогон завершён"):
            resumed.step(self.run_id)

        # The exact same invoice still passes in the original run.
        parent = self.start["parent"]
        self.assertEqual(resumed.step(parent, 9)["code"], "OK")
        self.assertEqual(list(resumed.read(parent)["paid"]), ["P001", "P002"])
        self.assertEqual(resumed.step(parent, 11)["id"], "T006")
        self.check_result(resumed.read(self.run_id))

    def test_finish_and_export(self):
        app = App(self.engine)
        session = [self.run_id, "farmer", self.start["owner"]]
        before = json.loads(app.handle(session, "/api/state", {}))
        self.assertEqual(before["next"]["kind"], "REVOKE_SUPPLIER")
        body = dict(action="step", role="farmer", run=self.run_id, step=0, all=True)
        result = json.loads(app.handle(session, "/api/action", body))
        self.assertIsNone(result["next"])
        self.check_result(result["s"])
        exported = json.loads(app.handle(session, "/export/comparison.json", {}))
        self.assertEqual(
            [r["reason_code"] for r in exported if r["case_id"] == "REVOKE"],
            ["OK_REVOKE", "SUPPLIER_REVOKED"],
        )

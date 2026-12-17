"""Interactive time is taken from the server, including after reopening a run."""

import json
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path

from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.storage import Store
from agropay.web import App, REPORTS


class InteractiveTime(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = Store(Path(folder.name) / "live.sqlite")
        self.fixture = Fixture()
        self.engine = Engine(self.store, self.fixture)
        self.now = datetime(2026, 12, 16, 20, 59, 50, tzinfo=UTC)
        self.app = App(self.engine, clock=self.clock)
        self.session = [self.app.start, "farmer", self.fixture.initial["owner"]]

    def clock(self):
        return self.now.isoformat()

    def call(self, action=None, **kw):
        body = dict(kw, action=action, role=self.session[1], run=self.session[0])
        path = "/api/action" if action else "/api/state"
        return json.loads(self.app.handle(self.session, path, body))

    def pay(self, action="execute", invoice="INV-T011", **overrides):
        i = self.fixture.initial["invoices"][invoice]
        command = dict(kind="PAY", key="same", invoice=i["id"], version="2", revision="1",
                       amount=str(i["amount"] // 100), seller=i["seller"], inn=i["inn"],
                       address=i["address"], cat=i["cat"])
        return self.call(action, **(command | overrides))

    def test_preview_confirmation_and_retry_across_midnight(self):
        before = self.call()["s"]
        self.assertEqual(before["time"], self.clock())
        self.assertEqual(before["balance"], 33950000)
        preview = self.pay("preview", date="2099-01-01T00:00:00+03:00")
        self.assertEqual(preview["event"]["time"], self.clock())
        self.assertEqual(preview["event"]["code"], "OK")
        self.assertEqual(preview["s"]["ledger"], before["ledger"])
        self.now += timedelta(seconds=15)
        paid = self.pay(date="1900-01-01T00:00:00Z", time="bogus")
        self.assertEqual(paid["event"]["time"], self.clock())
        self.assertNotIn("date", paid["event"])
        self.assertEqual(paid["event"]["after"], 31550000)
        self.now += timedelta(days=1)
        self.app = App(Engine(self.store, self.fixture), clock=self.clock)
        retry = self.pay()
        self.assertEqual(retry["event"]["code"], "IDEMPOTENT_REPLAY")
        self.assertEqual(retry["event"]["time"], self.clock())
        self.assertEqual(retry["s"]["ledger"], paid["s"]["ledger"])
        self.assertEqual(retry["s"]["events"][:-1], paid["s"]["events"])
        self.assertEqual(self.pay(amount="24000.01")["event"]["code"], "ID_CONFLICT")
        with self.assertRaises(ValueError):
            self.call("clock", value="2099-01-02T01:00:00+03:00")
        self.assertEqual(self.call()["s"]["time"], self.clock())

    def test_roles_and_activation(self):
        self.now = datetime(2033, 12, 31, 21, 30, 10, tzinfo=UTC)
        draft = self.call("new", type="draft")["s"]
        self.assertEqual(draft["policy"]["start"], self.clock())
        self.call("role", value="farmer")
        signed = self.call("execute", kind="SIGN", version="2", key="s")
        self.assertEqual(signed["event"]["time"], self.clock())
        self.now += timedelta(minutes=2)
        self.call("role", value="bank")
        issued = self.call("execute", kind="ISSUE", key="b")
        self.assertEqual(issued["event"]["time"], self.clock())
        self.assertEqual(issued["s"]["status"], "ACTIVE")
        self.call("role", value="supplier", seller="D04")
        self.now += timedelta(minutes=10)
        invoice = self.call("execute", kind="INVOICE", invoice="Fuel-New", cat="FUEL",
                            key="i", lines=[dict(qty="100", price="83", unit="l", item="FUEL-01")])
        self.assertEqual(invoice["s"]["invoices"]["Fuel-New"]["time"], self.clock())
        for path in REPORTS:
            with self.assertRaisesRegex(ValueError, "Нет доступа"):
                self.app.handle(self.session, path, {})

    def test_deterministic_replay_and_live_copy(self):
        self.call("scenario", number=3)
        source = self.call("step", step=20)["s"]
        history = self.engine.read(source["id"])["events"]
        self.assertEqual(source["events"][-1]["code"], "CATEGORY_LIMIT")
        self.assertTrue(source["time"].startswith("2027-04-06"))
        live = self.call("new", type="copy")["s"]
        self.assertEqual(live["time"], self.clock())
        self.assertEqual(live["events"][-1]["time"], self.clock())
        self.assertEqual(live["audit"], source["audit"])
        def get_remaining(s):
            return datetime.fromisoformat(s["policy"]["end"]) - datetime.fromisoformat(s["time"])
        self.assertEqual(get_remaining(live), get_remaining(source))
        self.now += timedelta(hours=2)
        again = self.call("new", type="copy")["s"]
        self.assertEqual(again["policy"], live["policy"])
        self.assertEqual(get_remaining(again), get_remaining(source) - timedelta(hours=2))
        self.assertEqual(self.engine.read(source["id"])["events"], history)

    def test_expiry_between_preview_and_confirm_settles_once(self):
        active = self.call("new", type="active")["s"]
        self.assertEqual(active["events"][0]["time"], self.clock())
        self.assertEqual(self.pay("preview", invoice="INV-P001")["event"]["code"], "OK")
        self.now = datetime.fromisoformat(active["policy"]["end"])
        reply = self.pay(invoice="INV-P001")
        self.assertEqual(reply["event"]["code"], "EXPIRED")
        self.assertEqual(reply["s"]["status"], "CLOSED")
        self.assertEqual(reply["s"]["audit"]["returned"], 170000000)
        self.assertEqual(self.call()["s"]["audit"]["delta"], 0)
        self.assertEqual(len(self.call()["s"]["ledger"]), 2)

    def test_control_demo_retains_relative_deadlines(self):
        state = self.call("monitor_demo")["s"]
        def find(s, key):
            return next(item for item in s["monitor"]["rows"] if item["key"] == key)
        seed = find(state, "seed:UPD-P001")
        self.assertEqual(self.now - datetime.fromisoformat(seed["due"]), timedelta(minutes=30))
        self.assertEqual(find(state, "sulphur:UPD-P006")["state"], "issue")
        self.now += timedelta(hours=24)
        self.assertEqual(find(self.call()["s"], "sulphur:UPD-P006")["state"], "late")

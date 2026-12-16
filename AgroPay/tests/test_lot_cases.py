"""Real SQLite transactions and role projections for the lot follow-up workflow."""

import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.monitor import monitor
from agropay.storage import Store
from agropay.web import App

SULPHUR = "sulphur:UPD-P006"
OTHER = "sulphur:UPD-P007"
DUE = "2027-05-16T12:00:00+03:00"
END = "2027-05-18T09:00:00+03:00"


class LotCases(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Path(tmp.name) / "test.sqlite"
        self.data = Fixture()
        self.owner = self.data.initial["owner"]
        self.engine = Engine(Store(self.db), self.data)
        self.run_id = self.engine.control_demo()

    def read(self):
        return self.engine.read(self.run_id)

    def register(self, role="farmer"):
        return monitor(self.read(), role)

    def row(self, ref=SULPHUR, role="farmer"):
        return next(r for r in self.register(role)["rows"] if r["key"] == ref)

    def write(self, outcome, role="farmer", ref=SULPHUR, note="Протокол № 8", **kw):
        revision = kw.pop("revision", None)
        if revision is None:
            revision = len(self.read().get("checks", {}).get(ref, []))
        cmd = {
            "kind": "FARM_CHECK" if role == "farmer" else "BANK_CHECK",
            "outcome": outcome,
            "ref": ref,
            "note": note,
            "revision": revision,
            **kw,
        }
        return self.engine.execute(
            self.run_id, cmd, role, self.owner if role == "farmer" else "bank"
        )

    def test_demo_scope_and_deadlines(self):
        demo = self.register()
        self.assertEqual(demo["queue"]["keys"], ["seed:UPD-P001", SULPHUR])
        self.assertEqual(demo["queue"]["amount"], 44600000)
        self.assertEqual(self.row("seed:UPD-P001")["state"], "late")
        self.assertNotEqual(
            self.row("seed:UPD-P001")["due"], self.row("seed:UPD-P001")["until"]
        )
        self.assertIn("12 мг/кг", self.row()["fact"])
        self.assertEqual(self.row()["state"], "issue")
        self.assertEqual(self.row(OTHER)["state"], "ok")
        self.assertNotEqual(self.row()["lot"]["id"], self.row(OTHER)["lot"]["id"])
        self.assertEqual(self.row()["lot"]["seller"], "Дизель-04")
        for t, expected in [
            ("11:59:59", "issue"),
            ("12:00:00", "issue"),
            ("12:00:01", "late"),
        ]:
            self.engine.tick(self.run_id, "2027-05-16T" + t + "+03:00")
            self.assertEqual(self.row()["state"], expected)
        original = self.engine.read(self.read()["parent"])
        self.assertFalse(original.get("checks"))
        self.assertEqual(original["mode"], "REFUND")
        self.assertFalse(self.engine.read(self.engine.scenario(8)).get("checks"))

    def test_return_accept_history_no_payment_or_unlock(self):
        self.engine.execute(self.run_id, {"kind": "FREEZE", "note": "Проверка"}, "bank")
        before = self.read()
        for outcome, role, kw in (
            ("pass", "bank", {}),
            ("skip", "farmer", {}),
            ("wait", "farmer", {}),
            ("measure", "farmer", {"reading": "-0.000001"}),
            ("measure", "farmer", {"reading": "10", "note": " "}),
        ):
            self.assertEqual(self.write(outcome, role, **kw)["result"], "REJECTED")
        self.assertEqual(self.write("measure", reading="10.000001")["code"], "OK_CHECK")
        self.assertEqual(self.write("pass", "bank")["result"], "REJECTED")
        self.assertEqual(
            self.write("measure", reading="10", until=END)["code"], "OK_CHECK"
        )
        self.assertEqual(self.row()["responsible"], "bank")
        self.assertTrue(self.row(role="bank")["review"])
        self.assertEqual(self.write("fail", "bank", note="   ")["result"], "REJECTED")
        self.assertEqual(
            self.write("fail", "bank", note="Нужен номер партии")["code"], "OK_CHECK"
        )
        self.assertEqual(self.row()["responsible"], "farmer")
        self.assertEqual(self.row()["state"], "issue")
        self.assertEqual(
            self.write("measure", reading="9.7", until=END, note="Лаборатория № 9")[
                "code"
            ],
            "OK_CHECK",
        )
        self.assertEqual(
            self.write("pass", "bank", note="Партия сверена")["code"], "OK_CHECK"
        )
        self.assertNotIn(SULPHUR, self.register()["queue"]["keys"])
        self.assertEqual(self.register()["queue"]["amount"], 28000000)
        self.assertEqual(self.row()["history"], self.row(role="bank")["history"])
        log = self.row()["history"]
        self.assertIn("паспорт качества № 6", log[0]["note"])
        self.assertEqual(
            [h["value"] for h in log if "value" in h], ["12", "10.000001", "10", "9.7"]
        )
        self.assertEqual(log[-3]["note"], "Нужен номер партии")
        self.assertEqual(log[-1]["note"], "Партия сверена")
        after = self.read()
        for field in (
            "ledger",
            "balance",
            "available",
            "spent",
            "paid",
            "status",
            "hold",
            "audit",
        ):
            self.assertEqual(before[field], after[field], field)
        self.assertTrue(after["hold"])
        self.assertTrue(
            all(not e["postings"] for e in after["events"][len(before["events"]) :])
        )

    def test_expired_while_under_review_and_after_acceptance(self):
        self.write("measure", reading="10", until=END)
        self.engine.tick(self.run_id, "2027-05-18T08:59:59+03:00")
        self.assertTrue(self.row(role="bank")["review"])
        self.engine.tick(self.run_id, END)
        self.assertFalse(self.row(role="bank")["review"])
        self.assertEqual(
            self.write("pass", "bank", until="2028-01-01T00:00:00Z")["result"],
            "REJECTED",
        )
        for old in ("", END):
            self.assertEqual(
                self.write("measure", reading="10", until=old)["result"], "REJECTED"
            )
        new = "2027-05-19T10:00:00+03:00"
        self.write("measure", reading="10", until=new)
        self.assertEqual(self.write("pass", "bank")["code"], "OK_CHECK")
        self.assertFalse(self.row()["due"])
        self.engine.tick(self.run_id, new)
        self.assertEqual(self.row()["state"], "late")
        self.assertTrue(self.row()["attention"])
        self.assertEqual(self.row()["responsible"], "farmer")
        self.assertEqual(
            self.write("assign", "bank", until="2027-05-21T10:00:00+03:00")["code"],
            "OK_CHECK",
        )
        self.assertTrue(self.row()["expired"])

    def test_double_click_bank_request_and_repeated_decision(self):
        ref = "account:UPD-P004"
        ask = {"ref": ref, "revision": 0, "until": DUE, "key": "request"}
        self.assertEqual(self.write("assign", "bank", **ask)["code"], "OK_CHECK")
        self.assertEqual(self.write("assign", "bank", **ask)["result"], "REPLAY")
        self.assertEqual(
            self.write("assign", "bank", **dict(ask, until=END))["code"], "ID_CONFLICT"
        )
        self.assertEqual(len(self.row(ref)["history"]), 1)
        self.assertEqual(self.write("pass", ref=ref, until=END)["code"], "OK_CHECK")
        decision = {"ref": ref, "revision": 2, "key": "decision"}
        self.assertEqual(self.write("pass", "bank", **decision)["code"], "OK_CHECK")
        self.assertEqual(self.write("pass", "bank", **decision)["result"], "REPLAY")
        self.assertEqual(len(self.row(ref)["history"]), 3)
        self.assertFalse(self.row(ref)["due"])
        self.engine.tick(self.run_id, END)
        self.assertEqual(self.row(ref)["state"], "late")
        self.assertEqual(self.write("skip", ref=ref)["result"], "REJECTED")
        self.assertEqual(self.write("fail", ref=ref)["code"], "OK_CHECK")
        self.assertEqual(self.write("pass", ref=ref)["result"], "REJECTED")

    def test_concurrent_edits_and_replay_after_restart(self):
        def submit(i):
            return self.write(
                "measure", revision=2, reading=str(i), key="try-" + str(i)
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(submit, [9, 10]))
        self.assertCountEqual([e["result"] for e in results], ["ACCEPTED", "REJECTED"])
        winner = next(e for e in results if e["result"] == "ACCEPTED")
        self.engine = Engine(Store(self.db), self.data)
        self.assertEqual(submit(int(winner["reading"]))["result"], "REPLAY")
        self.assertEqual(
            self.write("measure", reading="8", revision=2, key=winner["key"])["code"],
            "ID_CONFLICT",
        )
        self.assertEqual(len(self.row()["history"]), 3)
        self.assertEqual(
            self.write("measure", reading="12", revision=3)["code"], "OK_CHECK"
        )
        self.assertEqual(self.write("pass", "bank", revision=3)["result"], "REJECTED")
        self.assertEqual(self.write("pass", "bank", revision=4)["result"], "REJECTED")

    def test_request_validation_and_isolation(self):
        ref = "diesel:UPD-P006"
        for who, k, due, note in [
            ("farmer", ref, DUE, "Тест"),
            ("bank", "kyc", DUE, "Тест"),
            ("bank", ref, DUE, " "),
            ("bank", ref, "", "Тест"),
            ("bank", ref, self.read()["time"], "Тест"),
            ("bank", SULPHUR, DUE, "Дубль"),
        ]:
            self.assertEqual(
                self.write("assign", who, k, note, until=due)["result"], "REJECTED"
            )
        self.assertEqual(
            self.write("assign", "bank", ref, until=DUE)["code"], "OK_CHECK"
        )
        queue = self.register()["queue"]
        self.assertEqual(
            (len(queue["keys"]), queue["count"], queue["amount"]), (3, 2, 44600000)
        )
        original = self.run_id
        self.run_id = self.engine.create(parent=original)
        self.write("pass", ref=ref)
        self.assertEqual(self.write("pass", "bank", ref)["code"], "OK_CHECK")
        self.assertIn(SULPHUR, self.register()["queue"]["keys"])
        self.assertEqual(self.row()["state"], "issue")
        self.assertEqual(self.write("pass", "bank", OTHER)["code"], "OK_CHECK")
        self.assertEqual(self.row()["state"], "issue")
        self.run_id = original
        self.assertEqual(self.register()["queue"], queue)

    def test_only_settled_refund_reduces_accepted_amount(self):
        self.run_id = self.engine.scenario(7)
        self.engine.step(self.run_id, 2)
        self.run_id = self.engine.create(parent=self.run_id)
        for k in (OTHER, "account:UPD-P007", SULPHUR):
            self.assertEqual(
                self.write("assign", "bank", k, until="2027-05-21T09:00:00Z")["code"],
                "OK_CHECK",
            )
        q = self.register()["queue"]
        self.assertEqual(q["count"], 2)
        self.assertEqual(q["returned"], 1660000)
        self.assertEqual(q["amount"], 31540000)
        self.assertEqual(self.row(OTHER)["lot"]["amount"], 14940000)
        self.assertEqual(self.row()["lot"]["amount"], 16600000)
        state = self.read()
        state["paid"]["P007"]["refunds"].clear()
        self.assertEqual(monitor(state, "bank")["queue"]["amount"], 33200000)
        state["pending"]["UPD-P006"] = state["docs"].pop("UPD-P006")
        q = monitor(state, "bank")["queue"]
        self.assertEqual(q["count"], 2)
        self.assertIsNone(q["amount"])
        self.assertIn("не подтверждена", q["reason"])

    def test_http_role_boundaries_and_csv(self):
        app = App(self.engine)
        bank = [self.run_id, "bank", "BANK-DEMO"]
        farmer = [self.run_id, "farmer", self.owner]
        supplier = [self.run_id, "supplier", "D04"]
        body = {
            "action": "execute",
            "kind": "BANK_CHECK",
            "ref": "kyc",
            "revision": "0",
            "outcome": "pass",
            "note": "Закрытые сведения",
            "key": "Скрытый ключ",
            "run": self.run_id,
            "role": "bank",
        }
        self.assertIn("OK_CHECK", app.handle(bank, "/api/action", body))
        for path in (
            "/api/state",
            "/export/monitor.csv",
            "/export/journal.csv",
            "/export/report.html",
        ):
            reply = app.handle(farmer, path, {})
            self.assertNotIn("Закрытые сведения", reply)
            self.assertNotIn("Скрытый ключ", reply)
        self.assertIn("Закрытые сведения", app.handle(bank, "/export/monitor.csv", {}))
        self.assertIn(
            "повторного анализа серы", app.handle(farmer, "/export/monitor.csv", {})
        )
        payload = json.loads(app.handle(supplier, "/api/state", {}))
        self.assertNotIn("monitor", payload["s"])
        self.assertNotIn("checks", payload["s"])
        with self.assertRaises(ValueError):
            app.handle(supplier, "/export/monitor.csv", {})
        before = self.read()["checks"]
        for who in (supplier, farmer):
            attack = dict(body, role=who[1], ref=SULPHUR, outcome="pass", revision="2")
            reply = json.loads(app.handle(who, "/api/action", attack))
            self.assertEqual(reply["event"]["code"], "UNAUTHORIZED")
        self.assertEqual(self.read()["checks"], before)

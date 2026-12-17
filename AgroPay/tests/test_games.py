import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

from agropay.domain import uid
from agropay.engine import Engine
from agropay.games import daily, solved
from agropay.import_csv import Fixture
from agropay.storage import Store
from agropay.web import command, visible


def route(field):
    def search(path, remaining):
        if not remaining:
            return path if path[-1] == field["finish"] else None
        a = path[-1]
        for b in remaining:
            if abs(a % 7 - b % 7) + abs(a // 7 - b // 7) == 1:
                result = search(path + [b], remaining - {b})
                if result:
                    return result

    return search([field["start"]], set(field["targets"]) - {field["start"]})


class GameTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.engine = Engine(Store(Path(tmp.name) / "games.sqlite"), Fixture())
        self.run_id = self.engine.scenario(8)
        self.initial = self.engine.read(self.run_id)
        self.board = daily(self.initial)
        self.steps = route(self.board["field"])
        self.signals = sorted(set.intersection(*map(set, self.board["layers"])))

    def send(self, kind, role="farmer", **values):
        owner = self.initial["owner"]
        body = dict(kind=kind, key=uid())
        body.update(values)
        c = command(body, self.engine.read(self.run_id), role, owner)
        return self.engine.execute(self.run_id, c, role, owner)

    def win(self, game="field", **kw):
        values = dict(day=self.board["day"], steps=self.steps if game == "field" else self.signals)
        return self.send("GAME_WIN", game=game, **{**values, **kw})

    def test_daily_missions(self):
        for i in range(60):
            day = date(2026, 12, 1) + timedelta(days=i)
            board = daily(dict(time=f"{day}T01:00:00+00:00"))
            fields = [board["field"], *board["alternatives"]]
            self.assertEqual(len({len(f["targets"]) for f in fields}), 8)
            for f in fields:
                path = route(f)
                self.assertTrue(solved(board, "field", path))
                self.assertFalse(solved(board, "field", path[:-1]))
                self.assertFalse(set(f["targets"]) & set(f["rocks"] + f["water"]))
            targets = list(set.intersection(*map(set, board["layers"])))
            self.assertEqual(len(targets), 3)
            self.assertTrue(solved(board, "orbit", targets))
            self.assertFalse(solved(board, "orbit", targets[:2]))
            self.assertFalse(solved(board, "orbit", targets + targets))

    def test_random_levels_share_one_daily_reward(self):
        paths = [route(f) for f in self.board["alternatives"]]
        self.assertEqual(self.win(steps=paths[0])["code"], "OK_GAME")
        self.assertEqual(self.win(steps=paths[-1])["result"], "REJECTED")
        self.assertEqual(self.win()["result"], "REJECTED")
        self.assertEqual(len(self.engine.read(self.run_id)["promos"]), 1)

    def test_invalid_claims_and_roles(self):
        self.assertEqual(self.win(role="bank")["code"], "UNAUTHORIZED")
        for e in [self.win(day="yesterday"), self.win(steps=self.steps[:-1]),
                  self.win(steps=self.steps[::-1]), self.win(steps=self.steps + self.steps[:1]),
                  self.win("orbit", steps=[False, 1, 2]), self.win("orbit", steps=list(range(7))),
                  self.send("REDEEM", promo="UNKNOWN")]:
            self.assertEqual(e["result"], "REJECTED")
            self.assertFalse(e["postings"])
        self.assertFalse(self.engine.read(self.run_id).get("promos"))

    def test_offers_and_payment(self):
        for game, expected in [("field", 788500), ("orbit", 2232000)]:
            before = self.engine.read(self.run_id)
            win = self.win(game)
            self.assertEqual(win["code"], "OK_GAME")
            self.assertEqual(self.win(game)["result"], "REJECTED")
            promo = win["promo"]
            self.assertEqual(self.send("REDEEM", role="bank", promo=promo)["code"], "UNAUTHORIZED")
            with ThreadPoolExecutor(2) as pool:
                results = list(pool.map(lambda _: self.send("REDEEM", promo=promo, price="0"), range(2)))
            self.assertCountEqual([e["result"] for e in results], ["ACCEPTED", "REJECTED"])
            invoice = next(e["invoice"] for e in results if e["result"] == "ACCEPTED")
            state = self.engine.read(self.run_id)
            self.assertEqual(before["balance"], state["balance"])
            self.assertEqual(before["ledger"], state["ledger"])
            self.assertEqual(state["invoices"][invoice]["amount"], expected)
            self.assertEqual(state["promos"][promo]["invoice"], invoice)
            self.assertNotIn("promos", visible(self.engine.read(self.run_id), "supplier", "D04"))
            pay = dict(invoice=invoice, fromInvoice="yes", revision=1, version=2)
            self.assertEqual(self.send("PAY", amount="1", **pay)["code"], "AMOUNT_MISMATCH")
            self.assertEqual(self.send("PAY", amount=str(expected // 100), **pay)["code"], "OK")
            state = self.engine.read(self.run_id)
            self.assertEqual(state["balance"], before["balance"] - expected)
            self.assertFalse(state["audit"]["errors"])

    def test_freeze_keeps_coupon(self):
        promo = self.win()["promo"]
        self.send("FREEZE", "bank", note="test")
        self.assertEqual(self.send("REDEEM", promo=promo)["code"], "FROZEN")
        self.send("UNFREEZE", "bank", note="test")
        self.assertEqual(self.send("REDEEM", promo=promo)["code"], "OK_PROMO")

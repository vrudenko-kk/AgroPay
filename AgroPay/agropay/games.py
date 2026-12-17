"""Daily puzzles and fixed demo offers. No money moves in either command."""

from datetime import datetime
from random import Random

from .domain import MSK, require, uid
from .operations import document
from .policy import payment

# Each template is a witness that the highlighted cells have a single-stroke route.
GLYPHS = [
    [21, 14, 7, 8, 1, 2, 3, 4, 5, 12, 13, 20, 27, 34, 33, 40, 39, 38, 37,
     30, 29, 22, 15, 16, 17, 18, 25, 24],
    [42, 35, 28, 21, 14, 15, 8, 9, 10, 11, 12, 19, 20, 27, 34, 41, 40, 39,
     38, 37, 30, 23, 16, 17, 18, 25, 24],
    [6, 5, 4, 3, 2, 1, 8, 7, 14, 21, 28, 29, 36, 37, 44, 45, 46, 39, 40,
     33, 34, 27, 20, 19, 12, 11, 10, 17, 24],
]
SHORT_GLYPHS = [
    [42, 35, 28, 21, 14, 7, 8, 9, 10, 11, 12, 19, 26, 33, 32, 31, 24],
    [0, 1, 2, 3, 4, 5, 6, 13, 20, 19, 18, 25, 32, 39, 38, 37, 30, 23, 24],
    [6, 13, 20, 27, 34, 41, 48, 47, 46, 45, 44, 43, 42, 35, 28, 21, 14, 15, 16, 17, 24],
    [42, 43, 44, 37, 30, 29, 28, 21, 14, 7, 0, 1, 2, 3, 4, 5, 6, 13, 20, 19, 18, 17, 24],
    [0, 7, 14, 15, 16, 9, 2, 3, 4, 5, 6, 13, 20, 27, 34, 41, 48, 47, 46, 45, 44, 37,
     30, 31, 24],
]
OFFERS = {
    "field": dict(item="FUEL-01", seller="D04", qty=100, percent=5),
    "orbit": dict(item="FERT-01", seller="D02", qty=1, percent=7),
}


def field_board(route, rng):
    for _ in range(rng.randrange(4)):
        route = [7 * (i % 7) + 6 - i // 7 for i in route]
    if rng.randrange(2):
        route = [i + 6 - 2 * (i % 7) for i in route]
    obstacles = rng.sample(sorted(set(range(49)) - set(route)), 6)

    return dict(start=route[0], finish=route[-1], targets=sorted(route),
                rocks=obstacles[:3], water=obstacles[3:])


def daily(s):
    day = datetime.fromisoformat(s["time"]).astimezone(MSK).date()
    rng = Random(day.isoformat())
    # Keep the original daily field and sensor sequence stable for existing sessions.
    primary = GLYPHS[day.toordinal() % len(GLYPHS)]
    field = field_board(primary, rng)

    # Three common signals. Each of the six decoys is absent on one sensor.
    sites = rng.sample(range(64), 9)
    layers = [sorted(sites[:3] + [v for j, v in enumerate(sites[3:]) if j % 3 != k])
              for k in range(3)]
    alternatives = [field_board(route, rng) for route in SHORT_GLYPHS + GLYPHS if route != primary]
    return dict(day=day.isoformat(), offers=OFFERS, layers=layers,
                field=field, alternatives=alternatives)


def solved(board, mode, steps):
    if not isinstance(steps, list) or not all(type(v) is int for v in steps):
        return False
    if len(steps) != len(set(steps)):
        return False
    if mode == "orbit":
        layers = [set(layer) for layer in board["layers"]]
        return (3 <= len(steps) <= 6 and set(steps) <= set.union(*layers)
                and set.intersection(*layers) <= set(steps))
    if mode != "field" or not steps:
        return False
    targets = sorted(steps)
    return (any(targets == f["targets"] and steps[0] == f["start"] and steps[-1] == f["finish"]
                for f in [board["field"], *board["alternatives"]])
            and all(abs(a % 7 - b % 7) + abs(a // 7 - b // 7) == 1
                    for a, b in zip(steps, steps[1:])))


def game_action(s, c, audit):
    require(s["mode"] == "FREE" and s["status"] != "CLOSED", "INVALID_TRANSITION")
    promos = s.setdefault("promos", {})
    if c["kind"] == "GAME_WIN":
        board, mode = daily(s), c["game"]
        require(c["day"] == board["day"], "Задание сменилось. Обновите страницу.")
        require(solved(board, mode, c["steps"]), "Задание ещё не выполнено.")
        require(not any(p["day"] == board["day"] and p["game"] == mode for p in promos.values()),
                "Промокод за эту миссию уже получен.")
        code = ("FIELD-" if mode == "field" else "ORBIT-") + uid()[:8].upper()
        require(code not in promos)
        offer = OFFERS[mode]
        price = s["catalog"][offer["item"]]["price"]
        promos[code] = dict(offer, game=mode, day=board["day"], original=price,
                            price=price * (100 - offer["percent"]) // 100)
        c["promo"] = code
        return "OK_GAME"

    offer = promos.get(c["promo"])
    require(offer, "Промокод не найден в этом запуске.")
    require(not offer.get("invoice"), "По этому промокоду уже есть счёт.")
    require(not s["hold"], "FROZEN")
    require(s["status"] == "ACTIVE", "INVALID_TRANSITION")
    require(not audit["errors"], "RECONCILIATION_ERROR")
    product = s["catalog"][offer["item"]]
    number = "BONUS-" + uid().upper()
    line = dict(item=offer["item"], unit=product["unit"], qty=str(offer["qty"]),
                price=offer["price"], amount=offer["price"] * offer["qty"])
    document(s, dict(kind="INVOICE", seller=offer["seller"], cat=product["cat"],
                     invoice=number, lines=[line]))
    doc = s["invoices"][number]
    # Check eligibility before consuming a coupon. A rejection rolls back this draft.
    payment(s, dict(doc, invoice=number, version=s["policy"]["version"],
                    revision=doc["version"]), preview=True)
    doc.update(promo=c["promo"], saving=offer["original"] * offer["qty"] - doc["amount"])
    offer["invoice"] = number
    c.update(invoice=number, seller=offer["seller"], cat=product["cat"])
    return "OK_PROMO"

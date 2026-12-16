"""Independent offline audit of canonical exports. No imports from the payment engine."""

import csv
import json
import sys
from collections import Counter
from decimal import Decimal
from pathlib import Path

root = Path(sys.argv[1] if len(sys.argv) > 1 else "artifacts")
with open("demo_data.csv", encoding="utf-8-sig", newline="") as f:
    rows = list(csv.DictReader(f, delimiter=";"))
limits = {
    r["category"]: int(Decimal(r["limit_rub"]) * 100)
    for r in rows
    if r["record_type"] == "BUDGET"
}
cap = int(Decimal(next(r["limit_rub"] for r in rows if r["id"] == "SINGLE-CAP")) * 100)
wallet = "WALLET-" + next(r["advance_id"] for r in rows if r["record_type"] == "FARM")
bank = "BANK-DEMO"


def load(name):
    return json.loads((root / name).read_text(encoding="utf-8"))


def check(ok, label):
    if not ok:
        raise ValueError(label)


for case, a in load("audit.json").items():
    log = load(case + "-events.json")
    rows = load(case + "-ledger.json")
    run = log[0]["run"]
    postings = {r["id"]: r for r in rows}
    check(len(postings) == len(rows), "Повтор ID")
    money = Counter()
    spending = Counter()
    qty = Counter()
    funds = 0
    for e in log:
        label = case + " " + e["id"]
        kind = e["kind"]
        party = "DEMO-" + e.get("seller", "")
        route = {
            "ISSUE": (bank, wallet),
            "PAY": (wallet, party),
            "RETURN_TO_BANK": (wallet, bank),
            "REFUND": (party, wallet),
        }
        check(e["before"] == funds and e["run"] == run, label)
        if kind in route and e["result"] == "ACCEPTED":
            check(len(e["postings"]) == 1, label)
            r = postings.pop(e["postings"][0])
            check(
                (r["run"], r["n"], r["kind"], r["sender"], r["recipient"], r["amount"])
                == (run, e["n"], kind, *route[kind], e["amount"]),
                label,
            )
            money[kind] += r["amount"]
            funds += r["amount"] * (1 if r["recipient"] == wallet else -1)
            if kind in ("PAY", "REFUND"):
                k = e["cat"]
                spending[k] += r["amount"] * (1 if kind == "PAY" else -1)
                check(
                    0 <= spending[k] <= limits[k]
                    and r["amount"] <= cap
                    and e["version"] == 2,
                    label,
                )
        else:
            check(not e["postings"], label)
        if kind.startswith("DELIVERY_"):
            qty[e["item"]] += Decimal(e["qty"]) * (
                -1 if kind == "DELIVERY_CORRECTION" else 1
            )
        check(
            e["after"] == funds >= 0
            and all(spending[k] == e["spent"][k] for k in limits),
            label,
        )
    check(not postings and funds == 0 and log[-1]["status"] == "CLOSED", case)
    check(qty == {k: Decimal(v) for k, v in a["quantities"].items()}, case)
    for k, v in {
        "issued": "ISSUE",
        "gross": "PAY",
        "returned": "RETURN_TO_BANK",
        "refunds": "REFUND",
    }.items():
        check(a[k] == money[v], k)
    check(sum(spending.values()) == a["net"] and a["delta"] == 0, case)
    for suffix in (".html", "-farmer.html"):
        doc = (root / (case + suffix)).read_text(encoding="utf-8")
        totals = "".join(
            "<td>" + format(a[k] // 100, ",").replace(",", " ") + " ₽</td>"
            for k in (
                "issued",
                "gross",
                "refunds",
                "net",
                "returned",
                "balance",
                "delta",
            )
        )
        check(totals in doc, case + suffix)
        if case == "REFUND":
            check("<td>KUPD-R001</td><td>Корректировка</td>" in doc, "KUPD-R001" + suffix)
            check("<td>-200 л</td><td>-16 600 ₽</td>" in doc, "Вычет" + suffix)
            check("<td>3 800 л</td>" in doc and qty["FUEL-01"] == 3800, "Топливо" + suffix)
    print(
        case,
        run,
        len(log),
        "решений,",
        len(rows),
        "проводок. Оба отчёта и объёмы совпали. Баланс",
        funds,
    )

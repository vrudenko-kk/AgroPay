"""Independent, no-install Python verification notebook and its browser view."""

import base64
import csv
import inspect
import json
from contextlib import redirect_stdout
from decimal import Decimal
from html import escape
from io import StringIO


def compare(data):
    """Сверяем реальные команды и контрольные значения из CSV."""
    rows = data["commands"]
    log = {
        (case, e["sequence"]): e
        for case, branch in data["cases"].items()
        for e in branch["events"]
        if case == e["case"] and e["sequence"]
    }
    assert len(log) == len(rows) == 42
    for row in rows:
        e = log.pop((row["case_id"], int(row["sequence"])))
        assert (row["id"], row["expected_result"], row["reason_code"]) == (
            e["id"],
            e["result"],
            e["code"],
        )
        for key, actual in [
            ("expected_wallet_rub", e["after"]),
            ("expected_category_spent_rub", e["category_spent"]),
        ]:
            if row[key] != "":
                assert Decimal(row[key]) * 100 == actual, row["id"]
        if e["kind"] == "RETURN_TO_BANK":
            assert Decimal(row["amount_rub"]) * 100 == e["amount"]
    assert not log
    for case in data["cases"]:
        n = sum(row["case_id"] == case for row in rows)
        print(f"{case}   {n} из {n} шагов совпали")


def reconcile(data):
    """Восстанавливаем остаток в копейках по фактическим проводкам."""
    bank, wallet = "BANK-DEMO", data["wallet"]
    totals = {}
    for case, branch in data["cases"].items():
        ledger = {p["id"]: p for p in branch["ledger"]}
        assert len(ledger) == len(branch["ledger"])
        balance = 0
        spent = 0
        run = branch["events"][0]["run"]
        for e in branch["events"]:
            party = "DEMO-" + e["seller"]
            routes = {
                "ISSUE": (bank, wallet),
                "PAY": (wallet, party),
                "RETURN_TO_BANK": (wallet, bank),
                "REFUND": (party, wallet),
            }
            kind = e["kind"]
            assert e["before"] == balance and e["run"] == run
            if kind in routes and e["result"] == "ACCEPTED":
                (key,) = e["postings"]
                p = ledger.pop(key)
                assert (p["n"], p["run"], p["kind"], p["amount"]) == (
                    e["n"],
                    run,
                    kind,
                    e["amount"],
                )
                assert (p["sender"], p["recipient"]) == routes[kind]
                change = p["amount"] * (1 if p["recipient"] == wallet else -1)
                balance += change
                if kind in ("REFUND", "PAY"):
                    spent -= change
            else:
                assert not e["postings"]
            assert e["after"] == balance >= 0, e["id"]
        assert not ledger and balance == 0
        (returned,) = [
            p["amount"] for p in branch["ledger"] if p["kind"] == "RETURN_TO_BANK"
        ]
        assert spent + returned == data["advance"]
        totals[case] = returned
        print(
            f"{case}   проводок {len(branch['ledger'])}   чистый расход {spent // 100:,} ₽   банку {returned // 100:,} ₽   баланс {balance} ₽".replace(
                ",", " "
            )
        )
    difference = totals["REFUND"] - totals["MAIN"]
    assert difference == sum(
        e["amount"] for e in data["cases"]["REFUND"]["ledger"] if e["kind"] == "REFUND"
    )
    print(
        f"Разница переводов банку равна возврату поставщика   {difference // 100:,} ₽".replace(
            ",", " "
        )
    )


def simulate(data):
    """Меняем цены, сохраняя исходные объёмы. Все лимиты контролируются отдельно."""
    for rate in (0, 5, 10, 15, 20):
        amounts = dict.fromkeys(data["limits"], 0)
        for cat, qty, price in data["goods"]:
            cents = (price * (100 + rate) + 50) // 100
            amounts[cat] += qty * cents
        total = sum(amounts.values())
        lack = max(0, total - data["advance"])
        short = sum(max(0, n - data["limits"][k]) for k, n in amounts.items())
        print(
            f"+{rate:2}%   закупки {total // 100:9,} ₽   дефицит аванса {lack // 100:7,} ₽   по статьям {short // 100:7,} ₽".replace(
                ",", " "
            )
        )


def save_notebook(folder, path, policy):
    with open(path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f, delimiter=";"))
    data = {
        "advance": policy["amount"],
        "limits": policy["limits"],
        "wallet": "WALLET-"
        + next(r["advance_id"] for r in rows if r["record_type"] == "FARM"),
        "commands": [
            {
                k: r[k]
                for k in (
                    "case_id",
                    "sequence",
                    "id",
                    "expected_result",
                    "reason_code",
                    "expected_wallet_rub",
                    "expected_category_spent_rub",
                    "amount_rub",
                )
            }
            for r in rows
            if r["record_type"] in ("PAYMENT", "EVENT")
        ],
        "cases": {},
        "goods": [
            [r["category"], int(r["quantity"]), int(Decimal(r["unit_price_rub"]) * 100)]
            for r in rows
            if r["record_type"] == "ITEM" and r["category"] in policy["limits"]
        ],
    }
    keys = [
        "case",
        "sequence",
        "id",
        "kind",
        "code",
        "result",
        "amount",
        "seller",
        "before",
        "after",
        "category_spent",
        "n",
        "postings",
        "run",
    ]
    for case in ("MAIN", "REFUND"):
        log = json.loads((folder / f"{case}-events.json").read_text(encoding="utf-8"))
        ledger = json.loads(
            (folder / f"{case}-ledger.json").read_text(encoding="utf-8")
        )
        data["cases"][case] = {
            "events": [{k: e[k] for k in keys} for e in log],
            "ledger": ledger,
        }
    heading = "AgroPay · Проверка расчётов"
    note = "Учебный симулятор. Сохранённые журналы, проводки и контрольные значения встроены. Для повторного расчёта откройте ноутбук в Jupyter с Python 3.11+ и выполните все ячейки по порядку. Сеть и папка проекта не нужны."
    cells = []

    def add(text, code=0, output=None):
        cell = {
            "cell_type": "code" if code else "markdown",
            "source": text.splitlines(True),
            "id": f"agro-{len(cells)}",
            "metadata": {},
        }
        if code:
            cell["execution_count"] = code
            cell["outputs"] = (
                [
                    {
                        "output_type": "stream",
                        "name": "stdout",
                        "text": output.splitlines(True),
                    }
                ]
                if output
                else []
            )
        cells.append(cell)

    add("# " + heading + "\n\n" + note)
    source = (
        "import json\nfrom decimal import Decimal\n\ndata = json.loads("
        + repr(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
        + ")"
    )
    add(source, 1)
    sections = []
    for n, (title, check) in enumerate(
        [
            ("Контрольные шаги", compare),
            ("Проводки и возврат", reconcile),
            ("Чувствительность к цене", simulate),
        ],
        2,
    ):
        script = inspect.getsource(check) + "\n" + check.__name__ + "(data)"
        add("## " + title)
        with redirect_stdout(StringIO()) as capture:
            check(data)
        output = capture.getvalue()
        add(script, n, output)
        sections.append(
            f"<h2>{title}</h2><pre>{escape(output)}</pre><details><summary>Код расчёта</summary><pre>{escape(script)}</pre></details>"
        )
    nb = {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "kernelspec": {
                "name": "python3",
                "language": "python",
                "display_name": "Python 3",
            }
        },
        "cells": cells,
    }
    content = json.dumps(nb, ensure_ascii=False, indent=1).encode()
    (folder / "AgroPay.ipynb").write_bytes(content)
    href = "data:application/x-ipynb+json;base64," + base64.b64encode(content).decode()
    html = f"""<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{heading}</title>
<style>body{{max-width:1080px;margin:4vh auto;padding:0 5%;font:16px/1.55 system-ui;color:#1c2622}}h1{{font-size:27px}}h2{{margin:28px 0 10px;font-size:21px}}pre{{background:#f4f6f7;padding:14px;overflow:auto;font:14px/1.8 monospace}}summary,a{{cursor:pointer;color:#005934;font-weight:600}}a{{display:inline-block;border:1px solid #bad1c9;padding:7px 14px;text-decoration:none;border-radius:5px}}p{{max-width:80ch}}</style>
<h1>{heading}</h1><p>{note}</p><a href="{href}" download="AgroPay.ipynb">Скачать AgroPay.ipynb</a>
{"".join(sections)}<p>Сценарии MAIN и REFUND независимы. Возврат остатка банку не подтверждает погашение кредита. Варианты изменения цен не меняют проведённые платежи.</p></html>"""
    (folder / "notebook.html").write_text(html, encoding="utf-8")

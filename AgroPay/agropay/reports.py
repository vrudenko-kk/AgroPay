import csv
import io
from collections import defaultdict
from decimal import Decimal
from html import escape

from .domain import categories, fmt, local, rub
from .evidence import finding, latest

UNITS = {"t": "т", "kg": "кг", "l": "л", "pcs": "шт.", "ha": "га", "m3": "м³", "service": "усл."}

LABELS = {
    "issued": "Выдано",
    "gross": "Поставщикам",
    "refunds": "Возврат товара",
    "net": "Чистый расход",
    "returned": "Банку",
    "balance": "Кошелёк",
    "delta": "Расхождение",
}


def journal(s):
    labels = categories(s["policy"])
    f = io.StringIO()
    w = csv.writer(f, delimiter=";")
    w.writerow(
        [
            "Запуск",
            "Аванс",
            "№",
            "Время МСК",
            "Роль",
            "ID",
            "Ключ",
            "Команда",
            "Версия",
            "Счёт",
            "Продавец",
            "Статья",
            "Сумма ₽",
            "До ₽",
            "После ₽",
            "Расход ₽",
            "Решение",
            "Код",
            "Причина",
            "Проводка",
            "Обращение",
            "Название статьи",
        ]
    )
    for e in s["events"]:
        w.writerow(
            [
                safe(x)
                for x in (
                    s["id"],
                    s["advance"],
                    e["n"],
                    local(e["time"]),
                    e["role"],
                    e["id"],
                    e["key"],
                    e["kind"],
                    e["version"],
                    e.get("invoice", ""),
                    e.get("seller", ""),
                    e.get("cat", ""),
                    rub(e["amount"]),
                    rub(e["before"]),
                    rub(e["after"]),
                    rub(e["category_spent"]) if e["category_spent"] is not None else "",
                    e["result"],
                    e["code"],
                    e["text"],
                    ",".join(e["postings"]),
                    e.get("task", ""),
                    labels.get(e.get("cat"), e.get("title", "")),
                )
            ]
        )
    return "\ufeff" + f.getvalue()


def safe(x):
    return (
        "'" + x
        if isinstance(x, str) and x.lstrip().startswith(("=", "+", "-", "@"))
        else x
    )


def table(title, cols, rows):
    def tr(row, tag="td"):
        return (
            "<tr>" + "".join(f"<{tag}>{escape(str(x))}</{tag}>" for x in row) + "</tr>"
        )

    return (
        f"<h2>{title}</h2><table>"
        + tr(cols.split("|"), "th")
        + "".join(map(tr, rows))
        + "</table>"
    )


def delivery_rows(s):
    """Signed document movements. A correction need not have a cash refund yet."""
    for d in s["docs"].values():
        correction = d["kind"] == "DELIVERY_CORRECTION"
        sign = -1 if correction else 1
        yield (
            d,
            sign * Decimal(d["qty"]),
            UNITS.get(d["unit"], d["unit"]),
            sign * d["amount"],
            "Корректировка" if correction else "Приёмка",
        )


def accepted_rows(s):
    for key, qty in s["audit"]["quantities"].items():
        item = s["catalog"][key]
        yield item["name"], Decimal(qty), UNITS.get(item["unit"], item["unit"])


def volume(qty, unit):
    return format(qty, ",f").replace(",", " ").replace(".", ",") + " " + unit


def html(s, bank=True):
    a, p = s["audit"], s["policy"]
    cats = categories(p)
    title = "Отчёт банка" if bank else "Отчёт хозяйства"
    out = f"""<!doctype html><html lang="ru"><meta charset="utf-8"><title>AgroPay · {title}</title>
    <style>body{{font:14px system-ui;margin:3% auto;width:94%;max-width:1150px;color:#112e3b}}
    h1,h2{{color:#0f7464}}h2{{font-size:17px;margin-top:24px;break-after:avoid}}
    table{{border-collapse:collapse;width:100%;font-size:12px}}
    td,th{{text-align:left;padding:7px;border-bottom:1px solid #d6e3e8;overflow-wrap:anywhere}}
    th{{background:#f3f8f9}}tr{{break-inside:avoid}}@media print{{@page{{size:A4 landscape}}
    body{{width:100%;margin:0}}td{{padding:4px}}}}</style>
    <h1>AgroPay · {title}</h1>Учебный симулятор · {escape(s["farm"])} · {s["advance"]} · {s["id"]} ·
    {s["mode"]} · {local(s["time"])} МСК · {s["status"]}<p>Закупки с {local(p["start"])} до
    {local(p["end"])} МСК, правая граница исключена. Возврат остатка не подтверждает погашение кредита.</p>"""
    out += table(
        "Сверка · " + escape(" / ".join(a["errors"]) or "без расхождений"),
        "|".join(LABELS.values()),
        [[fmt(a[k]) for k in LABELS]],
    )
    out += table(
        "Статьи",
        "Название|Доля|План|Лимит|Оплаты|Возвраты|Расход|Остаток|Доступно",
        [
            [v, f"{p['shares'][k] / 100:g}%"]
            + list(
                map(
                    fmt,
                    [
                        s["plans"][k],
                        p["limits"][k],
                        gross,
                        gross - s["spent"][k],
                        s["spent"][k],
                        p["limits"][k] - s["spent"][k],
                        s["available"][k],
                    ],
                )
            )
            for k, v in cats.items()
            for gross in [sum(e["amount"] for e in s["paid"].values() if e["cat"] == k)]
        ],
    )
    out += table(
        "Оплаты и приёмки",
        "ID|Дата МСК|Продавец|Счёт|Статья|Товар|Кол-во|Сумма|Документы|Проводка",
        [
            [
                e["id"],
                local(e["time"]),
                s["sellers"][e["seller"]]["name"],
                e["invoice"],
                cats[e["cat"]],
                s["catalog"][l["item"]]["name"],
                volume(Decimal(l["qty"]), UNITS.get(l["unit"], l["unit"])),
                fmt(l["amount"]),
                ", ".join(
                    d["id"]
                    for d in s["docs"].values()
                    if d["payment"] == e["id"] and d["item"] == l["item"]
                )
                or "Ожидается",
                ", ".join(e["postings"]),
            ]
            for e in s["events"]
            if e["kind"] == "PAY" and e["postings"]
            for l in e["document"]["lines"]
        ],
    )
    out += table(
        "Поставки",
        "УПД|Вид документа|Партия|Платёж|Дата|Позиция|Объём|Стоимость",
        [
            [
                d["id"],
                kind,
                d["batch"],
                d["payment"],
                local(d["time"]),
                d["item"],
                volume(qty, unit),
                fmt(amount),
            ]
            for d, qty, unit, amount, kind in delivery_rows(s)
        ],
    )
    out += table(
        "Принято с учётом корректировок",
        "Товар|Количество",
        [[name, volume(qty, unit)] for name, qty, unit in accepted_rows(s)],
    )
    out += table(
        "Обращения",
        "Счёт|Причина|Ответственный|Срок|Статус",
        [
            [
                t["invoice"],
                t["reason"],
                t["owner"],
                local(t["due"]),
                "Закрыто" if t["resolved"] else "Открыто",
            ]
            for t in s["tasks"].values()
        ],
    )
    out += table(
        "История условий",
        "Версия|Максимум|" + "|".join(cats.values()),
        [
            [
                h["version"],
                fmt(h["cap"]),
                *[fmt(h["limits"][k]) if k in h["limits"] else "—" for k in cats],
            ]
            for h in s["history"]
        ],
    )
    out += table(
        "Срезы и дополнения",
        "№|Дата|Состояние|Возврат товара|Банку|Кошелёк",
        [
            [
                h["n"],
                local(h["time"]),
                h["status"],
                *[fmt(h["amounts"][k]) for k in ("refunds", "returned", "balance")],
            ]
            for h in s["reports"]
        ],
    )
    if bank:
        if signals(s):
            out += table("Требует внимания", "Счета|Позиция|Сигнал", signals(s))
        out += table(
            "Проводки",
            "ID|№|Операция|Отправитель|Получатель|Сумма",
            [
                [
                    r["id"],
                    r["n"],
                    r["kind"],
                    r["sender"],
                    r["recipient"],
                    fmt(r["amount"]),
                ]
                for r in s["ledger"]
            ],
        )
    out += table(
        "История решений",
        "№|Дата|ID|Операция|Сумма|После|Код|Решение",
        [
            [
                e["n"],
                local(e["time"]),
                e["id"],
                e["kind"],
                fmt(e["amount"]),
                fmt(e["after"]),
                e["code"],
                e["text"],
            ]
            for e in s["events"]
        ],
    )
    return out + "</html>"


def signals(s, *, include_evidence=True):
    """Сигналы для разбора банком. Не участвуют в автоматическом решении."""
    from .domain import decimal

    series, volumes = defaultdict(dict), defaultdict(dict)
    checks = []
    missing = defaultdict(list)
    for doc in s["docs"].values():
        if doc["kind"] == "DELIVERY_ACCEPTED" and not latest(s, doc["id"]):
            missing[doc["seller"]].append(doc)
    for seller, docs in missing.items():
        if len(docs) >= 2:
            checks.append([
                ", ".join(dict.fromkeys(d["invoice"] for d in docs)),
                s["sellers"][seller]["name"],
                f"Нет независимого подтверждения по {len(docs)} УПД. Запросите документы третьей стороны.",
            ])
    if include_evidence:
        for ref, log in s.get("delivery_checks", {}).items():
            if log[-1]["differences"]:
                doc = s["docs"].get(ref) or s["pending"][ref]
                checks.append([doc["invoice"], "Сверка поставки · " + ref, finding(log[-1])])
    for pay in s["paid"].values():
        for line in pay["lines"]:
            k = pay["seller"], line["item"]
            item = s["catalog"][line["item"]]
            if item["price"] and item["price"] != line["price"]:
                checks.append(
                    [
                        pay["invoice"],
                        item["name"],
                        "Цена "
                        + fmt(line["price"])
                        + " при плане "
                        + fmt(item["price"]),
                    ]
                )
            # Splitting is seller-specific. The farm's plan spans all suppliers.
            series[k][pay["invoice"]] = None
            per_invoice = volumes[line["item"]]
            per_invoice[pay["invoice"]] = per_invoice.get(pay["invoice"], 0) + decimal(line["qty"])
    for (_, code), ids in series.items():
        item = s["catalog"][code]
        if len(ids) > 1:
            checks.append(
                [
                    ", ".join(ids),
                    item["name"],
                    "Несколько счетов. Проверить основания для отдельных партий.",
                ]
            )
    for code, ids in volumes.items():
        item = s["catalog"][code]
        qty = sum(ids.values())
        if decimal(item["plan"]) and qty > decimal(item["plan"]):
            checks.append(
                [
                    ", ".join(ids),
                    item["name"],
                    f"Закуплено {qty} при плане {item['plan']} {item['unit']}",
                ]
            )
    return checks

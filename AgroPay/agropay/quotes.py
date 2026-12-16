"""Local quote import. Only public aliases and normalized terms reach the browser."""
import csv
import re
from collections import Counter
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HEADER = ("Позиция;Наименование;Объём;Единица;План за единицу ₽;Поставщик;"
          "Дата предложения;Действует до;Регион и базис;Цена за единицу с НДС ₽;"
          "НДС;Минимальная партия;Доставка за партию с НДС ₽;Документ;Проверил").split(";")
BASIS = "Татарстан, Лаишевский район, до хозяйства"
NAMES = {
    "SEED-01": "Ульяновская 105 РС-1", "FERT-01": "Селитра Б",
    "FERT-02": "Аммофос NP 12:52", "CPP-01": "Виал ТрасТ ВСК",
    "CPP-02": "Балерина СЭ", "FUEL-01": "Дизельное топливо К5",
}


def number(value, field, zero=False):
    if not re.fullmatch(r"[0-9]{1,10}([.,][0-9]{1,6})?", value):
        raise ValueError(field)
    result = Decimal(value.replace(",", "."))
    if not result and not zero:
        raise ValueError(field)
    return result


def rounded(value):
    return int(value.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def parse(fields, catalog, demo):
    code, name, qty, unit, plan, seller, start, end, basis, price, vat, minimum, freight, doc, check = fields
    item = catalog.get(code)
    if not item or name != NAMES.get(code, item["name"]) or not Decimal(item["plan"]):
        raise ValueError("неизвестный товар или марка")
    volume = number(qty, "объём")
    if volume != Decimal(item["plan"]):
        raise ValueError("другой объём")
    if unit != {"l": "л", "t": "т"}.get(item["unit"], item["unit"]):
        raise ValueError("единица измерения")
    if number(plan, "план") * 100 != item["price"]:
        raise ValueError("другая плановая цена")
    if not any(fields[5:]):
        return None
    if not seller:
        raise ValueError("нет поставщика")
    if basis != BASIS:
        raise ValueError("регион или базис поставки")
    if not re.fullmatch(r"([1-9]?[0-9]|100)%", vat):
        raise ValueError("нужна ставка включённого НДС")
    lot = number(minimum, "минимальная партия")
    if lot > volume:
        raise ValueError("минимальная партия больше плана")
    try:
        first, last = date.fromisoformat(start), date.fromisoformat(end)
        if first > last:
            raise ValueError
    except ValueError:
        raise ValueError("срок действия") from None
    cents = rounded(number(price, "цена") * 100)
    delivery = rounded(number(freight, "доставка неизвестна или неверна", True) * 100)
    total = rounded(volume * cents) + delivery
    if not cents or total > 10**14:
        raise ValueError("цена или сумма вне диапазона")
    source = doc if not demo and re.fullmatch(r"KP-[A-Z]{1,6}-[0-9]{1,6}", doc) else ""
    return dict(item=code, start=first.isoformat(), end=last.isoformat(), vat=vat,
                price=cents, delivery=delivery, total=total, unitCost=rounded(total / volume),
                minimum=str(lot), source=source, checked=bool(source and check == "да"))


def load(path, catalog, demo=False):
    rows, keys = [], []
    try:
        with path.open(encoding="utf-8-sig", newline="") as stream:
            reader = csv.reader(stream, delimiter=";", strict=True)
            if next(reader, None) != HEADER:
                return {"error": "Неверная шапка CSV", "rows": []}
            while True:
                line = reader.line_num + 1
                raw = next(reader, None)
                if raw is None:
                    break
                fields = [v.strip() for v in raw]
                row = {"line": line}
                try:
                    if len(fields) != len(HEADER):
                        raise ValueError("число полей")
                    offer = parse(fields, catalog, demo)
                    if offer is None:
                        continue
                    row.update(offer)
                    row["alias"] = fields[5] if demo and fields[5] in ("А", "Б") else f"№ {line}"
                    keys.append((fields[0], fields[5].casefold(), row["start"], row["end"]))
                except ValueError as error:
                    row["error"] = str(error)
                    keys.append(None)
                rows.append(row)
    except (OSError, UnicodeError, csv.Error) as error:
        message = "CSV недоступен"
        if isinstance(error, csv.Error):
            message = f"Ошибка CSV около строки {reader.line_num}"
        return {"error": message, "rows": []}
    counts = Counter(keys)
    documents = Counter((r["item"], r["source"]) for r in rows if r.get("source"))
    for row, key in zip(rows, keys):
        if key and counts[key] > 1:
            row["error"] = "дубль поставщика за тот же период"
        elif key and documents[row["item"], row["source"]] > 1:
            row["error"] = "повтор документа для одной позиции"
    return {"rows": rows}

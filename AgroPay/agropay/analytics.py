"""Read-only repricing of the procurement basket in a run. All amounts in kopecks."""

from decimal import ROUND_HALF_UP, Decimal

from .domain import categories, cents, decimal
from .quotes import ROOT, load

REFERENCES = {
    "SEED-01": ("PRICE-SEED", "Своё Фермерство"),
    "FERT-01": ("PRICE-N", "МХК АТОМ"),
    "FERT-02": ("PRICE-NP", "МХК АТОМ"),
    "CPP-01": ("PRICE-CPP1", "Агропрогресс"),
    "CPP-02": ("PRICE-CPP2", "Агропрогресс"),
    "FUEL-01": ("PRICE-DT-DEC", "Татар-информ · розница"),
}


def rounded(value):
    return int(value.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def basket(data, state=None):
    current = state or data.initial
    cats = categories(current["policy"])
    metrics = {r["id"]: r for r in data.rows if r["record_type"] == "METRIC"}
    rows = []
    for code, item in current["catalog"].items():
        if item["cat"] not in cats or not decimal(item["plan"]):
            continue
        ref, source = REFERENCES.get(code, ("", "Смета хозяйства"))
        metric = metrics.get(ref, {})
        reference = None
        if metric.get("unit") == "RUB/" + item["unit"]:
            try:
                reference = cents(metric["quantity"])
            except (ValueError, ArithmeticError):
                pass
        rows.append(
            {
                "item": code,
                "source": source,
                "ref": ref,
                "reference": reference,
                "period": metric.get("period", ""),
                "region": metric.get("region", ""),
            }
        )
    estimates = {}
    for increase in (0, 5, 10, 15, 20):
        amounts = {k: 0 for k in cats}
        lines = []
        for row in rows:
            item = current["catalog"][row["item"]]
            price = rounded(Decimal(item["price"]) * (100 + increase) / 100)
            cost = rounded(price * decimal(item["plan"]))
            amounts[item["cat"]] += cost
            lines.append({"price": price, "cost": cost})
        estimates[str(increase)] = {
            "amounts": amounts,
            "total": sum(amounts.values()),
            "lines": lines,
        }
    return {
        "rows": rows, "estimates": estimates,
        "quotes": load(ROOT / "docs/quotes.csv", current["catalog"]),
        "example": load(ROOT / "tests/fixtures/quotes_demo.csv", current["catalog"], demo=True),
    }

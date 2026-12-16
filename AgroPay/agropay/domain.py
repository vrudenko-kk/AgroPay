import re
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from uuid import uuid4

CATS = {
    "SEEDS": "Семена",
    "FERT": "Удобрения",
    "CPP": "Защита растений",
    "FUEL": "Топливо",
}
MSK = timezone(timedelta(hours=3))
BANK = "BANK-DEMO"


def uid():
    return uuid4().hex[:12]


def require(ok, msg="INVALID_REQUEST"):
    if not ok:
        raise ValueError(msg)


def decimal(x):
    s = str(x).strip().replace(",", ".")
    require(re.fullmatch(r"-?\d{1,12}(?:\.\d{1,6})?", s))
    try:
        return Decimal(s)
    except InvalidOperation:
        raise ValueError("INVALID_REQUEST") from None


def cents(x):
    d = decimal(x) * 100
    require(d == int(d))
    return int(d)


def rub(x):
    return format(Decimal(x) / 100, "f")


def fmt(x):
    return (
        f"{Decimal(x) / 100:,.2f}".replace(",", " ")
        .replace(".", ",")
        .removesuffix(",00")
        + " ₽"
    )


def utc(x):
    d = datetime.fromisoformat(x)
    require(d.tzinfo is not None, "Укажите часовой пояс")
    return d.astimezone(UTC).isoformat()


def local(x):
    return datetime.fromisoformat(x).astimezone(MSK).strftime("%d.%m.%Y %H:%M:%S")


def categories(p):
    return {**CATS, **{key: info["title"] for key, info in p.get("custom", {}).items()}}


def limits(p):
    keys = categories(p)
    a, shares = p["amount"], p["shares"]
    require(
        0 < p["cap"] <= a and p["start"] < p["end"], "Проверьте сумму, максимум и срок"
    )
    require(
        set(shares) == set(keys)
        and sum(shares.values()) == 10000
        and min(shares.values()) >= 0,
        "Сумма неотрицательных долей должна быть 100%",
    )
    result = {k: a * shares[k] // 10000 for k in keys}
    order = sorted(keys, key=lambda k: a * shares[k] % 10000, reverse=True)
    for k in order[: a - sum(result.values())]:
        result[k] += 1
    return result


@dataclass(frozen=True)
class Command:
    id: str
    kind: str
    time: str
    key: str
    seller: str = ""
    inn: str = ""
    cat: str = ""
    invoice: str = ""
    amount: int = 0
    item: str = ""
    unit: str = ""
    qty: Decimal = Decimal(0)
    ref: str = ""
    address: str = ""
    version: int = 1

    def payload(self):
        return dict(asdict(self), qty=str(self.qty))


@dataclass(frozen=True)
class Expected:
    result: str
    reason_code: str
    wallet_rub: str
    category_spent_rub: str
    transfer: str

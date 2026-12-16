"""Versioned additions to the estimate, scoped to one run."""

import re
from copy import deepcopy

from .domain import categories, decimal, fmt, limits, require


def next_version(s):
    return max(s["policy"]["version"], s.get("withdrawn_version", 0)) + 1


def clean_label(value):
    value = " ".join(value.split())
    require(
        re.fullmatch(r"[\wА-Яа-яЁё][\w .,/()«»№–—+-]{1,55}", value),
        "Укажите название от 2 до 56 символов без специальных знаков",
    )
    return value


def normalized(name):
    return re.sub(r"[\W_]+", "", name.casefold().replace("ё", "е"))


def expense_details(s, c):
    item = clean_label(c["product"])
    title = clean_label(c["title"])
    require(
        normalized(title)
        and normalized(title)
        not in {
            normalized(x)
            for x in [
                *categories(s.get("proposal") or s["policy"]).values(),
                "OTHER",
                "Прочее",
            ]
        },
        "Такая статья уже есть в смете или её название зарезервировано",
    )
    require(
        normalized(item)
        and normalized(item)
        not in {normalized(x) for k, v in s["catalog"].items() for x in (k, v["name"])}
        and normalized(item)
        not in {
            normalized(x)
            for v in (s.get("proposal") or {}).get("custom", {}).values()
            for x in (v["product"], v["sku"])
        },
        "Позиция уже есть в каталоге. Выберите новый товар или услугу",
    )
    seller = s["sellers"].get(c.get("seller"))
    require(
        seller and seller["status"] == "ALLOWLISTED" and not seller.get("stale"),
        "SUPPLIER_NOT_ALLOWED",
    )
    require(
        c["unit"] in ("t", "kg", "l", "pcs", "ha", "service", "m3"),
        "Выберите единицу измерения",
    )
    qty = decimal(c["qty"])
    price = c["price"]
    require(
        0 < qty
        and type(price) is int
        and 0 < price < 10**14
        and qty * price == int(qty * price)
        and qty * price < 10**14,
        "Укажите положительные объём и цену. Стоимость должна быть точной до копейки",
    )
    profile = c.get("profile", "general")
    require(profile in ("general", "meat", "food"), "Проверьте профиль контроля")
    return {
        **({"profile": profile} if profile != "general" else {}),
        "title": title,
        "product": item,
        "unit": c["unit"],
        "seller": c["seller"],
        "qty": str(qty),
        "price": price,
        "plan": int(qty * price),
    }


def extend(s, new, details, share):
    """Attach one category to a version. All existing shares are supplied separately."""
    require(type(share) is int and share > 0, "Укажите долю новой категории")
    key = "EXT" + str(new["version"])
    sku = "AGRO-" + key
    require(sku not in s["catalog"], "Артикул уже используется")
    new["custom"] = {**new.get("custom", {}), key: dict(details, sku=sku)}
    new["shares"] = {**new["shares"], key: share}
    new["limits"] = limits(new)
    require(
        details["plan"] <= new["limits"][key],
        "Новая статья требует лимит не менее " + fmt(details["plan"]),
    )


def prepare_expense(s, c):
    p = s["policy"]
    require(
        s["status"] == "ACTIVE" or (s["status"] == "DRAFT" and not s["signed"]),
        "INVALID_TRANSITION",
    )
    require(not s["proposal"], "Сначала завершите согласование предыдущей сметы")
    require(c["version"] == p["version"], "TERMS_CHANGED")
    details = expense_details(s, c)
    ref = c.get("task")
    if ref:
        t = s["tasks"][ref]
        require(
            t["type"] == "expense" and not t["resolved"] and details == t["expense"],
            "TERMS_CHANGED",
        )
    donor, share = c["donor"], c["share"]
    require(
        donor in p["shares"] and type(share) is int and 0 < share <= p["shares"][donor],
        "Укажите положительную долю в пределах выбранной статьи",
    )
    new = dict(
        p,
        version=next_version(s),
        shares={**p["shares"], donor: p["shares"][donor] - share},
    )
    extend(s, new, details, share)
    if s["status"] == "DRAFT":
        publish(s, new)
        return "OK_CONFIG"
    require(
        type(c.get("future")) is int and c["future"] >= 0,
        "Укажите будущую потребность по исходной статье",
    )
    needs = {donor: c["future"]}
    # Residual kopecks are apportioned across all categories by largest remainder.
    for k, old in p["limits"].items():
        if new["limits"][k] < old:
            require(
                k in needs and new["limits"][k] >= s["spent"][k] + needs[k],
                "Не хватает свободного лимита с учётом оплаченного и будущей потребности",
            )
    s.update(proposal=new, proposal_needs=needs, proposal_task=ref)
    return "OK_PROPOSE"


def publish(s, new):
    """Install the approved category, SKU and seller permission together."""
    for key, info in new.get("custom", {}).items():
        if key in s["spent"]:
            continue
        seller = s["sellers"][info["seller"]]
        require(
            seller["status"] == "ALLOWLISTED" and not seller.get("stale"),
            "SUPPLIER_NOT_ALLOWED",
        )
        require(info["sku"] not in s["catalog"], "TERMS_CHANGED")
        s["catalog"][info["sku"]] = {
            "name": info["product"],
            "cat": key,
            "unit": info["unit"],
            "price": info["price"],
            "plan": info["qty"],
            "sources": "Смета хозяйства",
        }
        s["catalog_version"] += 1
        seller["cats"].append(key)
        seller["version"] += 1
        s["spent"][key] = 0
        s["plans"][key] = info["plan"]
    if s.get("proposal_task"):
        s["tasks"][s["proposal_task"]].update(
            resolved=True,
            decision="Принята версия " + str(new["version"]),
            closed=s["time"],
        )
    s["history"].append(deepcopy(new))
    s.update(policy=new, proposal=None)
    s.pop("proposal_needs", None)
    s.pop("proposal_task", None)

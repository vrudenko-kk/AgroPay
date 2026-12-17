"""Read-only comparison of a supplier's INN with an expense category."""

import re

from .domain import categories, require


def valid_inn(inn):
    if not re.fullmatch(r"[0-9]{10}|[0-9]{12}", inn) or inn.startswith("00"):
        return False

    def check(weights):
        total = sum(int(digit) * weight for digit, weight in zip(inn, weights))
        return total % 11 % 10 == int(inn[len(weights)])

    if len(inn) == 10:
        return check((2, 4, 10, 3, 5, 9, 4, 6, 8))
    return check((7, 2, 4, 10, 3, 5, 9, 4, 6, 8)) and check(
        (3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8)
    )


def supplier_check(s, fixture, inn, cat=""):
    require(isinstance(inn, str), "Введите ИНН цифрами")
    require(isinstance(cat, str) and (not cat or cat == "OTHER" or cat in categories(s["policy"])))
    inn = "".join(inn.split())
    # The six synthetic INNs have leading zeroes and are only valid in this run.
    for key, seller in s["sellers"].items():
        if seller["inn"] == inn:
            result = dict(
                seller=key, name=seller["name"], status=seller["status"],
                cats=seller["cats"], address=seller["address"],
            )
            break
    else:
        if not valid_inn(inn):
            return dict(status="INVALID")
        row = next((r for r in fixture.rows
                    if r["record_type"] == "PUBLIC_SUPPLIER" and r["inn"] == inn), None)
        if not row:
            return dict(status="UNKNOWN")
        # A public profile describes goods, never a permission to receive payments.
        result = dict(
            status="REFERENCE", name=row["name"], okved=row["okved"],
            region=row["region"], period=row["period"],
            cats=[k for k in row["allowed_categories"].split("|") if k in categories(s["policy"])],
        )
    result.update(inn=inn, cat=cat, matches=cat in result["cats"] if cat else None)
    return result

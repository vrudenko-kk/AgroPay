from .domain import categories, decimal, fmt, local, require, utc

REASONS = {
    "UNAUTHORIZED": "Нет полномочий. Проверьте роль и владельца.",
    "ID_CONFLICT": "Этот ключ уже использован с другими реквизитами. Создайте новый запрос.",
    "IDEMPOTENT_REPLAY": "Повтор запроса. Исходная квитанция сохранена.",
    "INVALID_REQUEST": "Проверьте обязательные поля, дату, количество и сумму.",
    "INVALID_TRANSITION": "Это действие недоступно в текущем состоянии.",
    "EXPIRED": "Срок закупок истёк. Доступен отчёт об авансе.",
    "FROZEN": "Банк приостановил операции. После снятия запрета подайте новый запрос.",
    "BEFORE_START": "Окно закупок ещё не открыто. Повторите в период действия аванса.",
    "RECONCILIATION_ERROR": "Сверка не пройдена. Обратитесь в банк.",
    "TERMS_CHANGED": "Версия условий изменилась. Обновите данные и подтвердите заново.",
    "CATEGORY_NOT_ALLOWED": "Эта статья вне сметы. Выберите разрешённую статью.",
    "SUPPLIER_REVOKED": "Банк отозвал допуск. Выберите другого поставщика.",
    "SUPPLIER_NOT_ALLOWED": "Поставщик не допущен. Проверьте реестр банка.",
    "RECIPIENT_MISMATCH": "ИНН или адрес не совпадает с реестром. Сверьте реквизиты.",
    "SUPPLIER_CATEGORY_NOT_ALLOWED": "У поставщика нет допуска к этой статье. Выберите другого.",
    "DOC_MISSING": "Документ не найден. Проверьте номер и реквизиты.",
    "DOC_AMBIGUOUS": "Подходят несколько счетов. Выберите нужный документ для проверки.",
    "DOC_CONFIRM_REQUIRED": "Сначала проверьте и подтвердите найденный счёт.",
    "INVOICE_FUTURE": "Дата счёта ещё не наступила. Оплата недоступна.",
    "DOC_SELLER_MISMATCH": "Счёт выставлен другим продавцом. Сверьте поставщика.",
    "INVOICE_MISMATCH": "Проверьте владельца, адрес и редакцию счёта.",
    "MIXED_INVOICE": "В счёте разные статьи. Запросите отдельные счета по статьям.",
    "ITEM_NOT_ELIGIBLE": "В счёте запрещённый товар. Запросите исправление.",
    "ITEM_CATEGORY_MISMATCH": "Товар не соответствует статье. Сверьте строки с каталогом.",
    "DOC_UNIT_MISMATCH": "Единица измерения не совпадает с каталогом. Исправьте счёт.",
    "AMOUNT_MISMATCH": "Сумма не совпадает со строками счёта. Укажите полную стоимость.",
    "DOC_ALREADY_PAID": "Счёт уже оплачен. Откройте исходную квитанцию в журнале.",
    "SINGLE_LIMIT": "Превышен разовый лимит. Запросите изменение условий.",
    "CATEGORY_LIMIT": "Превышен лимит статьи.",
    "INSUFFICIENT_BALANCE": "В кошельке недостаточно средств. Проверьте остаток.",
    "MANUAL_REVIEW": "Нужна проверка товара, допуска или обращения сотрудником банка.",
    "PAYMENT_FAILED": "Перевод не исполнен. Проверьте журнал перед новой попыткой.",
    "PAYMENT_NOT_FOUND": "Исходная оплата не найдена. Сверьте номер.",
    "REFUND_SOURCE_MISMATCH": "Возврат не соответствует источнику оплаты. Сверьте реквизиты.",
    "REFUND_EXCEEDS_ORIGINAL": "Превышен остаток по исходной оплате. Уменьшите количество.",
    "SETTLEMENT_PENDING": "Дождитесь завершения расчётов с банком.",
    "OK_CHECK": "Запись сохранена. Мониторинг пересчитан. Лимиты и баланс не изменились.",
    "OK": "Платёж исполнен.",
    "OK_ISSUE": "Аванс зачислен.",
    "OK_ACTIVATE": "Закупки открыты.",
    "OK_FREEZE": "Установлен запрет на движение средств.",
    "OK_UNFREEZE": "Запрет снят.",
    "OK_REVOKE": "Допуск отозван. Предыдущие оплаты сохранены.",
    "OK_EXPIRE": "Срок закупок истёк.",
    "OK_RETURN": "Остаток урегулирован с банком.",
    "OK_CLOSE": "Аванс закрыт. Сверка пройдена.",
    "OK_REFUND": "Возврат товара проведён.",
    "OK_SNAPSHOT": "Открыта независимая копия до закрытия.",
    "MATCHED": "Поставка принята.",
    "OK_EVIDENCE": "Данные независимого документа совпадают с УПД.",
    "EVIDENCE_REUSED": "Этот документ уже привязан к другому УПД. Укажите уникальный номер строки.",
    "DELIVERY_MISMATCH": "Приёмка остановлена. Сведения третьей стороны расходятся с УПД. Обратитесь в банк.",
    "SHORT": "Недопоставка. Зарегистрирована претензия.",
    "CORRECTED": "Количество скорректировано. Деньги не переводились.",
    "OK_PROPOSE": "Условия переданы фермеру на согласование.",
    "OK_SIGN": "Условия приняты.",
    "OK_ASK_EXPENSE": "Заявка на новую статью передана в банк. До согласования лимиты не изменятся.",
    "OK_WITHDRAW": "Предложение отозвано. Текущая смета продолжает действовать.",
    "OK_REQUEST": "Обращение передано в банк.",
    "OK_DOCUMENT": "Документ зарегистрирован.",
    "OK_RESOLVE": "Решение сохранено.",
    "OK_ALLOW": "Допуск подтверждён.",
    "OK_CONFIG": "Условия готовы к принятию.",
}


def explain(code, s, c):
    if code == "EVIDENCE_MISMATCH":
        return "Банк зафиксировал расхождение с УПД · " + ", ".join(c["differences"]) + ". Деньги не перемещались."
    if code == "DOC_MISSING" and c["kind"] == "PAY" and not c.get("invoice"):
        return "Подходящего неоплаченного счёта нет. Сверьте реквизиты или запросите счёт у поставщика."
    if code == "EXPIRED" and c["kind"] in ("ISSUE", "SIGN"):
        return "Срок договора истёк. Подписание и выдача аванса недоступны."
    if code == "INVOICE_FUTURE" and c.get("invoice") in s["invoices"]:
        return "Счёт доступен с " + local(s["invoices"][c["invoice"]]["time"]) + " МСК."
    if code == "OK_CHECK" and c.get("measured_result"):
        return (
            "В пределах нормы."
            if c["measured_result"] == "pass"
            else "Значение вне нормы. Зафиксировано расхождение."
        ) + " Данные сохранены в мониторинге."
    if code == "CATEGORY_LIMIT" and c.get("cat") in s["policy"]["limits"]:
        k = c["cat"]
        left = s["policy"]["limits"][k] - s["spent"][k]
        return (
            f"{categories(s['policy'])[k]} · осталось {fmt(left)}. Для оплаты {fmt(c['amount'])} "
            f"не хватает {fmt(c['amount'] - left)}. Деньги не списаны. "
            "Запросите изменение сметы или исправленный счёт."
        )
    return REASONS.get(code, code)


def issued(s, doc):
    return utc(doc["time"]) <= utc(s["time"])


def matching_invoices(s, c):
    """Match document headers only. The selected lines still need full validation."""
    paid = {x["invoice"] for x in s["paid"].values()}
    return [
        doc["id"] for doc in s["invoices"].values()
        if doc["id"] not in paid and doc["owner"] == s["owner"]
        and doc["lines"] and issued(s, doc)
        and all(doc[k] == c[k] for k in ("seller", "inn", "address", "cat", "amount"))
    ]


def payment(s, c, *, preview=False):
    p, k, a = s["policy"], c["cat"], c["amount"]
    manual = not c.get("invoice") and s["mode"] == "FREE"
    if manual and preview:
        c.setdefault("version", p["version"])
    require(c.get("version") == p["version"], "TERMS_CHANGED")
    require(k in p["limits"], "CATEGORY_NOT_ALLOWED")
    seller = s["sellers"].get(c["seller"])
    require(
        seller and seller["status"] != "REVOKED",
        "SUPPLIER_REVOKED" if seller else "SUPPLIER_NOT_ALLOWED",
    )
    require(seller["status"] == "ALLOWLISTED", "SUPPLIER_NOT_ALLOWED")
    if manual:
        c.setdefault("address", seller["address"])
    require(
        seller["inn"] == c["inn"] and seller["address"] == c.get("address"),
        "RECIPIENT_MISMATCH",
    )
    require(k in seller["cats"], "SUPPLIER_CATEGORY_NOT_ALLOWED")
    if manual:
        matches = matching_invoices(s, c)
        require(matches, "DOC_MISSING")
        if len(matches) > 1:
            if preview:
                c["matches"] = matches
            raise ValueError("DOC_AMBIGUOUS")
        # Never debit an invoice the farmer has not seen. Confirmation must
        # name this exact document and revision even if the match was unique.
        require(preview, "DOC_CONFIRM_REQUIRED")
        c.update(invoice=matches[0], revision=s["invoices"][matches[0]]["version"])
    doc = s["invoices"].get(c.get("invoice"))
    require(doc and doc["lines"], "DOC_MISSING")
    require(issued(s, doc), "INVOICE_FUTURE")
    require(doc["seller"] == c["seller"], "DOC_SELLER_MISMATCH")
    require(
        doc["owner"] == s["owner"]
        and doc["address"] == seller["address"]
        and doc["inn"] == seller["inn"]
        and doc["version"] == c.get("revision", 1),
        "INVOICE_MISMATCH",
    )
    pairs = [(l, s["catalog"].get(l["item"])) for l in doc["lines"]]
    cats = {i["cat"] for _, i in pairs if i}
    require(len(cats) <= 1, "MIXED_INVOICE")
    require(cats <= p["limits"].keys(), "ITEM_NOT_ELIGIBLE")
    require(cats <= {k} and doc["cat"] == k, "ITEM_CATEGORY_MISMATCH")
    require(all(not i or i["unit"] == l["unit"] for l, i in pairs), "DOC_UNIT_MISMATCH")
    for l, _ in pairs:
        q = decimal(l["qty"])
        require(q > 0 and l["price"] > 0 and l["amount"] > 0)
        require(q * l["price"] == l["amount"], "AMOUNT_MISMATCH")
    require(a == doc["amount"] == sum(l["amount"] for l, _ in pairs), "AMOUNT_MISMATCH")
    require(
        not any(
            x["invoice"] == doc["id"] and x["seller"] == c["seller"]
            for x in s["paid"].values()
        ),
        "DOC_ALREADY_PAID",
    )
    require(a <= p["cap"], "SINGLE_LIMIT")
    require(a + s["spent"][k] <= p["limits"][k], "CATEGORY_LIMIT")
    require(a <= s["balance"], "INSUFFICIENT_BALANCE")
    require(
        all(i for _, i in pairs)
        and not seller.get("stale")
        and not any(
            t["invoice"] == doc["id"] and t["type"] == "review" and not t["resolved"]
            for t in s["tasks"].values()
        ),
        "MANUAL_REVIEW",
    )
    return "OK"


def source(s, c):
    pay = s["paid"].get(c.get("ref"))
    require(pay, "PAYMENT_NOT_FOUND")
    require(
        all(pay[f] == c.get(f) for f in ("seller", "invoice", "cat")),
        "REFUND_SOURCE_MISMATCH",
    )
    lines = [
        l
        for l in pay["lines"]
        if l["item"] == c.get("item") and l["unit"] == c.get("unit")
    ]
    require(lines, "REFUND_SOURCE_MISMATCH")
    return pay, lines


def refund(s, c):
    pay, lines = source(s, c)
    require(c.get("address") == pay["address"], "REFUND_SOURCE_MISMATCH")
    q, a = decimal(c["qty"]), c["amount"]
    require(q > 0)
    prev = [d for d in pay["refunds"] if d["item"] == c["item"]]
    require(
        q + sum(decimal(d["qty"]) for d in prev)
        <= sum(decimal(l["qty"]) for l in lines)
        and a + sum(d["amount"] for d in prev) <= sum(l["amount"] for l in lines),
        "REFUND_EXCEEDS_ORIGINAL",
    )
    correct = next(
        (
            d
            for d in s["docs"].values()
            if d["kind"] == "DELIVERY_CORRECTION"
            and d["payment"] == c["ref"]
            and d["item"] == c["item"]
            and not d.get("used")
            and decimal(d["qty"]) == q
            and d["amount"] == a
            and (not c.get("correction") or d["id"] == c["correction"])
        ),
        None,
    )
    require(correct, "DOC_MISSING")
    correct["used"] = c["id"]
    pay["refunds"].append(
        {
            "item": c["item"],
            "qty": c["qty"],
            "amount": a,
            "id": c["id"],
            "doc": correct["id"],
        }
    )
    s["spent"][pay["cat"]] -= a
    if s["status"] == "CLOSED":
        s["returned"] += a
        c["late"] = True
    else:
        s["balance"] += a
    return "OK_REFUND"

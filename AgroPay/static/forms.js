const dialog = $('dialog')
function modal(t, body) {
  $('#sheet').innerHTML =
    `<div class="row"><h2 id="sheet-title">${t}</h2><button type="button" data-act="close" aria-label="Закрыть">${icon('X')}</button></div>${body}<div id="error" role="alert"></div>`
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  dialog.dataset.view = $('#sheet [name=kind]')?.value || ''
  $('#sheet [data-act=close]').focus({ preventScroll: true })
}
const id = () => crypto.randomUUID().slice(0, 12)
const buttons = (t, back = btn('Отмена', 'close', '', 'quiet')) =>
  `<footer>${back}<button class="primary" type="submit">${t}</button></footer>`
const form = (kind, inputs, t, action = 'execute', back) =>
  `<form data-action="${action}">${hidden('kind', kind)}${hidden('key', id())}${inputs}${buttons(t, back)}</form>`
const comment = () => field('Основание', 'note')
const amount = (l, n, x) => field(l, n, x, 'number', 'min="0" step="0.01" required')
const when = (l, n, x) => field(l, n, iso(x), 'datetime-local', 'required step="1"')
function chooseRole() {
  const options = [
    ['farmer', 'Sprout', 'Оплата счетов и приёмка поставок'],
    ['bank', 'Landmark', 'Условия аванса, лимиты и контроль'],
    ['supplier', 'Store', 'Выставление счетов и передача УПД'],
  ]
  const choices = options.map(([key, symbol, description]) =>
    `<label class="role-choice">
      ${badgeIcon(symbol)}
      <span><b>${roles[key]}</b>${key === role ? '<small>Текущая</small>' : ''}
        <span>${description}</span></span>
      <input type="radio" name="value" value="${key}" ${key === role ? 'checked' : ''}>
    </label>`
  ).join('')
  modal(
    'Активная роль',
    form(
      '',
      `<div class="role-options" role="radiogroup" aria-labelledby="sheet-title">${choices}</div>` +
        select('Поставщик', 'seller', sellers(), supplier ? state.actor : 'D04'),
      'Переключить',
      'role',
    ),
  )
  showSeller()
  $('#sheet input[name=value]:checked').focus({ preventScroll: true })
}
function showSeller() {
  const seller = $('#sheet [name=seller]')
  seller.disabled = $('#sheet input[name=value]:checked').value !== 'supplier'
  seller.parentElement.hidden = seller.disabled
}
function invoiceFile(i) {
  return JSON.stringify({ format: 'AgroPay/1', run: s.id, invoice: i.id, version: i.version,
    seller: i.seller, inn: i.inn, address: i.address, amount: i.amount, cat: i.cat,
    lines: i.lines.map(({ item, qty, unit, price, amount }) => ({ item, qty, unit, price, amount })) })
}
function downloadInvoice(id) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([invoiceFile(s.invoices[id])], { type: 'application/json' }))
  a.download = id + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
async function loadInvoice(input) {
  const file = input.files[0]
  if (!file) return
  try {
    if (file.size > 1048576) throw Error()
    const data = JSON.parse(await file.text())
    if (!input.isConnected || !dialog.open) return
    const i = Object.values(s.invoices).find((v) => v.id === data.invoice)
    if (!i || JSON.stringify(data) !== invoiceFile(i)) throw Error()
    if (paid(i.id)) return error('Этот счёт уже оплачен.')
    pay(i.id)
    $('#sheet form').requestSubmit()
  } catch {
    if (input.isConnected) error('Выберите исходный JSON-счёт AgroPay из этого запуска. Документ не найден или изменён.')
  } finally { input.value = '' }
}
function invoice(id) {
  const item = purchase(s.invoices[id])
  const { i, x, accepted, returned, events, pending, documents } = item
  const { issue, last } = item
  const history = events.filter((e) => ['PAY', 'REFUND', 'REQUEST', 'SUBMIT', 'ACCEPT',
    'DELIVERY_ACCEPTED', 'DELIVERY_CORRECTION', 'VERIFY_DELIVERY'].includes(e.kind))
  const receiving = pending.map((d) => row([
    esc(d.id), esc(d.batch), deliveryQuantity(d.qty, d.unit), money(d.amount),
    farmer && free && s.status !== 'CLOSED'
      ? checkByKey('evidence:' + d.id)?.state === 'issue'
        ? link('Расхождение', 'check', 'evidence:' + d.id) : link('Принять', 'accept', d.id)
      : 'У фермера',
  ]))
  const records = documents.map((d) => {
    const upd = d.kind === 'DELIVERY_ACCEPTED'
    const allow = upd ? supplier : !d.used && (s.status === 'CLOSED' ? bank : supplier)
    const sign = upd ? '' : '−'
    return row([
      esc(d.id) + (upd ? '' : '<small>Корректировка к ' + esc(d.ref) + '</small>'),
      esc(d.batch), sign + deliveryQuantity(d.qty, d.unit), sign + money(d.amount),
      d.used ? 'Возвращено' : allow && free
        ? link(upd ? 'Корректировка' : 'Вернуть деньги', upd ? 'correct' : 'refund', d.id)
        : upd ? 'Принято' : 'Корректировка',
    ])
  })
  const receipt = x && !supplier && entry(x.id)
  const action = ['accept', 'refund'].includes(item.action) ? '' : purchaseAction(item, true)
  modal(
    'Закупка · ' + esc(id),
    deliveryPath(item) +
      facts([
        ['Статус', status(item.label, item.tone)],
        ['Поставщик', name(i.seller)],
        ['ИНН', esc(i.inn)],
        ['Статья', catLabel(i.cat)],
        ['Сумма счёта', '<b>' + money(i.amount) + '</b>'],
        x && ['Оплачено', money(x.amount) + ' · ' + stamp(x.time)],
        x && ['Принято по УПД', money(accepted)],
        returned > 0 && ['Возвращено', money(returned)],
      ]) +
      (!x && !supplier && item.group === 'pay' ? note('Счёт проверен автоматически. Деньги ещё не списаны.', 'ok') : '') +
      (item.check && item.group === 'issue' ? note(esc(item.check.reason), 'bad') :
        !x && last && item.group === 'issue' ? note('Последний отказ · ' + esc(last.text), 'bad') : '') +
      (!x && supplier ? btn('Скачать счёт AgroPay', 'downloadInvoice', 'Download', 'outline', id) : '') +
      (issue ? note(esc(issue.reason)) : '') +
      lines(i.lines) +
      (x ? section('Документы и приёмка') +
        table('Номер|Партия|Объём|>Сумма|', [...receiving, ...records], '', 'Поставщик ещё не передал УПД.') : '') +
      (x && !supplier ? shipmentChecks(x.id) : '') +
      (history.length ? section('История закупки') +
        table('Дата, МСК|Операция|Результат', history.slice().reverse().map((e) =>
          row([stamp(e.time), link(esc(kinds[e.kind] || e.kind), 'event', e.n), verdict(e)]))) : '') +
      '<footer>' +
      (x && farmer && free && s.status !== 'CLOSED' && !issue
        ? link('Сообщить о проблеме', 'deliveryIssue', x.id) : '') +
      (receipt ? btn('Квитанция', 'event', 'FileText', 'outline', receipt.n) : '') +
      (!x && farmer && free && s.status === 'ACTIVE' && !action
        ? btn('Проверить счёт', 'pay', '', 'outline', id) : '') +
      action + '</footer>',
  )
}
function paymentExpenseButton() {
  return farmer && canBudget() ? btn('Добавить статью', 'paymentExpense', 'Plus', 'link') : ''
}
function paymentCategory(selected) {
  const add = paymentExpenseButton()
  return `<div class="payment-category">
    <div class="row"><label for="payment-cat">Статья</label>${add}</div>
    <select id="payment-cat" name="cat" aria-describedby="payment-cat-hint">${options({ ...cats, OTHER: 'Прочее' }, selected)}</select>
    <small id="payment-cat-hint" aria-live="polite"></small>
  </div>`
}
function paymentCategoryHint() {
  const { cat, invoice } = $('#sheet form').elements
  const item = cat && p.custom?.[cat.value]
  const hint = $('#payment-cat-hint')
  if (item && s.invoices[invoice.value]?.cat !== cat.value) {
    const matching = Object.values(s.invoices).filter((i) => i.cat === cat.value && !paid(i.id))
    hint.innerHTML = matching.length === 1
      ? btn('Выбрать счёт ' + esc(matching[0].id), 'manualPay', '', 'link', matching[0].id)
      : matching.length
        ? 'Выберите счёт по этой статье в поле «Счёт поставщика».'
        : 'Запросите счёт по этой статье у поставщика «' + name(item.seller) + '».'
    return
  }
  const pending = Object.values(s.tasks).filter((t) => t.expense && !t.resolved)
  hint.textContent = s.proposal
    ? 'Новую статью можно добавить после согласования сметы.'
    : pending.length ? 'Заявки на новые статьи в разделе «Смета» · ' + pending.length : ''
}
function pay(k = '', old = null) {
  if (!s.payable || (old && old.fromInvoice !== 'yes')) return manualPay(k, old)
  const ready = new Set(s.payable)
  const list = Object.values(s.invoices)
    .filter((i) => !paid(i.id))
    .sort((a, b) => Number(ready.has(b.id)) - Number(ready.has(a.id)))
  const i = k ? list.find((x) => x.id === k) : s.invoices[s.suggested] || list[0]
  if (k && !i) return modal('Новый платёж', note('Этот счёт уже оплачен или недоступен.') +
    btn('Выбрать другой счёт', 'pay'))
  if (!i) return modal('Новый платёж', note('Нет неоплаченных счетов. Попросите поставщика выставить счёт.') +
    btn('Все счета', 'go', '', 'outline', 'invoices') + link('Ввести вручную', 'manualPay'))
  const choices = Object.fromEntries(list.map((x) => [
    x.id, (s.sellers[x.seller]?.name || x.seller) + ' · ' + money(x.amount) + ' · ' + x.id,
  ]))
  modal('Новый платёж', form('PAY',
    hidden('fromInvoice', 'yes') + hidden('version', p.version) + hidden('revision', i.version) +
    hidden('keyField', id()) +
    '<details><summary>Загрузить счёт AgroPay</summary><label>Файл поставщика из этого запуска (.json)<input type="file" id="invoice-file" accept=".json,application/json"></label></details>' +
    select('Неоплаченный счёт', 'invoice', choices, i.id) +
    '<div class="payment-lines">' + lines(i.lines) + '</div>' +
    '<div class="payment-category"><div class="row">' + catLabel(i.cat) + paymentExpenseButton() +
    '</div><small id="payment-cat-hint" aria-live="polite"></small></div>' +
    amount('Сумма по счёту, ₽', 'amount', i.amount / 100) +
    '<div id="payment-available" class="order-summary" aria-live="polite"></div>' +
    '<small>Реквизиты взяты из счёта. Деньги спишутся только после подтверждения.</small>' +
    link('Ввести реквизиты вручную', 'manualPay'),
    'Проверить платёж', 'preview'))
  restorePayment(old)
  $('#sheet [name=invoice]').focus({ preventScroll: true })
}
function manualPay(k = '', old = null) {
  const list = Object.values(s.invoices).sort((a, b) => Number(!!paid(a.id)) - Number(!!paid(b.id)))
  const choices = Object.fromEntries(
    list.map((i) => [
      i.id,
      i.id + ' · ' + (s.sellers[i.seller]?.name || i.seller) + ' · ' + money(i.amount) + (paid(i.id) ? ' · оплачен' : ''),
    ]),
  )
  const i = s.invoices[k],
    v = i && s.sellers[i.seller]
  modal(
    'Новый платёж',
    form(
      'PAY',
      select('Счёт поставщика', 'invoice', { '': 'Подобрать по реквизитам', ...choices }, k) +
        (i ? '<div class="payment-lines">' + lines(i.lines) + '</div>' :
          '<small>Введите сумму, статью и код поставщика. Проверьте ИНН. Перед оплатой покажем подходящий неоплаченный счёт.</small>') +
        amount('Сумма платежа, ₽', 'amount', i ? i.amount / 100 : '') +
        '<div id="payment-available" class="order-summary" aria-live="polite"></div>' +
        '<h3>Реквизиты получателя</h3>' +
        grid(
          paymentCategory(i?.cat) +
            field('Код поставщика', 'seller', i?.seller, 'text', 'required list="pay-sellers"') +
            '<datalist id="pay-sellers">' + options(sellers()) + '</datalist>' +
            field('ИНН', 'inn', i?.inn) +
            field('Адрес получателя', 'address', v?.address || ''),
        ) +
        btn('Проверить ИНН', 'checkPayee', 'Search') + supplierResultBox +
        hidden('revision', i?.version || 1) +
        hidden('version', p.version) +
        field('Ключ операции', 'keyField', id()) +
        '<small>Проверка не резервирует деньги. Списание произойдёт после подтверждения.</small>' +
        (s.payable ? link('К оплате по счёту', 'pay', i && !paid(i.id) ? i.id : '') : ''),
      'Проверить',
      'preview',
    ),
  )
  restorePayment(old)
}
function restorePayment(old) {
  const fields = $('#sheet form').elements
  for (const [n, x] of Object.entries(old || {})) {
    const el = fields.namedItem(n)
    if (el) el.value = x
  }
  paymentBalance()
  paymentCategoryHint()
}
function paymentRemainder(e, preview = false) {
  const limit = s.history.find(h => h.version === e.version)?.limits[e.cat]
  const spent = e.spent_before?.[e.cat]
  if (e.kind !== 'PAY' || e.code !== 'OK' || limit == null || spent == null) return ''
  const left = limit - spent
  return `<div class="limit-line"><span>${preview ? 'Останется' : 'Осталось'} по статье «${esc(cats[e.cat])}»
    <small>${money(left)} − ${money(e.amount)}</small></span><strong>${money(left - e.amount)}</strong></div>`
}
function preview(e, b, invoices) {
  const found = !b.invoice && e.invoice
  booking = found ? { ...b, invoice: e.invoice, revision: e.revision, address: e.address } : b
  if (e.code === 'DOC_AMBIGUOUS') {
    const choices = e.matches.map((key) => {
      const i = invoices[key]
      return `<button type="button" class="invoice-match" data-act="checkInvoice" data-value="${esc(key)}" data-revision="${i.version}">
        <span><b>${esc(key)}</b> · ${date(i.time)}<small>${i.lines.map(l =>
          esc(s.catalog[l.item]?.name || l.item) + ' · ' + esc(l.qty) + ' ' + esc(units[l.unit] || l.unit)).join(', ')}</small></span>
        <b>${money(i.amount)}</b>${chevron}</button>`
    })
    return modal('Выберите счёт', '<p>' + esc(e.text) + '</p>' + choices.join('') +
      '<footer>' + btn('Изменить реквизиты', 'editPay') + '</footer>')
  }
  const canRequest = b.fromInvoice === 'yes' && e.code === 'CATEGORY_LIMIT' && !purchaseBlock(s.invoices[b.invoice])
  modal(
    e.code === 'OK' ? 'Платёж одобрен автоматически' : 'Проверка платежа',
    facts([
      [found ? 'Найден счёт' : 'Счёт', esc(booking.invoice || 'Не найден')],
      ['Поставщик', name(e.seller || b.seller)],
      ['ИНН', esc(e.inn || b.inn || invoices[booking.invoice]?.inn || '—')],
      ['Статья', catLabel(e.cat || b.cat)],
      ['Сумма', money(e.amount)],
      !b.fromInvoice && ['Версия сметы', b.version],
    ]) +
      (canRequest ? invoiceGap(s.invoices[b.invoice]) :
        e.document && e.code !== 'INVOICE_FUTURE' ? lines(e.document.lines) : '') +
      (e.code === 'OK'
        ? '<ul class="payment-checks">' + ['Поставщик допущен, реквизиты совпадают', 'Все товары соответствуют статье',
          'Сумма и строки счёта совпадают', 'Лимитов и цифровых рублей достаточно'].map((t) =>
            '<li>' + icon('Check') + t + '</li>').join('') + '</ul>' +
          paymentRemainder(e, true) + note('Условия соблюдены. После оплаты в кошельке останется <b>' + money(e.after) + '</b>', 'ok')
        : note(esc(e.text) + '<small>' + esc(e.code) + '</small>', 'bad')) +
      '<small>Деньги не списаны. При подтверждении условия проверяются повторно.</small><footer>' +
      btn('Изменить', 'editPay') +
      (canRequest
        ? btn('Запросить изменение', 'request', '', 'primary', b.invoice)
        : btn(e.code === 'OK' ? 'Подтвердить оплату' : 'Отправить на решение', 'confirm', '', 'primary')) +
      '</footer>',
  )
}
function eventDetails(e) {
  if (farmer) {
    const purchaseId = e.invoice && s.invoices[e.invoice] ? e.invoice : ''
    const payment = ['PAY', 'REFUND'].includes(e.kind)
    return modal(payment ? 'Квитанция' : kinds[e.kind] || 'Операция',
      (payment ? receiptHeader(e) : verdict(e)) +
      '<div class="explanation"><b>' + esc(e.id) + '</b><span>' + esc(e.code) +
      '</span><p>' + esc(e.text) + '</p></div>' +
      facts([
        ['Дата, МСК', stamp(e.time)],
        e.seller && ['Поставщик', name(e.seller)],
        e.invoice && ['Счёт', esc(e.invoice)],
        cats[e.cat] && ['Статья', catLabel(e.cat)],
        !payment && e.amount > 0 && ['Сумма', money(e.amount)],
        e.after != null && ['Остаток в кошельке', money(e.after)],
      ]) + paymentRemainder(e) + (e.document ? lines(e.document.lines) : '') + refusalPath(e) +
      (e.original ? actions(link('Исходное решение', 'event', e.original)) : '') +
      (purchaseId ? '<footer>' + btn('Открыть закупку', 'invoice', 'Invoice', 'primary', purchaseId) + '</footer>' : ''))
  }
  modal(
    e.kind === 'PAY' ? 'Квитанция' : 'Решение',
    (e.kind === 'PAY' || e.kind === 'REFUND' ? receipt(e) : decision(e)) +
      facts([
        ['Дата, МСК', stamp(e.time)],
        ['Роль', roles[e.role]],
        ['Ключ', esc(e.key)],
        ['Версия условий', e.version],
        ['Каталог', e.catalog_version],
        e.seller && ['Поставщик', name(e.seller) + ' · ред. ' + (e.seller_version || '—')],
        e.invoice && ['Счёт', esc(e.invoice)],
        e.title && ['Заявленная статья', esc(e.title)],
        e.product && [
          'Позиция',
          esc(e.product) +
            ' · ' +
            esc(e.qty) +
            ' ' +
            esc(units[e.unit] || e.unit) +
            ' × ' +
            money(e.price),
        ],
        e.donor && ['Источник лимита', esc(cats[e.donor] || e.donor) + ' · ' + pct(e.share)],
        cats[e.cat] && ['Статья', catLabel(e.cat)],
        e.kind !== 'PAY' && e.amount > 0 && ['Сумма заявки', money(e.amount)],
        e.note && ['Основание', esc(e.note)],
        e.ref && ['Связь', esc(e.ref)],
      ]) +
      (e.document ? lines(e.document.lines) : '') +
      s.ledger
        .filter((l) => l.n === e.n)
        .map((l) => note(l.id + ' · ' + l.sender + ' → ' + l.recipient + ' · ' + money(l.amount)))
        .join('') +
      refusalPath(e) +
      (e.original ? actions(link('Исходное решение', 'event', e.original)) : ''),
  )
}
function category(k) {
  const payments = Object.values(s.paid).filter((x) => x.cat === k)
  modal(
    cats[k],
    (p.custom?.[k] ? orderSummary(p.custom[k]) : '') +
      facts([
        ['По плану', money(s.plans[k])],
        ['Лимит', money(p.limits[k])],
        ['Чистый расход', money(s.spent[k])],
        ['Остаток', money(p.limits[k] - s.spent[k])],
        ['К оплате', money(s.available[k])],
      ]) +
      table(
        'Счёт|Продавец|>Оплата|*',
        payments.map((x) =>
          row([esc(x.invoice), name(x.seller), money(x.amount), chevron], 'shipment', x.id),
        ),
        '',
        'Оплат по статье нет.',
      ),
  )
}
function deliveryIssue(paymentId) {
  const x = s.paid[paymentId]
  modal('Проблема с поставкой',
    facts([['Счёт', esc(x.invoice)], ['Поставщик', name(x.seller)], ['Оплачено', money(x.amount)]]) +
    form('REQUEST', hidden('ref', paymentId) + hidden('version', p.version) +
      field('Что произошло?', 'note', '', 'text', 'required maxlength="500"') +
      '<small>Обращение поступит в банк. Приёмка и возврат денег оформляются отдельно.</small>',
      'Направить в банк'))
  $('#sheet [name=note]').focus()
}
function request(v) {
  const inv = Object.fromEntries(
    Object.values(s.invoices)
      .filter((i) => !paid(i.id))
      .map((i) => [i.id, i.id + ' · ' + money(i.amount)]),
  )
  modal(
    'Изменение сметы',
    (canBudget() ? btn('Добавить категорию', 'expense', 'Plus', 'link') : '') +
      form('REQUEST', hidden('version', p.version) +
        select('Приложить счёт', 'invoice', inv, v) + '<div id="request-gap"></div>' + comment(), 'Направить в банк'),
  )
  updateRequestGap()
  if (v && inv[v]) {
    const input = $('#sheet [name=note]')
    input.value = 'Прошу пересмотреть лимит по статье «' + cats[s.invoices[v].cat] + '»'
    input.focus()
  }
}
function updateRequestGap() {
  const i = s.invoices[$('#sheet [name=invoice]').value]
  $('#request-gap').innerHTML = i && i.cat in p.limits && i.amount > p.limits[i.cat] - s.spent[i.cat]
    ? invoiceGap(i) : ''
}
function newLine() {
  return `<div class="line"><div class="row"><b class="line-caption"></b><b class="line-cost"></b></div>${grid(field('Артикул', 'item', '', 'text', 'required list="items" placeholder="Из каталога или новый"') + field('Единица', 'unit', '', 'text', 'required list="unit-options" placeholder="Код единицы"') + field('Количество', 'qty', 1, 'number', 'required min="0.000001" step="0.000001"') + amount('Цена за единицу, ₽', 'price', ''))}</div>`
}
function invoiceNew() {
  const own = s.sellers[state.actor].cats
  const permitted = Object.fromEntries(own.map((k) => [k, cats[k]]))
  modal(
    'Новый счёт',
    form(
      'INVOICE',
      grid(field('Номер счёта', 'invoice', 'INV-' + id()) + select('Статья', 'cat', permitted, own[0])) +
        `<datalist id="items">${options(
          Object.fromEntries(
            Object.entries(s.catalog)
              .filter(([, v]) => own.includes(v.cat))
              .map(([k, v]) => [k, v.name]),
          ),
        )}</datalist>
   <datalist id="unit-options">${options(units)}</datalist><div id="lines">${newLine()}</div>` +
        actions(
          btn('Добавить строку', 'addLine', 'Plus', 'link') +
            btn('Убрать последнюю', 'delLine', '', 'quiet'),
        ) +
        '<div class="order-summary"><span>Итого к оплате</span><b id="invoice-total">—</b></div>',
      'Выставить счёт',
    ),
  )
  updateInvoice()
}
// A supplier can send the rest of a partially accepted order in a later batch.
function outstandingLines(payment) {
  const byItem = new Map()
  for (const line of payment.lines) {
    if (!byItem.has(line.item)) byItem.set(line.item, { ...line, amount: 0, quantity: 0n })
    const part = byItem.get(line.item)
    part.quantity += fixedValue(String(line.qty), 6)
    part.amount += line.amount
  }
  for (const doc of docs(payment.id)) {
    if (doc.kind !== 'DELIVERY_ACCEPTED') continue
    const part = byItem.get(doc.item)
    part.quantity -= fixedValue(String(doc.qty), 6)
    part.amount -= doc.amount
  }
  return [...byItem.values()].filter((part) => part.quantity > 0n).map((part) => {
    const fraction = String(part.quantity % 1000000n).padStart(6, '0').replace(/0+$/, '')
    return { ...part, qty: String(part.quantity / 1000000n) + (fraction ? '.' + fraction : '') }
  })
}
function docForm(v, kind) {
  const d = s.docs[v],
    x = s.paid[d ? d.payment : v],
    remaining = d ? [d] : outstandingLines(x),
    l = remaining[0],
    isRefund = kind === 'REFUND'
  const inputs =
    hidden('ref', kind === 'DELIVERY_CORRECTION' ? v : x.id) +
    (isRefund
      ? hidden('correction', d.id)
      : field('Номер документа', 'number', (d ? 'KUPD-' : 'UPD-') + id())) +
    (d
      ? hidden('item', d.item) + hidden('unit', d.unit)
      : select(
          'Позиция',
          'item',
          Object.fromEntries(remaining.map((t) => [t.item, s.catalog[t.item].name])),
        ) +
        hidden('unit', l.unit) +
        field('Партия', 'batch', 'LOT-' + id())) +
    field('Количество', 'qty', l.qty, 'number', 'min="0.000001" step="any" required') +
    amount('Сумма, ₽', 'amount', l.amount / 100)
  modal(
    kinds[kind],
    `<div class="order-summary"><span id="doc-info">${esc(s.catalog[l.item]?.name || l.item)} · ${esc(l.qty)} ${esc(units[l.unit] || l.unit)}</span><b>${esc(x.invoice)}</b></div>` +
      (isRefund
        ? note(
            s.status === 'CLOSED'
              ? 'Поздняя корректировка. Сумма поступит через кошелёк в банк.'
              : 'Сумма будет зачислена в целевой кошелёк.',
          )
        : '') +
      form(kind, grid(inputs), isRefund ? 'Подтвердить возврат' : 'Передать документ'),
  )
}
function resolve(v) {
  const t = s.tasks[v]
  modal(
    'Рассмотрение обращения',
    note(esc(t.reason)) +
      (t.type === 'change' ? changeAction(t) :
        s.invoices[t.invoice] ? lines(s.invoices[t.invoice].lines) : '') +
      (t.expense
        ? orderSummary(t.expense) +
          (canBudget() ? btn('Распределить лимит', 'expense', 'Plus', 'outline', t.id) : '')
        : '') +
      form(
        'RESOLVE',
        hidden('task', v) +
          (t.type === 'review'
            ? select('Классификация неизвестного артикула', 'classify', { OTHER: 'Запрещено', ...cats })
            : '') +
          field(t.expense ? 'Причина отказа' : 'Решение и основание', 'note'),
        t.expense ? 'Отклонить заявку' : 'Зафиксировать решение',
      ),
  )
}

function purchaseBlock(i) {
  if (!i) return 'Счёт не найден.'
  if (s.status === 'FROZEN' || s.hold) return 'Банк приостановил операции.'
  if (s.status !== 'ACTIVE') return 'Закупки закрыты. Проверьте срок аванса.'
  if (s.audit?.errors?.length) return 'Сверка не пройдена. Обратитесь в банк.'
  if (paid(i.id)) return 'Этот счёт уже оплачен.'
  const seller = s.sellers[i.seller]
  if (seller?.status !== 'ALLOWLISTED') return 'Поставщик не допущен к оплате.'
  if (!seller.cats.includes(i.cat)) return 'Нет допуска к статье.'
  if (seller.inn !== i.inn || seller.address !== i.address) return 'Сверьте реквизиты продавца.'
  if (seller.stale || i.lines.some((l) => !s.catalog[l.item]) ||
      Object.values(s.tasks).some((t) => t.invoice === i.id && t.type === 'review' && !t.resolved))
    return 'Сначала нужна проверка банка.'
  if (i.lines.some((l) => s.catalog[l.item].cat !== i.cat || s.catalog[l.item].unit !== l.unit))
    return 'Сверьте статью и единицы измерения со строками счёта.'
  if (i.amount > p.cap) return 'Сумма превышает разовый лимит.'
  if (i.amount > s.balance) return 'В кошельке недостаточно средств.'
  if (s.proposal) return 'Сначала завершите согласование текущей сметы.'
  if (i.amount <= p.limits[i.cat] - s.spent[i.cat]) return 'Лимита уже достаточно.'
  return ''
}

function spendingDetail(keys) {
  const entries = Object.values(s.paid).filter((x) => keys.includes(x.cat))
  if (!entries.length) return ''
  return '<details class="limit-detail"><summary>Какие платежи учтены</summary>' +
    keys.map((k) => {
      const items = entries.filter((x) => x.cat === k)
      if (!items.length) return ''
      return '<b>' + esc(cats[k]) + '</b>' + items.map((x) =>
        '<div><span>' + esc(x.invoice) + ' · ' + name(x.seller) + '</span><b>' + money(x.amount) + '</b></div>' +
        x.refunds.map(r => '<div><span>Возврат ' + esc(r.id) + '</span><b>−' + money(r.amount) + '</b></div>').join('')
      ).join('') + '<div><span>Итого потрачено</span><b>' + money(s.spent[k]) + '</b></div>'
    }).join('') + '<b>Весь аванс</b>' +
    '<div><span>Выдано</span><b>' + money(p.amount) + '</b></div>' +
    Object.entries(s.spent).filter(([,v]) => v).map(([k, v]) =>
      '<div><span>' + esc(cats[k]) + '</span><b>−' + money(v) + '</b></div>').join('') +
    '<div><span>Сейчас в кошельке</span><b>' + money(s.balance) + '</b></div></details>'
}

function invoiceGap(i, showHistory = true) {
  const left = p.limits[i.cat] - s.spent[i.cat]
  const goods = i.lines.map(l => '<small>' + esc(s.catalog[l.item]?.name || l.item) + ' · ' +
    esc(l.qty) + ' ' + esc(units[l.unit] || l.unit) + ' × ' + money(l.price) + '</small>').join('')
  return `<div class="limit-invoice">
    <div class="limit-line"><span><b>Счёт ${esc(i.id)}</b> · ${name(i.seller)}${goods}</span><strong>${money(i.amount)}</strong></div>
    <div class="limit-line"><span>Остаток по статье «${esc(cats[i.cat])}»<small>Лимит ${money(p.limits[i.cat])} − потрачено ${money(s.spent[i.cat])}</small></span><b>${money(left)}</b></div>
    ${left < i.amount ? `<div class="limit-line bad"><span>Не хватает<small>${money(i.amount)} − ${money(left)}</small></span><strong>${money(i.amount - left)}</strong></div>` : ''}
    ${showHistory ? '<small>В целевом кошельке ' + money(s.balance) + '</small>' + spendingDetail([i.cat]) : ''}
  </div>`
}

function refusalPath(e) {
  if (e.kind !== 'PAY' || e.code !== 'CATEGORY_LIMIT') return ''
  const i = s.invoices[e.invoice]
  const reason = purchaseBlock(i)
  if (reason) return note(esc(reason))
  return '<div class="advisor" data-copy-invoice="' + esc(i.id) + '">' + invoiceGap(i) +
    (!free ? note('Для изменения сметы создайте свободную копию. Сценарий сохранится.') +
      btn('Свободная копия', 'new', 'Copy', 'primary', 'copy')
      : farmer ? btn('Запросить изменение', 'request', '', 'primary', i.id) : '') + '</div>'
}

function changeAction(t) {
  const i = s.invoices[t.invoice]
  const reason = purchaseBlock(i)
  if (reason) return (i ? lines(i.lines) : '') + note(esc(reason))
  return invoiceGap(i) + btn('Изменить смету', 'configure', 'SlidersHorizontal', 'primary', t.id)
}

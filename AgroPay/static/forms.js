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
function invoice(id) {
  const i = s.invoices[id],
    x = paid(id)
  modal(
    'Счёт ' + esc(id),
    facts([
      ['Поставщик', name(i.seller)],
      ['ИНН', i.inn],
      ['Статья', catLabel(i.cat)],
      ['Итого', '<b>' + money(i.amount) + '</b>'],
    ]) +
      lines(i.lines) +
      `<footer>${x ? btn('Открыть поставку', 'shipment', 'Truck', 'outline', x.id) : farmer && free && s.status !== 'CLOSED' ? btn('К оплате', 'pay', 'CreditCard', 'primary', id) : status('Без оплаты', 'wait')}</footer>`,
  )
}
function paymentCategory(selected) {
  const add = farmer && canBudget()
    ? btn('Добавить статью', 'paymentExpense', 'Plus', 'link')
    : ''
  return `<div class="payment-category">
    <div class="row"><label for="payment-cat">Статья</label>${add}</div>
    <select id="payment-cat" name="cat" aria-describedby="payment-cat-hint">${options({ ...cats, OTHER: 'Прочее' }, selected)}</select>
    <small id="payment-cat-hint" aria-live="polite"></small>
  </div>`
}
function paymentCategoryHint() {
  const { cat, invoice } = $('#sheet form').elements
  const item = p.custom?.[cat.value]
  const hint = $('#payment-cat-hint')
  if (item && s.invoices[invoice.value]?.cat !== cat.value) {
    const matching = Object.values(s.invoices).filter((i) => i.cat === cat.value && !paid(i.id))
    hint.innerHTML = matching.length === 1
      ? btn('Выбрать счёт ' + esc(matching[0].id), 'pay', '', 'link', matching[0].id)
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
  const list = Object.values(s.invoices).sort((a, b) => Number(!!paid(a.id)) - Number(!!paid(b.id)))
  const choices = Object.fromEntries(
    list.map((i) => [
      i.id,
      i.id + ' · ' + name(i.seller) + ' · ' + money(i.amount) + (paid(i.id) ? ' · оплачен' : ''),
    ]),
  )
  if (!k && !old) k = s.suggested || ''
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
        hidden('revision', i?.version || 1) +
        hidden('version', p.version) +
        field('Ключ операции', 'keyField', id()) +
        '<small>Проверка не резервирует деньги. Списание произойдёт после подтверждения.</small>',
      'Проверить',
      'preview',
    ),
  )
  if (old)
    for (const [n, x] of Object.entries(old)) {
      const el = $('#sheet form').elements.namedItem(n)
      if (el) el.value = x
    }
  paymentBalance()
  paymentCategoryHint()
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
  modal(
    'Проверка платежа',
    facts([
      [found ? 'Найден счёт' : 'Счёт', esc(booking.invoice || 'Не найден')],
      ['Поставщик', name(b.seller)],
      ['ИНН', esc(b.inn)],
      ['Статья', esc(cats[b.cat] || 'Прочее')],
      ['Сумма', money(e.amount)],
      ['Версия сметы', b.version],
    ]) +
      (e.document && e.code !== 'INVOICE_FUTURE' ? lines(e.document.lines) : '') +
      note(
        e.code === 'OK'
          ? 'Условия соблюдены. После оплаты останется ' + money(e.after) + '.'
          : esc(e.text) + '<small>' + esc(e.code) + '</small>',
        e.code === 'OK' ? 'ok' : 'bad',
      ) +
      '<small>Предварительная проверка. При отправке банк повторит проверку и запишет решение в журнал.</small><footer>' +
      btn('Изменить', 'editPay') +
      btn(e.code === 'OK' ? 'Подтвердить оплату' : 'Отправить на решение', 'confirm', '', 'primary') +
      '</footer>',
  )
}
function eventDetails(e) {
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
        grid(select('Приложить счёт', 'invoice', inv, v) + comment()), 'Направить в банк'),
  )
  if (v && inv[v]) {
    const input = $('#sheet [name=note]')
    input.value = 'Прошу пересмотреть лимит по статье «' + cats[s.invoices[v].cat] + '»'
    input.focus()
  }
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
function shipment(v) {
  const x = s.paid[v],
    ds = docs(v),
    controls = free && supplier && s.status !== 'CLOSED'
  const extra = ds.map((d) => {
    const upd = d.kind === 'DELIVERY_ACCEPTED'
    const sign = upd ? '' : '−'
    const allow = upd ? supplier : !d.used && (s.status === 'CLOSED' ? bank : supplier)
    return row([
      esc(d.id) + (upd ? '' : '<small>Корректировка к ' + esc(d.ref) + '</small>'),
      esc(d.batch),
      sign + deliveryQuantity(d.qty, d.unit),
      sign + money(d.amount),
      d.used
        ? 'Возвращено'
        : allow && free
          ? link(upd ? 'Корректировка' : 'Вернуть деньги', upd ? 'correct' : 'refund', d.id)
          : upd
            ? 'Принято'
            : 'Корректировка',
    ])
  })
  modal(
    'Поставка · ' + esc(v),
    facts([
      ['Поставщик', name(x.seller)],
      ['Счёт', link(esc(x.invoice), 'invoice', x.invoice)],
      ['Оплачено', money(x.amount)],
      ['Возвращено', money(x.refunds.reduce((n, r) => n + r.amount, 0))],
    ]) +
      lines(x.lines) +
      section('Документы') +
      table('Номер|Партия|Объём|>Сумма|', extra, '', 'Документы не поступили.') +
      (supplier ? '' : shipmentChecks(v)) +
      '<footer>' +
      (controls ? btn('Передать УПД', 'submitDoc', 'Plus', 'primary', v) : '') +
      (!supplier ? btn('Квитанция', 'event', 'FileText', 'outline', entry(v).n) : '') +
      '</footer>',
  )
}
function docForm(v, kind) {
  const d = s.docs[v],
    x = s.paid[d ? d.payment : v],
    l = d || x.lines[0],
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
          Object.fromEntries(x.lines.map((t) => [t.item, s.catalog[t.item].name])),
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
      (s.invoices[t.invoice] ? lines(s.invoices[t.invoice].lines) : '') +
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
      ) +
      (t.type === 'change'
        ? changeAction(t)
        : ''),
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

function invoiceGap(i) {
  const left = p.limits[i.cat] - s.spent[i.cat]
  return facts([
    ['Счёт ' + esc(i.id), money(i.amount)],
    ['Остаток кошелька', money(s.balance)],
    ['Доступно · ' + esc(cats[i.cat]), money(left)],
    ['Не хватает', '<b class="bad">' + money(i.amount - left) + '</b>'],
  ])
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
  if (reason) return note(esc(reason))
  return invoiceGap(i) + btn('Изменить смету', 'configure', 'SlidersHorizontal', 'primary', t.id)
}

function linkedInvoice() {
  const t = s.tasks[s.proposal_task]
  return t?.type === 'change' ? note('Счёт ' + esc(t.invoice) + ' · ' + money(s.invoices[t.invoice].amount) +
      '. После подписи подтвердите платёж отдельно.') : ''
}

function limits() {
  return table(
    'Статья|Использовано|>Лимит|>Расход|>Остаток|>К оплате',
    Object.entries(cats).map(([k, t]) => {
      const max = p.limits[k],
        spent = s.spent[k],
        pct = max ? Math.round((spent / max) * 100) : 0
      return row(
        [
          catLabel(k, t),
          `<span class="bar"><i class="cat-${k}" style="width:${pct}%"></i></span><span class="percent">${pct} %</span>`,
          money(max),
          money(spent),
          money(max - spent),
          '<b>' + money(s.available[k]) + '</b>',
        ],
        'category',
        k,
      )
    }),
    'limits',
  )
}
const heading = () => `<div class="flex"><h1>Целевой аванс</h1>${phase(s.status)}</div>`
function advanceAction() {
  const active = s.status === 'ACTIVE',
    draft = s.status === 'DRAFT'
  let cta = ''
  if (free) {
    if (draft && Date.parse(s.time) >= Date.parse(p.end))
      return bank && !s.signed
        ? btn('Изменить срок', 'configure', 'Settings', 'primary')
        : btn('К запускам', 'go', 'Play', 'outline', 'runs')
    if (farmer)
      cta =
        (draft && !s.signed) || s.proposal
          ? btn('Принять условия', 'sign', 'Check', 'primary')
          : active
            ? btn('Новый платёж', 'pay', 'Plus', 'primary')
            : btn('Условия', 'conditions', 'FileText')
    if (bank)
      cta = draft
        ? s.signed
          ? btn('Выдать аванс', 'issue', 'Check', 'primary')
          : btn('Настроить аванс', 'configure', 'Settings', 'primary')
        : s.hold
          ? btn('Снять запрет', 'hold', 'Play', 'primary')
          : active
            ? btn('Заморозить', 'hold', 'Snowflake')
            : btn('К отчёту', 'go', 'FileText', 'outline', 'report')
  } else cta = btn('К сценарию', 'go', 'Play', 'primary', 'demo')
  return cta
}
function walletCard() {
  return `<div class="home-top">
    <section class="wallet-card">
      <span class="wallet-total">
        <span>Остаток кошелька<strong>${money(s.balance)}</strong></span>
      </span>
      <div><span>${s.status === 'DRAFT' ? 'Сумма аванса' : 'Выдано'}<b>${money(p.amount)}</b></span>
      <span>Лимит платежа<b>${money(p.cap)}</b></span>
      <span>Последний день<b>${date(Date.parse(p.end) - 1000)}</b></span></div>
    </section>${monitorSummary()}</div>`
}
function home() {
  const cta = advanceAction()
  const active = s.status === 'ACTIVE',
    draft = s.status === 'DRAFT'
  const latest = s.events
    .filter((e) => ['PAY', 'REFUND', 'RETURN_TO_BANK', 'ISSUE'].includes(e.kind))
    .reverse()
    .slice(0, 4)
  const action =
    farmer && active && free
      ? nextLink('Запросить изменение', 'request')
      : bank
        ? nextLink('К смете', 'go', 'terms')
        : nextLink('К отчёту', 'go', 'report')
  const due = Object.values(s.paid).filter(
    (x) =>
      Date.parse(s.time) - Date.parse(x.time) > 30 * 86400000 &&
      docs(x.id)
        .filter((d) => d.kind === 'DELIVERY_ACCEPTED')
        .reduce((a, d) => a + d.amount, 0) < x.amount,
  )
  const pending = Object.values(s.tasks).filter((t) => !t.resolved)
  const warnings = [
    draft && Date.parse(s.time) >= Date.parse(p.end)
      ? 'Срок истёк. Подписать договор и выдать аванс нельзя.'
      : draft
      ? s.signed
        ? 'Условия приняты. Банк может выдать аванс.'
        : 'До выдачи фермер должен принять условия.'
      : null,
    s.hold ? 'Денежные операции приостановлены. Срок продолжает идти.' : null,
    s.status === 'ISSUED' ? 'Начало закупок ' + stamp(p.start) + ' МСК.' : null,
    active && Date.parse(p.end) - Date.parse(s.time) <= 7 * 86400000
      ? 'До конца срока меньше недели. Текущий остаток к возврату ' + money(s.balance) + '.'
      : null,
    due.length
      ? 'Больше 30 дней без полной приёмки · ' + due.length + link('К поставкам', 'go', 'delivery')
      : null,
    pending.length
      ? 'Открытых обращений · ' + pending.length + link('Посмотреть', 'go', bank ? 'tasks' : 'report')
      : null,
    Object.keys(s.pending).length
      ? 'Ожидают приёмки · ' + Object.keys(s.pending).length + link('К поставкам', 'go', 'delivery')
      : null,
    s.proposal
      ? 'На согласовании смета версии ' +
        s.proposal.version +
        nextLink('Сравнить условия', 'go', 'terms')
      : null,
    s.status === 'CLOSED' ? 'Банку перечислено ' + money(s.returned) + '. Закупки закрыты.' : null,
  ]
  return (
    `<div class="row title">${heading()}${cta}</div>` +
    walletCard() +
    (free && farmer && latest[0]?.code === 'CATEGORY_LIMIT' && !pending.some(
      (t) => t.type === 'change' && t.invoice === latest[0].invoice
    ) ? refusalPath(latest[0]) : '') +
    warnings
      .filter(Boolean)
      .map((x) => note(x))
      .join('') +
    overviewCharts() +
    panel(section('Лимиты по статьям', addExpenseButton('link') + action) + limits()) +
    panel(
      section('Последние операции', nextLink('Весь журнал', 'go', 'journal')) +
      table(
        'Дата|Поставщик|Документ|Статус|>Сумма заявки|*',
        latest.map((e) =>
          row(
            [
              date(e.time, { day: '2-digit', month: 'short', year: 'numeric' }),
              e.seller ? name(e.seller) : 'Банк',
              e.invoice ? 'Счёт ' + esc(e.invoice) : kinds[e.kind],
              verdict(e),
              money(e.amount),
              chevron,
            ],
            'event',
            e.n,
          ),
        ),
        'recent',
        'Здесь появятся выдача аванса и платежи.',
      ),
    )
  )
}
function invoices() {
  const matching = Object.values(s.invoices)
    .reverse()
    .filter(
      (i) =>
        (!filters.seller || i.seller === filters.seller) &&
        (!filters.cat || i.cat === filters.cat) &&
        matchesQuery(i.id, name(i.seller), ...i.lines.flatMap((l) => [l.item, s.catalog[l.item]?.name])),
    )
  const paidCount = matching.filter((i) => paid(i.id)).length
  const tabs = filterTabs('invoiceFilter', 'Статус счёта', filters.paid || '', [
    ['', 'Все счета', matching.length], ['no', 'Без оплаты', matching.length - paidCount],
    ['yes', 'Оплачены', paidCount],
  ])
  const list = matching.filter((i) => !filters.paid || !!paid(i.id) === (filters.paid === 'yes'))
  const total = sum(list.map((i) => i.amount)),
    paidAmount = sum(list.filter((i) => paid(i.id)).map((i) => i.amount))
  const canCreate = free && s.status !== 'CLOSED' && (supplier || farmer)
  return (
    title(
      'Счета',
      canCreate
        ? btn(
            supplier ? 'Выставить счёт' : 'Новый платёж',
            supplier ? 'invoiceNew' : 'pay',
            'Plus',
            'primary',
          )
        : '',
    ) +
    panel(
      tabs +
      `<div class="filters invoice-filters">${searchFilter('Номер, товар, поставщик')}${supplier ? '' : select('Поставщик', 'seller', { '': 'Все поставщики', ...sellers() }, filters.seller)}${select('Статья', 'cat', { '': 'Все статьи', ...cats, OTHER: 'Прочее' }, filters.cat)}${resetFilters()}</div>` +
      registerInfo([
        ['Счетов', list.length],
        ['Общая сумма', money(total)],
        ['Оплачено', money(paidAmount)],
        ['Без оплаты', money(total - paidAmount)],
      ]) +
      table(
        'Счёт|Поставщик|Статья|Статус|>Сумма|*',
        list.map((i) =>
          row(
            [
              '<b>' + esc(i.id) + '</b>',
              name(i.seller),
              catLabel(i.cat),
              paid(i.id) ? status('Оплачен') : status('Без оплаты', 'wait'),
              '<b>' + money(i.amount) + '</b>',
              chevron,
            ],
            'invoice',
            i.id,
          ),
        ),
        'invoices',
        'Счета не найдены. Измените запрос или сбросьте фильтры.',
      ),
      'register',
    )
  )
}
function deliveryPath(accepted, pending, complete) {
  const steps = [
    ['CreditCard', 'Оплачено', true],
    ['FileText', 'УПД передан', pending || accepted],
    ['Check', 'Принято', complete],
  ]
  const progress = steps.filter(([, , done]) => done).length
  return `<span class="delivery-path" role="img" aria-label="Этап ${progress} из 3 · ${steps[progress - 1][1]}">${steps.map(([symbol, label, done]) =>
    `<span class="${done ? 'done' : ''}">${icon(symbol)}${label}</span>`).join('')}</span>`
}
function deliveryQuantity(qty, unit) {
  const [whole, fraction] = String(qty).split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (fraction ? ',' + fraction : '')
  return esc(grouped) + ' ' + esc(units[unit] || unit)
}
function deliveryDocuments(list, blank) {
  return list
    .map((d) =>
      d.kind === 'DELIVERY_CORRECTION'
        ? '<small>Корректировка · ' + esc(d.id) + '</small><small>−' +
          deliveryQuantity(d.qty, d.unit) + ' · −' + money(d.amount) + '</small>'
        : '<div>' + esc(d.id) + '</div>',
    )
    .join('') || blank
}
function delivery() {
  const wait = Object.values(s.pending)
  const all = Object.values(s.paid)
  const delivered = (x) =>
    sum(
      docs(x.id)
        .filter((d) => d.kind === 'DELIVERY_ACCEPTED')
        .map((d) => d.amount),
    )
  const complete = all.filter((x) => delivered(x) === x.amount).length
  const awaiting = new Set(wait.map((d) => d.invoice))
  return (
    title('Поставки') +
    panel(
      registerInfo([
        ['Оплаченных счетов', all.length],
        ['Принято полностью', complete],
        ['Ожидают поставки', all.length - complete - awaiting.size],
        ['На приёмке', awaiting.size],
      ]) +
      (wait.length
        ? section('Ожидают приёмки') +
          table(
            'УПД|Счёт|Партия|>Сумма|',
            wait.map((d) =>
              row([
                esc(d.id),
                esc(d.invoice),
                esc(d.batch),
                money(d.amount),
                farmer && free ? link('Проверить', 'accept', d.id) : 'У фермера',
              ]),
            ),
          )
        : '') +
      table(
        'Платёж|Поставщик|Счёт|Документы|Этапы поставки|Приёмка|>Оплачено|*',
        all
          .slice()
          .reverse()
          .map((x) => {
            const ds = docs(x.id)
            const done = delivered(x)
            const pending = wait.filter((d) => d.invoice === x.invoice)
            const overdue = Date.parse(s.time) - Date.parse(x.time) > 30 * 86400000
            return row(
              [
                x.id,
                name(x.seller),
                esc(x.invoice),
                deliveryDocuments([...ds, ...pending], '—'),
                deliveryPath(done > 0, pending.length > 0, done === x.amount),
                done === x.amount
                  ? status('Принято')
                  : status(
                      pending.length ? 'На приёмке' : done ? 'Недопоставка' : overdue ? 'Более 30 дней' : 'Ожидается',
                      overdue ? 'bad' : 'wait',
                    ),
                money(x.amount),
                chevron,
              ],
              'shipment',
              x.id,
            )
          }),
        'shipments',
        'После оплаты поставщик сможет передать УПД.',
      ),
      'deliveries',
    )
  )
}
function registry() {
  const reg = { ALLOWLISTED: 'Допущен', PENDING: 'На рассмотрении', REVOKED: 'Допуск отозван' }
  return (
    title('Реестр поставщиков') +
    registerInfo(
      Object.entries(reg).map(([code, label]) => [
        label,
        Object.values(s.sellers).filter((v) => v.status === code).length,
      ]),
    ) +
    table(
      'Поставщик|ИНН|Допуск|Статьи|Редакция|',
      Object.entries(s.sellers).map(([k, v]) =>
        row([
          k + ' · ' + name(k),
          v.inn,
          status(
            reg[v.status],
            v.status === 'ALLOWLISTED' ? '' : v.status === 'PENDING' ? 'wait' : 'bad',
          ),
          wrap(v.cats.map((x) => catLabel(x)).join(' ')),
          v.version,
          free && s.status !== 'CLOSED'
            ? link(v.status === 'ALLOWLISTED' ? 'Отозвать' : 'Допустить', 'permit', k)
            : '',
        ]),
      ),
    ) +
    section('Каталог · версия ' + s.catalog_version) +
    table(
      'Артикул|Товар|Статья|Ед.|>Цена по плану',
      Object.entries(s.catalog).map(([k, v]) =>
        row([
          esc(k),
          wrap(esc(v.name)),
          cats[v.cat] ? catLabel(v.cat) : '<span class="muted">Исключено</span>',
          esc(units[v.unit] || v.unit),
          money(v.price),
        ]),
      ),
    )
  )
}
function tasks(type = '') {
  return table(
    'Причина|Счёт или план|Ответственный|Срок МСК|Решение',
    Object.values(s.tasks)
      .filter((t) => !type || t.type === type)
      .sort((a, b) => Number(a.resolved) - Number(b.resolved))
      .map((t) =>
        row([
          wrap(esc(t.reason)),
          t.invoice
            ? link(esc(t.invoice), 'invoice', t.invoice)
            : t.expense
              ? money(t.expense.plan)
              : '—',
          t.owner,
          stamp(t.due),
          t.resolved
            ? wrap(esc(t.decision || 'Закрыто'))
            : s.proposal_task === t.id
              ? nextLink('На согласовании', 'go', 'terms')
              : bank && free && s.status !== 'CLOSED'
                ? (t.type === 'expense' && canBudget()
                    ? btn('В смету', 'expense', 'Plus', 'link', t.id) + ' '
                    : '') + link('Рассмотреть', 'resolve', t.id)
                : status('Открыто', 'wait'),
        ]),
      ),
    '',
    'Открытых обращений нет.',
  )
}
const logTabs = {
  all: { label: 'Все события', query: {} },
  paid: { label: 'Оплаты', query: { kind: 'PAY', result: 'ACCEPTED' } },
  refused: { label: 'Отказы', query: { result: 'REJECTED' } },
  received: { label: 'Приёмки', query: { kind: 'DELIVERY_ACCEPTED', result: 'ACCEPTED' } },
  replay: { label: 'Повторы', query: { result: 'REPLAY' } },
}
function journalComment(e) {
  let text = e.text
  if (e.code === 'CATEGORY_LIMIT') {
    const limit = s.history.find((h) => h.version === e.version)?.limits[e.cat]
    const lack = e.amount - (limit - e.spent_before[e.cat])
    if (lack > 0) text = 'Не хватает ' + money(lack) + ' · ' + cats[e.cat]
  }
  return `<div class="reason">${esc(text)}<small>${esc(e.code)}</small></div>`
}
function walletChange(e) {
  const delta = e.after - e.before
  if (!delta) return '<span class="muted">0 ₽</span>'
  return `<b class="${delta > 0 ? 'credit' : ''}">${delta > 0 ? '+' : '−'}${money(Math.abs(delta))}</b>`
}
function journal() {
  const { result, kind, group, query, day, seller, code } = filters
  const log = s.events.slice().reverse()
  const matching = log.filter((e) =>
    (!day || iso(e.time).slice(0, 10) === day) &&
    (!seller || e.seller === seller) && (!code || e.code === code) &&
    (!query || matchesQuery(e.id, e.invoice, e.code, e.text, kinds[e.kind], e.seller, name(e.seller), e.title)),
  )
  const matches = (e, f) => (!f.result || f.result === e.result) &&
    (!f.kind || f.kind === (e.kind === 'ACCEPT' ? 'DELIVERY_ACCEPTED' : e.kind))
  const filtered = matching.filter((e) => matches(e, filters) && (!group || refusalGroup(e.code) === group))
  const selected = !group && Object.keys(logTabs).find((key) => {
    const q = logTabs[key].query
    return q.result === (result || undefined) && q.kind === kind
  })
  const tabs = filterTabs('logFilter', 'События журнала', selected,
    Object.entries(logTabs).map(([key, tab]) => [key, tab.label, matching.filter((e) => matches(e, tab.query)).length]),
  )
  return (
    title('Журнал', download('Выгрузить CSV', 'journal.csv')) +
    (filters.fromAnalytics
      ? note((filters.group ? esc(filters.group) + ' · ' : '') +
          (filters.kind === 'PAY' ? 'Заявки на оплату · ' : 'События · ') +
          filtered.length + ' ' + link('К аналитике', 'insight', 'decisions'))
      : '') +
    panel(
      tabs +
      `<div class="filters log-filters">${searchFilter('Событие, счёт, код')}${select('Решение', 'result', { '': 'Все решения', ...results }, filters.result)}${select('Причина', 'code', { '': 'Все коды', ...Object.fromEntries(log.map((e) => [e.code, e.code])) }, filters.code)}${field('Дата', 'day', filters.day || '', 'date', '')}${select('Поставщик', 'seller', { '': 'Все поставщики', ...sellers() }, filters.seller)}${btn('Сбросить', 'reset', 'RotateCcw', 'quiet')}</div>` +
      registerInfo([
        ['Событий', filtered.length],
        [
          'Оплачено',
          money(sum(filtered.filter((e) => e.kind === 'PAY' && e.postings.length).map((e) => e.amount))),
        ],
        ['Отказы', filtered.filter((e) => e.result === 'REJECTED').length],
        [
          'Возвраты',
          money(
            sum(filtered.filter((e) => e.kind === 'REFUND' && e.postings.length).map((e) => e.amount)),
          ),
        ],
      ]) +
      table(
        'Дата, МСК|Событие|Поставщик|Решение|Комментарий|>Сумма документа|>Списание / приход|>Баланс после|*',
        filtered.map((e) =>
          row(
            [
              date(e.time, { day: '2-digit', month: '2-digit', year: 'numeric' }) + '<small>' + hm(e.time) + '</small>',
              '<b>' +
                kinds[e.kind] +
                '</b>' +
                '<small>' +
                esc(e.id) +
                (e.title ? ' · ' + esc(e.title) : '') +
                '</small>',
              name(e.seller),
              verdict(e),
              journalComment(e),
              e.amount ? money(e.amount) : '—',
              walletChange(e),
              money(e.after),
              chevron,
            ],
            'event',
            e.n,
          ),
        ),
        'entries',
        'Записи не найдены. Проверьте фильтры или выполните операцию.',
      ),
      'register',
    )
  )
}
function reportDownloads() {
  const formats = [
    ['report.pdf', 'PDF', 'Для печати'],
    ['report.xlsx', 'XLSX', 'Таблицы Excel'],
    ['report.csv', 'CSV', 'Данные отчёта'],
    ['report.html', 'HTML', 'Для браузера'],
    ['journal.csv', 'CSV', 'Журнал операций'],
  ]
  return `<details class="map-menu report-menu">
    <summary>${icon('Download')}Скачать отчёт${icon('ChevronDown')}</summary>
    <div>${formats.map(([file, format, label]) =>
      `<a href="/export/${file}" download="AgroPay-${s.id}-${file}"><b>${format}</b>${label}</a>`,
    ).join('')}</div>
  </details>`
}
function report() {
  const a = s.audit
  return (
    title(bank ? 'Отчёт банка' : 'Отчёт хозяйства', reportDownloads()) +
    summary([
      ['Чистый расход', money(a.net)],
      ['Выдано', money(a.issued)],
      ['Возвращено банку', money(a.returned)],
      ['Расхождение', money(a.delta)],
    ]) +
    panel(
      `<div class="reconcile-heading">${phase(s.status)}<span>${esc(s.advance)}</span>${status(a.errors.length ? 'Требуется сверка' : 'Сверка пройдена', a.errors.length ? 'bad' : '')}</div>` +
      section('Движение аванса') +
      `<div class="reconcile-line">${[
        ['Выдано', a.issued],
        ['Поставщикам', a.gross],
        ['Возврат товара', a.refunds],
        ['Банку', a.returned],
        ['Остаток кошелька', a.balance],
      ]
        .map(
          ([k, v], i) =>
            `<div>${badgeIcon(['Landmark', 'Store', 'RotateCcw', 'Landmark', 'CreditCard'][i])}<span>${k}</span><b>${money(v)}</b></div>` +
            (i < 4 ? '<i>' + ['−', '+', '−', '='][i] + '</i>' : ''),
        )
        .join('')}</div>` +
      registerInfo([
        ['Оплаты', a.ACCEPTED],
        ['Отказы', a.REJECTED],
        ['Повторы', a.REPLAY],
        ['Приёмки', a.deliveries],
      ]), 'flow-card',
    ) +
    section('Статьи расходов') +
    limits() +
    section('Платежи и документы', nextLink('Поставки', 'go', 'delivery')) +
    table(
      'Оплата|Счёт|Поставщик|Документы|>Оплачено|*',
      Object.values(s.paid).map((x) =>
        row(
          [
            x.id,
            esc(x.invoice),
            name(x.seller),
            deliveryDocuments(docs(x.id), 'Ожидается'),
            money(x.amount),
            chevron,
          ],
          'shipment',
          x.id,
        ),
      ),
    ) +
    section('Принято с учётом корректировок') +
    table(
      'Товар|>Количество',
      Object.entries(a.quantities).map(([k, q]) =>
        row([
          wrap(esc(s.catalog[k].name)),
          deliveryQuantity(q, s.catalog[k].unit),
        ]),
      ),
    ) +
    (bank
      ? section('Проводки') +
        table(
          'ID|Операция|Отправитель|Получатель|>Сумма|*',
          s.ledger.map((l) =>
            row([l.id, kinds[l.kind], l.sender, l.recipient, money(l.amount), chevron], 'event', l.n),
          ),
        )
      : '') +
    (s.reports.length
      ? section('Срезы отчёта') +
        table(
          'Дата|Состояние|>Возврат товара|>Банку|>Кошелёк',
          s.reports.map((r) =>
            row([
              stamp(r.time),
              states[r.status],
              money(r.amounts.refunds),
              money(r.amounts.returned),
              money(r.amounts.balance),
            ]),
          ),
        )
      : '') +
    (bank && s.signals.length
      ? section('Требует внимания') +
        table(
          'Счета|Товар|Проверка',
          s.signals.map((cells) => row(cells.map((x) => wrap(esc(x))))),
        )
      : '') +
    section('Обращения') +
    tasks() +
    note('Расчёт по авансу не подтверждает погашение кредита.')
  )
}
// Measure each example against the actual events in the current stream.
const scenarios = [
  ['С начала сезона', 'Wheat', 'MAIN'],
  ['Оплата семян', 'CreditCard', 'P001', ['P001']],
  ['Поставщик без допуска', 'Store', 'T002', ['T002']],
  ['Превышение лимита статьи', 'Budget', 'T014', ['T014']],
  ['Истечение срока и закрытие', 'Clock', 'T020', ['E-MAIN-EXP', 'T020', 'E-MAIN-BANK', 'E-MAIN-CLOSE']],
  ['Отзыв допуска D01', 'Watch', 'P001 → INV-P002'],
  ['Заморозка и повторная заявка', 'Snowflake', 'T017 · P007', ['E-FREEZE', 'T017', 'E-UNFREEZE', 'P007']],
  ['Возврат части топлива', 'Fuel', 'REFUND · R001 · R002'],
  ['Мониторинг и просрочки', 'Monitor', 'ГОСТ и документы · отдельная копия'],
]
const stepCount = (mode) => ({ MAIN: 36, REVOKE: 2, REFUND: 6 }[mode] || 0)
const stepBar = (step, total) =>
  `<progress class="scenario-progress" aria-label="Выполненные шаги" value="${step}" max="${total}"></progress>`
function scenarioCards() {
  const passed = new Set(s.events.filter((e) => e.sequence && e.case === s.mode).map((e) => e.id))
  return `<div class="card-grid scenarios">${scenarios.map(([title, symbol, ids, steps], i) => {
    const checks = i === 8, mode = i === 5 ? 'REVOKE' : i === 7 ? 'REFUND' : 'MAIN'
    const total = steps?.length || stepCount(mode)
    const done = s.mode !== mode ? 0 : steps ? steps.filter((id) => passed.has(id)).length : s.step
    const art = `<span class="scene" aria-hidden="true">
      <svg viewBox="0 0 320 94" preserveAspectRatio="none">
        <path d="M0 67Q90 7 202 51T340 28V94H0Z" fill="currentColor" opacity=".16"/>
        <path d="M0 48Q113 92 225 50T320 38V94H0Z" fill="currentColor" opacity=".26"/>
        <path d="M0 92Q130 10 320 88V94H0Z" fill="currentColor" opacity=".42"/>
        <path d="M80 95Q120 62 181 59M146 96Q158 67 190 60M222 96Q218 69 198 61M292 94Q260 67 207 60" stroke="#fff" opacity=".58"/>
      </svg>
      <svg class="landmark"><use href="/static/scenes.svg#${symbol}"/></svg>${badgeIcon(symbol)}
    </span>`
    return btn(art + `<span class="scenario-text"><small>0${i} · ${esc(ids)}</small><b>${title}${chevron}</b>
      ${checks ? '<span>Открыть пример</span>' :
        `<span>${s.mode === mode ? 'Пройдено ' + done + ' из ' + total : 'Шагов в сценарии · ' + total}</span>
        ${stepBar(done, total)}`}</span>`, checks ? 'controlDemo' : 'scenario', '', 'scenario-card', checks ? '' : i)
  }).join('')}</div>`
}
function demo() {
  const nxt = state.next,
    e = s.step ? s.events.at(-1) : null,
    total = stepCount(s.mode)
  const path = e && !free ? refusalPath(e) : ''
  return (
    title(
      'Демонстрация',
      (state.defense
        ? `<a class="outline" target="_blank" rel="noopener" href="/export/defense.html">${icon('Play')}Показ для жюри</a><a class="outline" target="_blank" rel="noopener" href="/export/notebook.html">${icon('FileText')}Проверка расчётов</a>`
        : '') +
        (!free
          ? (path && !purchaseBlock(s.invoices[e.invoice]) ? '' : btn('Свободная копия', 'new', 'Copy', 'outline', 'copy')) +
            download('Шаги JSON', 'comparison.json')
          : ''),
    ) +
    (!free
      ? section(
          modes[s.mode] + ' · ' + s.step + ' из ' + total,
          nxt
            ? btn('До конца', 'finish') + btn('Следующий шаг', 'step', 'Play', 'primary')
            : btn('Открыть отчёт', 'go', 'FileText', 'primary', 'report'),
        ) +
        (s.mode === 'REVOKE'
          ? summary([
              ['Проведено оплат', s.audit.ACCEPTED],
              ['Платёж', Object.keys(s.paid).map(esc).join(', ') || '—'],
              ['Оплачено поставщику', money(s.audit.gross)],
              ['Остаток кошелька', money(s.balance)],
            ])
          : '') +
        (nxt
          ? note(
              'Далее · ' +
                stamp(nxt.time) +
                ' · ' +
                esc(nxt.id) +
                ' · ' +
                kinds[nxt.kind] +
                (nxt.seller ? ' · ' + esc(nxt.seller) + ' · ' + name(nxt.seller) : '') +
                (nxt.invoice ? ' · ' + esc(nxt.invoice) : '') +
                (nxt.amount ? ' · ' + money(nxt.amount) : ''),
            )
          : note('Прогон завершён. Аванс ' + states[s.status].toLowerCase() + '.', 'ok')) +
        (e
          ? decision(e, path) +
            actions(
              btn('Подробнее', 'event', 'FileText', 'outline', e.n) +
                nextLink('Весь журнал', 'go', 'journal'),
            )
          : '')
      : '') +
    (!free
      ? stepBar(s.step, total)
      : '') +
    section('Выбрать сценарий') +
    scenarioCards()
  )
}
function runs() {
  return (
    title(
      'Запуски',
      btn('До выдачи', 'new', 'Settings', 'outline', 'draft') +
        btn('Создать копию', 'new', 'Copy', 'outline', 'copy') +
        btn('Чистый запуск', 'new', 'Plus', 'primary', 'active'),
    ) +
    registerInfo([
      ['Всего', state.runs.length],
      ['Свободный режим', state.runs.filter((r) => r.mode === 'FREE').length],
      ['Сценарии', state.runs.filter((r) => r.mode !== 'FREE').length],
    ]) +
    `<div class="card-grid runs">${state.runs.map((r) => {
      const active = r.id === s.id
      const content = `<span class="card-heading">${badgeIcon(r.mode === 'FREE' ? 'Person' : 'Demo')}
        <b>${modes[r.mode]}</b>${active ? status('Текущий') : chevron}</span>
        <span class="run-date">${icon('Calendar')}${stamp(r.time)} МСК</span>
        <span class="run-balance">Баланс<strong>${money(r.balance)}</strong></span>
        ${r.mode === 'FREE' ? '' : stepBar(r.step, stepCount(r.mode))}
        <span class="run-footer">${phase(r.status)}<small>${esc(r.id)}${r.parent ? '<br>Из ' + esc(r.parent) : ''}</small></span>`
      return active ? `<article class="run-card current" aria-current="true">${content}</article>`
        : btn(content, 'open', '', 'run-card', r.id)
    }).join('')}</div>`
  )
}
function decision(e, details = '') {
  const message = note(
    `<div class="row"><strong>${esc(e.id)} · ${kinds[e.kind] || 'Операция'}</strong>${verdict(e)}</div><p>${esc(e.text)}</p><small>${esc(e.code)}</small>`,
    e.result === 'REJECTED' ? 'bad' : 'ok',
  )
  if (details) return message + details
  if (e.after == null || !['PAY', 'REFUND', 'ISSUE', 'RETURN_TO_BANK'].includes(e.kind)) return message
  return message + facts([
    e.invoice && ['Документ', name(e.seller) + ' · ' + esc(e.invoice)],
    ['Списано', money(Math.max(0, e.before - e.after))],
    ['Зачислено', money(Math.max(0, e.after - e.before))],
    ['Кошелёк', money(e.before) + ' → ' + money(e.after)],
    cats[e.cat] && ['Расход статьи', money(e.spent_before[e.cat]) + ' → ' + money(e.spent[e.cat])],
    e.postings.length && ['Проводка', e.postings.join(', ')],
    e.receipt && ['Исходное решение', esc(e.receipt.text) + ' ' + e.receipt.postings.join(', ')],
  ])
}

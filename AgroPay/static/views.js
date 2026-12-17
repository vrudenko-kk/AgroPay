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
        (draft && !s.signed) || (active && s.proposal)
          ? btn('Принять условия', 'sign', 'Check', 'primary')
          : active
            ? btn('Оплатить счёт', 'pay', 'CreditCard', 'primary')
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
function walletCard(side = monitorSummary()) {
  return `<div class="home-top">
    <section class="wallet-card">
      <span class="wallet-total">
        <span>${farmer ? 'Цифровые рубли · остаток' : 'Остаток кошелька'}<strong>${money(s.balance)}</strong></span>
      </span>
      <div><span>${s.status === 'DRAFT' ? 'Сумма аванса' : 'Выдано'}<b>${money(p.amount)}</b></span>
      <span>Лимит платежа<b>${money(p.cap)}</b></span>
      <span>Последний день<b>${date(Date.parse(p.end) - 1000)}</b></span></div>
    </section>${side}</div>`
}
function farmerHome() {
  const items = Object.values(s.invoices).map(purchase)
  const count = (stage) => items.filter((m) => m.group === stage).length
  const queue = []
  function taskRow(label, total, action, value) {
    if (total) queue.push(btn('<span>' + label + '</span><b>' + total + '</b>' + chevron, action, '', 'wallet-task', value))
  }
  if (s.status === 'ACTIVE' && s.proposal) taskRow('Смета на подпись', 1, 'go', 'terms')
  taskRow('Подтвердить получение', count('accept'), 'purchases', 'accept')
  const over = items.filter((m) => m.label === 'Превышен лимит')
  if (free && over.length === 1) {
    const i = over[0].i
    const gap = i.amount - (p.limits[i.cat] - s.spent[i.cat])
    queue.push(btn('<span>' + esc(cats[i.cat]) + ' · не хватает ' + money(gap) + '</span><b>Изменить смету</b>' + chevron,
      'request', '', 'wallet-task', i.id))
  } else taskRow('Не хватает лимита', over.length, 'purchases', 'limit')
  taskRow('Открытые обращения', Object.values(s.tasks).filter((t) => !t.resolved).length, 'go', 'tasks')
  taskRow('Проверки поставок', priorityChecks(controlRows()).length, 'go', 'monitor')
  taskRow('Готовы к оплате', count('pay'), 'purchases', 'pay')
  const side = panel(section('Следующие действия') + (queue.join('') || empty('Нет срочных действий.')), 'wallet-queue')
  const inactive = s.status !== 'ACTIVE' || s.hold
  const message = {
    DRAFT: Date.parse(s.time) >= Date.parse(p.end)
      ? 'Срок истёк. Подписать договор и выдать аванс нельзя.'
      : s.signed ? 'Банк готовит выдачу аванса.' : 'Для выдачи аванса примите условия.',
    ISSUED: 'Закупки откроются ' + stamp(p.start) + ' МСК.',
    CLOSED: 'Закупки закрыты. Возвращено банку ' + money(s.returned) + '.',
    FROZEN: 'Банк приостановил оплату. Срок аванса продолжает идти.',
  }[s.status]
  const recent = items.filter(({ x }) => x)
    .sort((a, b) => Date.parse(b.x.time) - Date.parse(a.x.time)).slice(0, 4)
  return title('Цифровой кошелёк', btn('Мои закупки', 'go', 'Invoice', 'outline', 'invoices') + advanceAction()) +
    (inactive ? note(message || (s.hold ? 'Оплата приостановлена.' : states[s.status])) :
      Date.parse(p.end) - Date.parse(s.time) <= 7 * 86400000 ? note('До конца срока меньше недели. Остаток к возврату ' + money(s.balance)) : '') +
    walletCard(side) +
    panel(section('Остаток по статьям', nextLink('Вся смета', 'go', 'terms')) +
      Object.entries(cats).map(([k,t]) => {
        const limit = p.limits[k], left = limit - s.spent[k]
        return btn(catLabel(k,t) + '<span class="bar"><i class="cat-' + esc(k) + '" style="width:' +
          (limit ? 100 * left / limit : 0) + '%"></i></span><b>' + money(left) + '</b>' + chevron,
          'category', '', 'wallet-limit', k)
      }).join(''), 'wallet-limits') +
    panel(section('Последние закупки', nextLink('Все закупки', 'go', 'invoices')) +
      (recent.map((m) => {
        const { x } = m
        return btn('<span>' + name(m.i.seller) + '<small>' + esc(cats[m.i.cat]) + ' · ' + stamp(x.time) +
          '</small></span>' + status(m.label, m.tone) + '<b>' + money(x.amount) + '</b>' + chevron,
          'invoice', '', 'wallet-purchase', x.invoice)
      }).join('') || empty('После оплаты здесь появятся поставки и документы.')), 'wallet-history')
}
function fundingMonitor() {
  const payments = Object.values(s.paid)
  const gross = sum(payments.map((x) => x.amount))
  const received = sum(Object.values(s.docs).filter((d) => d.kind === 'DELIVERY_ACCEPTED').map((d) => d.amount))
  const returned = sum(payments.flatMap((x) => x.refunds.map((r) => r.amount)))
  return section('Движение цифровых рублей', nextLink('Поставки без полной приёмки', 'purchases', 'unreceived')) +
    summary([['Перечислено поставщикам', money(gross)], ['Принято до возвратов', money(received)],
      ['Ожидает приёмки', money(gross - received)], ['Возвращено за товар', money(returned)]])
}
function home() {
  if (farmer) return farmerHome()
  const cta = advanceAction()
  const active = s.status === 'ACTIVE',
    draft = s.status === 'DRAFT'
  const latest = s.events
    .filter((e) => ['PAY', 'REFUND', 'RETURN_TO_BANK', 'ISSUE'].includes(e.kind))
    .reverse()
    .slice(0, 4)
  const action = bank ? nextLink('К смете', 'go', 'terms') : nextLink('К отчёту', 'go', 'report')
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
      ? 'Больше 30 дней без полной приёмки · ' + due.length + link('К закупкам', 'purchases', 'transit')
      : null,
    pending.length
      ? 'Открытых обращений · ' + pending.length + link('Посмотреть', 'go', 'tasks')
      : null,
    Object.keys(s.pending).length
      ? 'Ожидают приёмки · ' + Object.keys(s.pending).length + link('К приёмке', 'purchases', 'accept')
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
    fundingMonitor() +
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
// Derive the purchase stage from the same invoice, payment and documents in every role.
function purchase(i) {
  const x = paid(i.id)
  const events = (s.events || []).filter((e) => e.invoice === i.id)
  const pending = x ? Object.values(s.pending).filter((d) => d.payment === x.id) : []
  const documents = x ? docs(x.id) : []
  const accepted = sum(documents.filter((d) => d.kind === 'DELIVERY_ACCEPTED').map((d) => d.amount))
  const returned = x ? sum(x.refunds.map((r) => r.amount)) : 0
  const issue = Object.values(s.tasks || {}).find(
    (t) => t.type === 'delivery' && t.invoice === i.id && !t.resolved,
  )
  const last = events.filter((e) => e.kind === 'PAY' && e.result === 'REJECTED').at(-1)
  const check = !x && s.invoice_checks?.[i.id]
  const result = { i, x, check, events, pending, documents, accepted, returned, issue, last }
  const stage = (group, label, tone, action, text, value) => ({
    ...result, group, label, tone, action, text, value,
  })
  if (!x) {
    if (supplier) return stage('pay', 'Ожидает оплаты', 'wait')
    const task = Object.values(s.tasks).find((t) => t.invoice === i.id && !t.resolved)
    if (s.status !== 'ACTIVE' || s.hold)
      return stage('issue', states[s.status], 'wait')
    if (s.payable?.includes(i.id))
      return stage('pay', 'Счёт проверен', 'ok', farmer && free && 'pay', 'Оплатить', i.id)
    if (task && s.proposal_task === task.id)
      return stage('issue', 'На согласовании', 'wait', 'go', 'К смете', 'terms')
    if (task) return stage('issue', 'В банке', 'wait', 'go', 'К обращениям', 'tasks')
    if ((check?.code || last?.code) === 'CATEGORY_LIMIT' && !purchaseBlock(i))
      return stage('issue', 'Превышен лимит', 'bad', farmer && free && 'request', 'Изменить смету', i.id)
    return stage('issue', check?.code === 'MANUAL_REVIEW' ? 'Нужна проверка банка' : check ? 'Условия не выполнены' : last ? 'Отказ в оплате' : 'Нужна проверка', 'bad')
  }
  if (pending.length)
    return stage('accept', 'К приёмке', 'wait', farmer && free && s.status !== 'CLOSED' && pending.length === 1 && 'accept',
      'Принять', pending[0].id)
  const correction = documents.find((d) => d.kind === 'DELIVERY_CORRECTION' && !d.used)
  if (correction)
    return stage('issue', 'Ожидается возврат', 'wait',
      free && (s.status === 'CLOSED' ? bank : supplier) && 'refund', 'Вернуть деньги', correction.id)
  if (issue) return stage('issue', 'Проблема с поставкой', 'bad', 'go', 'К обращениям', 'tasks')
  if (accepted === x.amount)
    return stage('done', returned === x.amount ? 'Возвращено' : returned ? 'Частичный возврат' : 'Получено', 'ok')
  const overdue = Date.parse(s.time) - Date.parse(x.time) > 30 * 86400000
  return stage('transit', accepted ? 'Принято частично' : overdue ? 'Более 30 дней' : 'Ожидается поставка',
    overdue ? 'bad' : 'wait', free && supplier && s.status !== 'CLOSED' && 'submitDoc', 'Передать УПД', x.id)
}

function purchaseAction(item, detail = false) {
  if (item.action)
    return btn(item.text, item.action, '', detail ? 'primary' : 'link', item.value)
  return detail ? '' : link('Подробнее', 'invoice', item.i.id)
}

function invoices() {
  const matching = Object.values(s.invoices).reverse()
    .filter((i) => (!filters.seller || i.seller === filters.seller) && (!filters.cat || i.cat === filters.cat))
    .map(purchase)
    .filter(({ i, x, documents, pending }) =>
      matchesQuery(i.id, name(i.seller), x?.id || '', ...i.lines.flatMap((l) => [l.item, s.catalog[l.item]?.name]),
        ...[...documents, ...pending].flatMap((d) => [d.id, d.batch])))
  const groups = [
    ['', 'Все'], ['pay', supplier ? 'Ждут оплаты' : 'К оплате'], ['transit', supplier ? 'К отгрузке' : 'В пути'], ['accept', supplier ? 'У фермера' : 'К приёмке'],
    ['done', 'Завершены'], ['issue', 'Требуют внимания'],
  ]
  if (supplier) groups.push(['refund', 'Возвраты'])
  const stage = filters.stage || ''
  if (bank) groups.push(['unreceived', 'Без полной приёмки'])
  if (stage === 'limit') groups.push(['limit', 'Не хватает лимита'])
  const inGroup = (m, key) => {
    if (key === 'unreceived') return m.x && m.accepted < m.x.amount
    if (key === 'refund') return m.returned > 0 || m.documents.some((d) => d.kind === 'DELIVERY_CORRECTION')
    if (key === 'limit') return m.label === 'Превышен лимит'
    return !key || m.group === key
  }
  const tabs = filterTabs('invoiceFilter', 'Этап закупки', stage, groups.map(([key, label]) =>
    [key, label, matching.filter((m) => inGroup(m, key)).length]))
  const priority = { accept: 0, pay: 1, issue: 2, transit: 3, done: 4 }
  const list = matching.filter((m) => inGroup(m, stage))
    .sort((a, b) => priority[a.group] - priority[b.group])
  const canCreate = free && (supplier ? s.status !== 'CLOSED' : farmer && s.status === 'ACTIVE' && !s.hold)
  const promo = farmer ? btn('Промокоды', 'game-wallet', 'Ticket') : ''
  return title(supplier ? 'Заказы и отгрузки' : 'Закупки', promo + (canCreate
    ? btn(supplier ? 'Выставить счёт' : 'Оплатить счёт', supplier ? 'invoiceNew' : 'pay', 'Plus', 'primary')
    : '')) + panel(
      tabs +
      `<div class="filters invoice-filters">${searchFilter('Счёт, товар, поставщик, УПД')}${supplier ? '' : select('Поставщик', 'seller', { '': 'Все поставщики', ...sellers() }, filters.seller)}${select('Статья', 'cat', { '': 'Все статьи', ...cats, OTHER: 'Прочее' }, filters.cat)}${resetFilters()}</div>` +
      registerInfo([
        ['Закупок', list.length],
        ['По счетам', money(sum(list.map(({ i }) => i.amount)))],
        ['Оплачено', money(sum(list.map(({ x }) => x?.amount || 0)))],
        ['Возвращено', money(sum(list.map(({ returned }) => returned)))],
      ]) +
      table('Товар и счёт|Поставщик|Статус|Действие|>Сумма|*', list.map((item) => {
        const { i, label, tone } = item
        const first = i.lines[0]
        const product = s.catalog[first?.item]?.name || first?.item || cats[i.cat] || 'Без позиции'
        return row([
          wrap('<b>' + esc(product) + (i.lines.length > 1 ? ' +' + (i.lines.length - 1) : '') +
            '</b><small>' + esc(i.id) + ' · ' + esc(cats[i.cat] || 'Прочее') + '</small>'),
          name(i.seller), status(label, tone), purchaseAction(item), '<b>' + money(i.amount) + '</b>', chevron,
        ], 'invoice', i.id)
      }), 'invoices', 'Закупки не найдены. Проверьте поиск и фильтры.'),
      'register',
    )
}

function deliveryPath(item) {
  const { x, accepted, pending, i } = item
  const steps = [
    ['Invoice', 'Счёт', true], ['Check', 'Проверка', !!x || (!supplier && item.group === 'pay')], ['CreditCard', 'Оплата', !!x],
    ['FileText', 'УПД', !!(pending.length || accepted)], ['Check', 'Приёмка', accepted === i.amount && !!x],
  ]
  return `<div class="delivery-path" role="img" aria-label="Закупка · ${esc(item.label)}">${steps.map(([symbol, label, done]) =>
    `<span class="${done ? 'done' : ''}">${icon(symbol)}${label}</span>`).join('')}</div>`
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
    (farmer ? title('Журнал') : title('Журнал', download('Выгрузить CSV', 'journal.csv'))) +
    (filters.fromAnalytics
      ? note((filters.group ? esc(filters.group) + ' · ' : '') +
          (filters.kind === 'PAY' ? 'Заявки на оплату · ' : 'События · ') +
          filtered.length + ' ' + link('К аналитике', 'insight', 'decisions'))
      : '') +
    panel(
      tabs +
      (farmer ? `<div class="filters">${searchFilter('Счёт, операция, поставщик')}${field('Дата', 'day', filters.day || '', 'date', '')}${resetFilters()}</div>` :
      `<div class="filters log-filters">${searchFilter('Событие, счёт, код')}${select('Решение', 'result', { '': 'Все решения', ...results }, filters.result)}${select('Причина', 'code', { '': 'Все коды', ...Object.fromEntries(log.map((e) => [e.code, e.code])) }, filters.code)}${field('Дата', 'day', filters.day || '', 'date', '')}${select('Поставщик', 'seller', { '': 'Все поставщики', ...sellers() }, filters.seller)}${btn('Сбросить', 'reset', 'RotateCcw', 'quiet')}</div>`) +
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
      (farmer ? table('Дата, МСК|Операция|Результат|>Изменение|>Остаток|*', filtered.map((e) =>
        row([stamp(e.time), wrap('<b>' + (kinds[e.kind] || 'Операция') + '</b><small>' +
          [e.seller && name(e.seller), esc(e.invoice)].filter(Boolean).join(' · ') + '</small>'),
          verdict(e), walletChange(e), money(e.after), chevron], 'event', e.n)), 'recent', 'Операций нет.') : table(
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
      )),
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
    section('Платежи и документы', nextLink('Закупки', 'go', 'invoices')) +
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
// The server keeps absolute stream positions, while each check starts at zero in the UI.
const scenarios = {
  1: ['Оплата семян', 'CreditCard', 'Продавец допущен банком. Сумма в пределах лимита.'],
  2: ['Поставщик без допуска', 'Store', 'Банк ещё не включил продавца в список допущенных.'],
  3: ['Превышение лимита статьи', 'Budget', 'Сумма счёта больше остатка на удобрения.'],
  4: ['Истечение срока аванса', 'Clock', 'AgroPay возвращает остаток банку и формирует отчёт.'],
  5: ['Отзыв допуска после оплаты', 'Watch', 'Банк исключает продавца после первой покупки.'],
  6: ['Заморозка кошелька', 'Snowflake', 'Банк блокирует операции по подозрению в мошенничестве.'],
}
const scenarioNo = (number) => String(number).padStart(2, '0')
function runProgress(run) {
  const number = run.scenario
  const [first, last] = state.scenarios?.[number] || [1, { MAIN: 36, REVOKE: 2, REFUND: 6 }[run.mode] || 0]
  const done = run.step - first + 1, total = last - first + 1
  const name = number ? scenarioNo(number) + ' · ' + scenarios[number][0] : modes[run.mode]
  return { done, total, name, label: name + ' · ' + done + ' из ' + total }
}
const stepBar = (step, total) =>
  `<progress class="scenario-progress" aria-label="Выполненные шаги" value="${step}" max="${total}"></progress>`
function scenarioCards() {
  return `<div class="card-grid scenarios">${Object.entries(scenarios).map(([number, [title, symbol, description]]) => {
    const current = s.scenario === Number(number)
    const [first, last] = state.scenarios[number]
    const total = last - first + 1
    const count = current ? 'Пройдено ' + runProgress(s).done + ' из ' + total
      : total === 1 ? '1 шаг' : total + ' шага'
    const art = `<span class="scene" aria-hidden="true">
      <svg viewBox="0 0 320 94" preserveAspectRatio="none">
        <path d="M0 67Q90 7 202 51T340 28V94H0Z" fill="currentColor" opacity=".16"/>
        <path d="M0 48Q113 92 225 50T320 38V94H0Z" fill="currentColor" opacity=".26"/>
        <path d="M0 92Q130 10 320 88V94H0Z" fill="currentColor" opacity=".42"/>
        <path d="M80 95Q120 62 181 59M146 96Q158 67 190 60M222 96Q218 69 198 61M292 94Q260 67 207 60" stroke="#fff" opacity=".58"/>
      </svg>
      <svg class="landmark"><use href="/static/scenes.svg#${symbol}"/></svg>${badgeIcon(symbol)}
    </span>`
    return btn(art + `<span class="scenario-text">
      <small>Сценарий ${scenarioNo(number)} · ${count}</small>
      <b>${title}${chevron}</b><span>${description}</span></span>`,
      'scenario', '', 'scenario-card' + (current ? ' current' : ''), number)
  }).join('')}</div>`
}
function demoResult(e, path) {
  const paid = e.kind === 'PAY' && e.result === 'ACCEPTED'
  const rejected = e.result === 'REJECTED'
  const heading = paid ? 'Оплачено ' + money(e.amount)
    : rejected && e.kind === 'PAY' ? 'Платёж отклонён' : kinds[e.kind] || 'Операция'
  let info = esc(e.text)
  if (paid) {
    info = name(e.seller) + (cats[e.cat] ? ' · ' + esc(cats[e.cat]) : '') + ' · Осталось в кошельке ' + money(e.after)
  } else if (s.scenario === 6 && s.hold && ['OK_FREEZE', 'FROZEN'].includes(e.code)) {
    info = 'Банк остановил все денежные операции по подозрению в мошенничестве.'
  } else if (e.code === 'CATEGORY_LIMIT' && path && !purchaseBlock(s.invoices[e.invoice])) {
    info = 'Превышен лимит статьи. Деньги не списаны.'
  }
  return `<div class="demo-result">
    <div class="row"><div role="status"><strong class="${rejected ? 'bad' : ''}">${heading}</strong>
      <div>${info}</div><small>${esc(e.code)}</small></div>
      ${actions(link(paid ? 'Квитанция' : 'Подробнее', 'event', e.n) + nextLink('Весь журнал', 'go', 'journal'))}
    </div>${path}${e.kind === 'PAY' && !path && (s.scenario || s.mode === 'REVOKE') ? facts([
      ['Документ', name(e.seller) + ' · ' + esc(e.invoice)],
      ['Списано', money(Math.max(0, e.before - e.after))],
      ['Кошелёк', money(e.before) + ' → ' + money(e.after)],
      e.code === 'FROZEN' && ['Доступно для оплаты', money(s.available[e.cat])],
    ]) : ''}${e.code === 'OK_CLOSE' && s.reports.length ? facts([
      ['Возвращено банку', money(s.audit.returned)],
      ['Остаток кошелька', money(s.balance)],
      ['Расхождение', money(s.audit.delta)],
    ]) : ''}</div>`
}
function demo() {
  // An already running Python server can serve new JS before it reloads the step limits.
  if (!state.scenarios) return title(pages.demo[1]) +
    note('Сервер работает по старым правилам. Перезапустите AgroPay и откройте сценарии в новой вкладке.')
  const nxt = state.next,
    { done, total, label } = runProgress(s),
    e = done ? s.events.at(-1) : null
  const path = e && !free ? refusalPath(e) : ''
  return (
    title(
      pages.demo[1],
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
          label,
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
        stepBar(done, total) +
        panel((e ? demoResult(e, path) : '') +
        '<div class="demo-next">' + (nxt
          ? 'Следующий шаг · ' + (kinds[nxt.kind] || 'Операция') +
            (nxt.seller ? ' · ' + name(nxt.seller) : '') +
            (nxt.invoice ? ' · ' + esc(nxt.invoice) : '') +
            (nxt.amount ? ' · ' + money(nxt.amount) : '')
          : (s.scenario ? 'Сценарий завершён · ' : 'Прогон завершён · ') +
            (s.hold ? 'Кошелёк заморожен' : 'Аванс ' + states[s.status].toLowerCase())) + '</div>', 'demo-step')
      : '') +
    (!free ? section('Выбрать сценарий') : '') +
    scenarioCards()
  )
}
function runs() {
  return (
    title(
      'Запуски',
      (state.scenarios ? btn('Контрольный прогон', 'seasonMenu', 'Play', 'quiet') : '') +
        btn('До выдачи', 'new', 'Settings', 'outline', 'draft') +
        btn('Создать копию', 'new', 'Copy', 'outline', 'copy') +
        btn('Чистый запуск', 'new', 'Plus', 'primary', 'active'),
    ) +
    registerInfo([
      ['Всего', state.runs.length],
      ['Свободный режим', state.runs.filter((r) => r.mode === 'FREE').length],
      ['Пошаговые запуски', state.runs.filter((r) => r.mode !== 'FREE').length],
    ]) +
    `<div class="card-grid runs">${state.runs.map((r) => {
      const active = r.id === s.id
      const { name, done, total } = runProgress(r)
      const content = `<span class="card-heading">${badgeIcon(r.mode === 'FREE' ? 'Person' : 'Demo')}
        <b>${name}</b>${active ? status('Текущий') : chevron}</span>
        <span class="run-date">${icon('Calendar')}${stamp(r.time)} МСК</span>
        <span class="run-balance">Баланс<strong>${money(r.balance)}</strong></span>
        ${r.mode === 'FREE' ? '' : stepBar(done, total)}
        <span class="run-footer">${phase(r.status)}<small>${esc(r.id)}${r.parent ? '<br>Из ' + esc(r.parent) : ''}</small></span>`
      return active ? `<article class="run-card current" aria-current="true">${content}</article>`
        : btn(content, 'open', '', 'run-card', r.id)
    }).join('')}</div>`
  )
}
function decision(e, details = '') {
  if (farmer) return note(esc(e.text), e.result === 'REJECTED' ? 'bad' : e.result === 'ACCEPTED' ? 'ok' : '') + details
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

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
    draft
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
    summary([
      ['Остаток кошелька', money(s.balance)],
      ['Сумма аванса', money(p.amount)],
      ['Разовый лимит', money(p.cap)],
      ['Последний день', date(+new Date(p.end) - 1000)],
    ]) +
    (free && farmer && latest[0]?.code === 'CATEGORY_LIMIT' && !pending.some(
      (t) => t.type === 'change' && t.invoice === latest[0].invoice
    ) ? refusalPath(latest[0]) : '') +
    monitorSummary() +
    warnings
      .filter(Boolean)
      .map((x) => note(x))
      .join('') +
    overviewCharts() +
    section('Лимиты по статьям', addExpenseButton('link') + action) +
    limits() +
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
    )
  )
}
function invoices() {
  const list = Object.values(s.invoices)
    .reverse()
    .filter(
      (i) =>
        (!filters.seller || i.seller === filters.seller) &&
        (!filters.cat || i.cat === filters.cat) &&
        (!filters.paid || !!paid(i.id) === (filters.paid === 'yes')) &&
        matchesQuery(i.id, name(i.seller), ...i.lines.flatMap((l) => [l.item, s.catalog[l.item]?.name])),
    )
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
    `<div class="filters">${searchFilter('Номер, товар, поставщик')}${supplier ? '' : select('Поставщик', 'seller', { '': 'Все поставщики', ...sellers() }, filters.seller)}${select('Статья', 'cat', { '': 'Все статьи', ...cats, OTHER: 'Прочее' }, filters.cat)}${select('Статус', 'paid', { '': 'Все счета', yes: 'Оплаченные', no: 'Без оплаты' }, filters.paid)}${resetFilters()}</div>` +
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
    )
  )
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
  return (
    title('Поставки') +
    registerInfo([
      ['Оплаченных счетов', all.length],
      ['Принято полностью', complete],
      ['Ожидают поставки', all.length - complete],
      ['Ожидают приёмки', wait.length],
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
      'Платёж|Поставщик|Счёт|Документы|Приёмка|>Оплачено|*',
      all
        .slice()
        .reverse()
        .map((x) => {
          const ds = docs(x.id)
          const done = delivered(x)
          const overdue = Date.parse(s.time) - Date.parse(x.time) > 30 * 86400000
          return row(
            [
              x.id,
              name(x.seller),
              esc(x.invoice),
              ds.map((d) => esc(d.id)).join(', ') || '—',
              done === x.amount
                ? status('Принято')
                : status(
                    done ? 'Недопоставка' : overdue ? 'Более 30 дней' : 'Ожидается',
                    overdue ? 'bad' : 'wait',
                  ),
              money(x.amount),
              chevron,
            ],
            'shipment',
            x.id,
          )
        }),
      '',
      'После оплаты поставщик сможет передать УПД.',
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
function journal() {
  const log = s.events.slice().reverse()
  const filtered = log.filter((e) =>
    Object.entries(filters).every(
      ([k, v]) =>
        !v ||
        (k === 'query'
          ? matchesQuery(e.id, e.invoice, e.code, e.text, kinds[e.kind], e.seller, e.title)
          : (k === 'day' ? iso(e.time).slice(0, 10) : k === 'group' ? refusalGroup(e.code) : e[k]) ===
            v),
    ),
  )
  return (
    title('Журнал', download('Выгрузить CSV', 'journal.csv')) +
    (filters.kind
      ? note(
          (filters.group ? esc(filters.group) + ' · ' : '') +
            'Заявки на оплату · ' +
            filtered.length +
            ' ' +
            link('К аналитике', 'insight', 'decisions'),
        )
      : '') +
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
      'Дата, МСК|Событие|Поставщик|Решение|Код|>Сумма|>Баланс|*',
      filtered.map((e) =>
        row(
          [
            stamp(e.time),
            '<b>' +
              kinds[e.kind] +
              '</b>' +
              '<small>' +
              esc(e.id) +
              (e.title ? ' · ' + esc(e.title) : '') +
              '</small>',
            name(e.seller),
            verdict(e),
            '<small>' + esc(e.code) + '</small>',
            e.amount ? money(e.amount) : '—',
            money(e.after),
            chevron,
          ],
          'event',
          e.n,
        ),
      ),
      '',
      'Записи не найдены. Проверьте фильтры или выполните операцию.',
    )
  )
}
function report() {
  const a = s.audit
  return (
    title(
      bank ? 'Отчёт банка' : 'Отчёт хозяйства',
      download('Отчёт HTML', 'report.html') + download('Журнал CSV', 'journal.csv'),
    ) +
    summary([
      ['Чистый расход', money(a.net)],
      ['Выдано', money(a.issued)],
      ['Возвращено банку', money(a.returned)],
      ['Расхождение', money(a.delta)],
    ]) +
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
          `<div><span>${k}</span><b>${money(v)}</b></div>` +
          (i < 4 ? '<i>' + ['−', '+', '−', '='][i] + '</i>' : ''),
      )
      .join('')}</div>` +
    registerInfo([
      ['Оплаты', a.ACCEPTED],
      ['Отказы', a.REJECTED],
      ['Повторы', a.REPLAY],
      ['Приёмки', a.deliveries],
    ]) +
    section('Статьи расходов') +
    limits() +
    section('Платежи и документы', nextLink('Поставки', 'go', 'delivery')) +
    table(
      'Оплата|Счёт|Поставщик|Документы|>Сумма|*',
      Object.values(s.paid).map((x) =>
        row(
          [
            x.id,
            esc(x.invoice),
            name(x.seller),
            docs(x.id)
              .map((d) => esc(d.id))
              .join(', ') || 'Ожидается',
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
          q + ' ' + esc(units[s.catalog[k].unit] || s.catalog[k].unit),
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
const scenarios = [
  'С начала сезона',
  'Оплата семян',
  'Поставщик без допуска',
  'Превышение лимита статьи',
  'Истечение срока и закрытие',
  'Отзыв допуска',
  'Заморозка и повторная заявка',
  'Возврат части топлива',
]
const demoIds = [
  'MAIN',
  'P001',
  'T002',
  'T014',
  'T020',
  'E-REVOKE · T006',
  'T017 · P007',
  'REFUND · R001 · R002',
]
function demo() {
  const nxt = state.next,
    e = s.step ? s.events.at(-1) : null,
    total = s.mode === 'MAIN' ? 36 : 6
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
        (nxt
          ? note(
              'Далее · ' +
                stamp(nxt.time) +
                ' · ' +
                nxt.id +
                ' · ' +
                kinds[nxt.kind] +
                (nxt.invoice ? ' · ' + name(nxt.seller) + ' · ' + esc(nxt.invoice) : '') +
                (nxt.amount ? ' · ' + money(nxt.amount) : ''),
            )
          : note('Прогон завершён · ' + states[s.status], 'ok')) +
        (e
          ? decision(e, path) +
            actions(
              btn('Подробнее', 'event', 'FileText', 'outline', e.n) +
                nextLink('Весь журнал', 'go', 'journal'),
            )
          : '')
      : '') +
    (!free
      ? `<progress class="scenario-progress" aria-label="Выполненные шаги" value="${s.step}" max="${total}"></progress>`
      : '') +
    section('Выбрать сценарий') +
    '<div class="list">'+btn('<b><span class="scenario-index">'+icon('Monitor')+'</span>Мониторинг и просрочки</b><span class="inline"><small>Отдельная копия · ГОСТ и документы</small>'+chevron+'</span>','controlDemo','','')+'</div>'+
    `<div class="list">${scenarios.map((t, i) => btn(`<b><span class="scenario-index">${i === 0 ? 'Все' : String(i).padStart(2, '0')}</span>${t}</b><span class="inline"><small>${demoIds[i]}</small>${chevron}</span>`, 'scenario', '', '', i)).join('')}</div>`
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
    table(
      'Запуск|Режим|Дата модели|Состояние|>Баланс|',
      state.runs.map((r) =>
        row([
          r.id + (r.parent ? '<small>Из ' + r.parent + '</small>' : ''),
          modes[r.mode],
          stamp(r.time),
          phase(r.status),
          money(r.balance),
          currentRun(r),
        ]),
      ),
    )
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

'use strict'
let insight = 'map',
  series = 'balance',
  increase = '0'
const sum = (values) => values.reduce((a, b) => a + b, 0)
const percentOf = (value, total) => (total ? (100 * value) / total : 0)
const ratio = (value, total) =>
  percentOf(value, total).toLocaleString('ru', { maximumFractionDigits: 1 }) + ' %'
const switcher = (labels, action, current) =>
  `<div class="switcher ${action}">${Object.entries(labels)
    .map(
      ([value, text]) =>
        `<button data-act="${action}" data-value="${esc(value)}" aria-pressed="${value === current}">${text}</button>`,
    )
    .join('')}</div>`

function movement() {
  let net = 0
  return s.events
    .filter((e) => e.postings.length && e.result === 'ACCEPTED')
    .map((e) => {
      const change = e.after - e.before
      if (['PAY', 'REFUND'].includes(e.kind)) net -= change
      return { ...e, change, net, balance: e.after }
    })
}
function plot(points, key, compact = false) {
  if (!points.length) return empty('График появится после выдачи аванса')
  const max = Math.max(p.amount, ...points.map((e) => e[key]), 1)
  const lastIndex = points.length - 1
  const x = (i) => (lastIndex ? (100 * i) / lastIndex : 0)
  const y = (e) => 100 - percentOf(e[key], max)
  const ticks = compact ? [1, 0.5, 0] : [1, 0.75, 0.5, 0.25, 0]
  const label = (e) => date(e.time, { day: 'numeric', month: 'short' })
  const path = points.map((e, i) => (i ? `H${x(i)} V${y(e)}` : `M0 ${y(e)}`)).join(' ')
  const axis = ticks
    .map(
      (n) =>
        `<div class="tick" style="top:${100 * (1 - n)}%"><span>${money(Math.round(max * n))}</span></div>`,
    )
    .join('')
  const marks = points
    .map((e, i) => {
      const info = `${stamp(e.time)} · ${kinds[e.kind]} · ${money(e[key])}`
      return `<button class="mark" style="left:${x(i)}%;top:${y(e)}%;--offset:${x(i) < 33 ? -5 : x(i) > 66 ? -95 : -50}%" aria-label="${info}. Открыть запись ${esc(e.id)}" data-act="event" data-value="${e.n}"><span>${label(e)}, ${hm(e.time)} · ${kinds[e.kind]}<b>${money(e[key])}</b></span></button>`
    })
    .join('')
  const short =
    points.length > 4 && lastIndex % 2 === 0 && label(points[0]) !== label(points[lastIndex / 2])
      ? label(points[lastIndex / 2])
      : ''
  return `<div class="plot ${compact ? 'mini' : ''}" role="group" aria-label="${key === 'net' ? 'Чистый расход' : 'Остаток'} после каждой проводки"><div class="gridlines">
 ${axis}<svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="${path}" vector-effect="non-scaling-stroke"/></svg>${marks}</div>
 <div class="x-axis"><span>${label(points[0])}</span><span>${short}</span><span>${lastIndex && label(points[0]) !== label(points[lastIndex]) ? label(points[lastIndex]) : ''}</span></div></div>`
}
const applications = () => s.events.filter((e) => e.kind === 'PAY')
function decisions(payments) {
  if (!payments.length) return empty('Заявок на оплату пока нет')
  const groups = Object.keys(results)
    .map((key) => ({ key, count: payments.filter((e) => e.result === key).length }))
    .filter((g) => g.count)
  const legend = groups
    .map(({ key, count }) =>
      btn(
        `<span class="swatch ${key}"></span><span>${key === 'ACCEPTED' ? 'Оплачено' : results[key]}</span><b>${count}</b><span>${ratio(count, payments.length)}</span>`,
        'trace',
        '',
        'metric',
        JSON.stringify({ kind: 'PAY', result: key }),
      ),
    )
    .join('')
  return `<div class="composition" aria-hidden="true">${groups.map(({ key, count }) => `<i class="${key}" style="flex:${count}"></i>`).join('')}</div>${legend}`
}
function overviewCharts() {
  if (!s.events.some((e) => e.postings.length)) return ''
  const payments = applications()
  return `<div class="overview-charts"><div>${section('Остаток по проводкам', nextLink('Аналитика', 'insight', 'flow'))}${plot(movement(), 'balance', true)}</div><div>${section('Заявки на оплату · ' + payments.length, nextLink('Разбор', 'insight', 'decisions'))}${decisions(payments)}</div></div>`
}
function flow() {
  const points = movement()
  return (
    section(
      'Движение по проводкам',
      switcher({ balance: 'Остаток', net: 'Чистый расход' }, 'series', series),
    ) +
    plot(points, series) +
    (points.length
      ? '<small>Один шаг по горизонтали — одна проводка. Выберите точку, чтобы открыть запись журнала.</small>'
      : '') +
    section('Проводки · ' + points.length, download('Журнал CSV', 'journal.csv')) +
    table(
      'Дата, МСК|Операция|Контрагент|>Движение|>Остаток|>Чистый расход|*',
      points
        .reverse()
        .map((e) =>
          row(
            [
              stamp(e.time),
              kinds[e.kind] + '<small>' + esc(e.id) + '</small>',
              e.seller ? name(e.seller) : 'Банк',
              (e.change > 0 ? '+' : '') + money(e.change),
              '<b>' + money(e.after) + '</b>',
              money(e.net),
              chevron,
            ],
            'event',
            e.n,
          ),
        ),
      '',
      'Денежных операций пока нет',
    )
  )
}
function ranking(items, total, moneyMode = false) {
  if (!items.length) return empty(moneyMode ? 'Оплат пока нет' : 'Отказов пока нет')
  return items
    .sort((a, b) => b.amount - a.amount)
    .map((x) =>
      btn(
        `<span>${x.title}</span><b>${moneyMode ? money(x.amount) : x.amount}</b><span class="ranking-track"><i style="width:${percentOf(x.amount, total)}%"></i></span><small>${ratio(x.amount, total)}</small>`,
        'trace',
        '',
        'ranking',
        JSON.stringify(x.filters),
      ),
    )
    .join('')
}
const refusalCategories = {
  'Документы и сумма счёта': [
    'DOC_MISSING',
    'DOC_SELLER_MISMATCH',
    'INVOICE_MISMATCH',
    'DOC_UNIT_MISMATCH',
    'AMOUNT_MISMATCH',
  ],
  'Состав закупки': [
    'MIXED_INVOICE',
    'ITEM_NOT_ELIGIBLE',
    'ITEM_CATEGORY_MISMATCH',
    'CATEGORY_NOT_ALLOWED',
  ],
  'Допуск и реквизиты': [
    'SUPPLIER_REVOKED',
    'SUPPLIER_NOT_ALLOWED',
    'RECIPIENT_MISMATCH',
    'SUPPLIER_CATEGORY_NOT_ALLOWED',
  ],
  'Срок и заморозка': ['EXPIRED', 'FROZEN', 'BEFORE_START'],
  'Лимиты и остаток': ['SINGLE_LIMIT', 'CATEGORY_LIMIT', 'INSUFFICIENT_BALANCE'],
  'Повторная оплата и ключ': ['DOC_ALREADY_PAID', 'ID_CONFLICT'],
}
function refusalGroup(code) {
  return (
    Object.keys(refusalCategories).find((k) => refusalCategories[k].includes(code)) || 'Другие причины'
  )
}
function decisionAnalysis() {
  const payments = applications()
  const rejected = payments.filter((e) => e.result === 'REJECTED')
  const causes = new Map(),
    sellers = new Map()
  for (const e of rejected) {
    const group = refusalGroup(e.code)
    if (!causes.has(group))
      causes.set(group, { title: group, amount: 0, filters: { kind: 'PAY', group, result: 'REJECTED' } })
    causes.get(group).amount++
  }
  for (const e of movement().filter((e) => ['PAY', 'REFUND'].includes(e.kind))) {
    if (!sellers.has(e.seller))
      sellers.set(e.seller, { title: name(e.seller), amount: 0, filters: { seller: e.seller } })
    sellers.get(e.seller).amount -= e.change
  }
  return `<div class="decision-grid"><div>${section('Заявки на оплату · ' + payments.length)}${decisions(payments)}
 ${section('Расход по поставщикам')}<small>Доли в чистом расходе с учётом возвратов. Выберите поставщика для просмотра его истории.</small>${ranking([...sellers.values()], s.audit.net, true)}</div>
 <div>${section('Причины отказов · ' + rejected.length)}<small>Доля от всех отказов в оплате. Выберите группу, чтобы проверить каждый случай в журнале.</small>${ranking([...causes.values()], rejected.length)}</div></div>`
}
function pricing() {
  const { rows, estimates } = state.basket
  const { total, amounts, lines } = estimates[increase]
  const maximum = Math.max(...Object.values(amounts), ...Object.values(p.limits), 1)
  const shortfall = sum(Object.keys(cats).map((k) => Math.max(0, amounts[k] - p.limits[k])))
  const gap = p.amount - total
  const prices = rows.map((r, i) => {
    const item = s.catalog[r.item],
      ref = r.reference
    return row([
      esc(item.name),
      esc(item.plan) + ' ' + units[item.unit],
      money(ref),
      money(item.price),
      money(lines[i].price),
      '<b>' + money(lines[i].cost) + '</b>',
    ])
  })
  return (
    section(
      'Рост цен к смете',
      switcher(
        Object.fromEntries(Object.keys(estimates).map((v) => [v, (+v ? '+' : '') + v + ' %'])),
        'increase',
        increase,
      ),
    ) +
    summary([
      ['Стоимость закупок', money(total)],
      ['Сверх сметы', money(total - estimates['0'].total)],
      [gap < 0 ? 'Не хватает аванса' : 'Запас аванса', money(Math.abs(gap))],
      ['Дефицит по статьям', money(shortfall)],
    ]) +
    section(
      'Потребность и лимиты',
      '<span class="key-color">Потребность</span><span class="key-color limit">Лимит</span>',
    ) +
    Object.keys(cats)
      .map((k) => {
        const room = p.limits[k] - amounts[k]
        return btn(
          `<b>${catLabel(k)}</b><span class="twin-track"><i style="width:${percentOf(amounts[k], maximum)}%"></i><i style="width:${percentOf(p.limits[k], maximum)}%"></i></span><span>${money(amounts[k])}<small>из ${money(p.limits[k])}</small></span><span class="${room < 0 ? 'shortfall' : ''}">${room < 0 ? 'Не хватает' : 'Запас'} <b>${money(Math.abs(room))}</b></span>`,
          'category',
          '',
          'twin',
          k,
        )
      })
      .join('') +
    '<small class="explain">Модель для полного объёма сезона по текущим лимитам. Свободные средства одной статьи не покрывают превышение другой автоматически. Договор и проводки не меняются.</small>' +
    section('Расчёт по позициям') +
    table('Товар|>Объём|>Ориентир 2026|>Смета за ед.|>Цена в модели|>Стоимость', prices, 'prices') +
    `<details class="sources"><summary>Источники и сопоставимость цен</summary><p>Цены 2026 года приведены для сравнения. Для весны 2027 года нужны предложения на конкретную партию с учётом доставки, НДС и даты. В модели меняется цена сметы, округлённая до копейки.</p>${table(
      'Позиция|Публикация|Базис|Период|>Цена',
      rows.map((r) =>
        row([
          esc(r.item),
          esc(r.source),
          esc(r.region),
          esc(r.period || 'Текущая смета'),
          money(r.reference),
        ]),
      ),
    )}</details>`
  )
}
const insightNames = {
  map: 'Карта расходов',
  flow: 'Движение средств',
  decisions: 'Решения',
  prices: 'Цены и смета',
}
function analytics() {
  if (insight === 'map') return expenseMap()
  return (
    title(
      'Аналитика',
      insight === 'prices'
        ? addExpenseButton() + nextLink('К смете', 'go', 'terms')
        : nextLink('К отчёту', 'go', 'report'),
    ) +
    switcher({ ...insightNames, map: 'Карта' }, 'insight', insight) +
    (insight === 'flow' ? flow() : insight === 'decisions' ? decisionAnalysis() : pricing())
  )
}

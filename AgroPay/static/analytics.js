'use strict'
let insight = 'map',
  series = 'balance',
  flowPeriod = 'season',
  increase = '0'
const sum = (values) => values.reduce((a, b) => a + b, 0)
const percentOf = (value, total) => (total ? (100 * value) / total : 0)
const ratio = (value, total) =>
  value > 0 && value < total && percentOf(value, total) >= 99.95
    ? (percentOf(value, total) >= 99.995 ? '&gt; 99,99 %' :
        percentOf(value, total).toLocaleString('ru', { maximumFractionDigits: 2 }) + ' %')
    : percentOf(value, total).toLocaleString('ru', { maximumFractionDigits: 1 }) + ' %'
const switcher = (labels, action, current) =>
  `<div class="switcher ${action}">${Object.entries(labels)
    .map(
      ([value, text]) =>
        `<button data-act="${action}" data-value="${esc(value)}" aria-pressed="${value === current}">${action === 'insight' ? icon(insightIcons[value]) : ''}${text}</button>`,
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
  // Balances change only when a posting is made. Keep the stroke and its fill on the same steps.
  const path = points.map((e, i) => (i ? `H${x(i)} V${y(e)}` : `M0 ${y(e)}`)).join(' ')
  const shade = 'area-' + key
  const axis = ticks
    .map(
      (n) =>
        `<div class="tick" style="top:${100 * (1 - n)}%"><span>${money(Math.round(max * n))}</span></div>`,
    )
    .join('')
  const marks = points
    .map((e, i) => {
      const info = `${stamp(e.time)} · ${kinds[e.kind]} · ${money(e[key])}`
      return `<button class="mark" style="--x:${x(i)};--y:${y(e)}" aria-label="${info}. Открыть запись ${esc(e.id)}" data-act="event" data-value="${e.n}">
        <span>${label(e)}, ${hm(e.time)}<b>${money(e[key])}</b>${kinds[e.kind]} · ${esc(e.id)}</span>
      </button>`
    })
    .join('')
  const short =
    points.length > 4 && lastIndex % 2 === 0 && label(points[0]) !== label(points[lastIndex / 2])
      ? label(points[lastIndex / 2])
      : ''
  return `<div class="plot ${compact ? 'mini' : ''}" role="group" aria-label="${key === 'net' ? 'Чистый расход' : 'Остаток'} после каждой проводки"><div class="gridlines">
 ${axis}<svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
   <defs><linearGradient id="${shade}" x2="0" y2="1">
     <stop stop-color="#31be92" stop-opacity=".31"/><stop offset="1" stop-color="#31be92" stop-opacity=".035"/>
   </linearGradient></defs>
   <path d="${path} V100 H0 Z" fill="url(#${shade})" stroke="none"/>
   <path d="${path}" vector-effect="non-scaling-stroke"/>
 </svg>${marks}</div>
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
  // Compute the running totals over the whole stream before selecting the visible dates.
  const start = periodStart(flowPeriod, localDay(s.time))
  const points = movement().filter((e) => localDay(e.time) >= start)
  return (
    panel(
      section(
        'Движение по проводкам',
        switcher({ balance: 'Остаток', net: 'Чистый расход' }, 'series', series),
      ) +
      periodTabs('flowPeriod', flowPeriod) +
      (points.length || flowPeriod === 'season'
        ? plot(points, series)
        : empty('За выбранный период проводок нет')) +
      (points.length
        ? '<small>Один шаг по горизонтали — одна проводка. Выберите точку, чтобы открыть запись журнала.</small>'
        : ''), 'cash-chart',
    ) +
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
      'За выбранный период проводок нет',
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
    quotePanel() +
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
    panel(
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
      '<small class="explain">Модель для полного объёма сезона по текущим лимитам. Свободные средства одной статьи не покрывают превышение другой автоматически. Договор и проводки не меняются.</small>', 'price-chart',
    ) +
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
const insightIcons = { map: 'Calendar', flow: 'Trend', decisions: 'Decisions', prices: 'Budget' }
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

let quoteRun, quoteDemo = false
document.addEventListener('change', (event) => {
  if (!event.target.matches('#quote-mode')) return
  quoteDemo = event.target.value === 'example'
  document.querySelector('.quote-panel').outerHTML = quotePanel()
  document.querySelector('#quote-mode').focus({ preventScroll: true })
})

function quotePanel() {
  if (quoteRun !== s.id) {
    quoteRun = s.id
    quoteDemo = false
  }
  const basket = state.basket
  const data = quoteDemo ? basket.example : basket.quotes
  // Only fictional quotes follow the example season. Never move real offers.
  const shift = quoteDemo ? (s.live_origin?.days || 0) * DAY_MS : 0
  const rows = shift ? data.rows.map(q => q.error ? q : {
    ...q, start: dayKey(Date.parse(q.start) + shift), end: dayKey(Date.parse(q.end) + shift),
  }) : data.rows
  const today = iso(s.time).slice(0, 10)
  const groups = [], errors = []
  for (const q of rows) {
    if (q.error) errors.push('Строка ' + q.line + ' · условия несопоставимы — ' + esc(q.error))
  }
  let covered = 0
  basket.rows.forEach(({ item }, i) => {
    const offers = rows.filter((q) => !q.error && q.item === item)
    if (!offers.length) return
    const active = (q) => today >= q.start && today <= q.end
    const eligible = offers.filter((q) => active(q) && (quoteDemo || q.checked))
    const mixed = new Set(eligible.map((q) => q.vat)).size > 1
    const valid = mixed ? [] : eligible.sort((a, b) => a.total - b.total)
    if (valid.length) covered++
    const product = s.catalog[item], cat = product.cat
    const base = basket.estimates['0'], plan = base.lines[i].cost
    const [best, next] = valid
    let verdict = 'Нет подходящих предложений'
    if (mixed) verdict = 'Условия несопоставимы — разные ставки НДС'
    else if (best) {
      verdict = (quoteDemo ? 'Учебный расчёт' : 'По проверенным документам') + ' · '
      verdict += next?.total === best.total ? 'Равная стоимость' :
        (next ? 'Выгоднее ' : 'Подходит только ') + esc(best.alias)
      verdict += ' · ' + money(best.total)
      if (next && next.total > best.total)
        verdict += ' · экономия относительно ' + esc(next.alias) + ' с доставкой ' + money(next.total - best.total)
    }
    const available = s.hold ? 0 : s.available[cat]
    const shortage = best ? best.total - available : 0
    const warning = shortage > 0
      ? '<p class="shortfall">Для всей партии сейчас не хватает ' + money(shortage) + '</p>'
      : ''
    const lines = offers.map((q) => {
      const delta = q.total - plan
      const room = p.limits[cat] - base.amounts[cat] - delta
      const status = today < q.start ? 'Ещё не действует' : today > q.end ? 'Истекло' : 'Действует'
      const proof = quoteDemo ? 'Учебный пример' : !q.source ? 'Нет документа' :
        q.checked ? 'Проверено человеком' : 'Ждёт проверки'
      return row([
        '<b>' + esc(q.alias) + '</b><small>' + status + ' до ' + esc(q.end) + '</small>' + '<span>' + esc(proof) + '</span>',
        money(q.price), money(q.delivery), '<b>' + money(q.total) + '</b>',
        money(q.unitCost), (delta > 0 ? '+' : '') + money(delta),
        '<span class="' + (room < 0 ? 'shortfall' : '') + '">' +
          (room < 0 ? 'Дефицит ' : 'Запас ') + money(Math.abs(room)) + '</span>',
      ])
    })
    const details = offers.map((q) =>
      '<p><b>' + esc(q.alias) + '</b> · строка ' + q.line + ' · ' +
      esc(q.source || 'нет документа') + ' · ' + esc(q.start) + ' — ' + esc(q.end) +
      ' · минимум ' + esc(q.minimum) + ' ' + esc(units[product.unit]) +
      ' · НДС ' + esc(q.vat) + ' включён<br>' + money(q.price) + ' × ' + esc(product.plan) +
      ' + ' + money(q.delivery) + ' = <b>' + money(q.total) + '</b></p>').join('')
    groups.push(`<h3>${esc(product.name)} · ${esc(product.plan)} ${esc(units[product.unit])}</h3>
      <p>План ${money(product.price)} за ед. · ${money(plan)} за партию · ${catLabel(cat)} · остаток статьи ${money(p.limits[cat] - s.spent[cat])} · доступно сейчас ${money(available)}</p>
      <strong>${verdict}</strong>${warning}
      ${table('Вариант|>За ед.|>Доставка|>Вся партия|>С доставкой / ед.|>К плану|>Статья за сезон', lines)}
      <details><summary>Расчёт и источники</summary>
      Татарстан, Лаишевский район, до хозяйства. Срок включительно. ${details}
      Лимит ${money(p.limits[cat])} минус остальные позиции статьи по плану
      (${money(base.amounts[cat] - plan)}) и стоимость партии. Рост цен ниже сюда не входит.</details>`)
  })
  return `<section class="quote-panel">
    ${section('Предложения с доставкой', '<select aria-label="Источник предложений" id="quote-mode">' +
      options({ quotes: 'Реальные данные', example: 'Учебный пример' }, quoteDemo ? 'example' : 'quotes') + '</select>')}
    <div aria-live="polite">${quoteDemo ? 'Учебные данные без подтверждения' : 'Реальные данные'} ·
    покрытие ${covered} из ${basket.rows.length} позиций. Сравнение не меняет договор и не запускает оплату.
    ${data.error ? '<p class="shortfall">' + esc(data.error) + '</p>' : ''}
    ${errors.map((message) => '<p class="shortfall">' + message + '</p>').join('')}
    ${groups.join('') || '<p>Нет подтверждённых предложений. Заполните шаблон CSV по инструкции «Цены и смета» и перезапустите сервер.</p>'}
    </div></section>`
}

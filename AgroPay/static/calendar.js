'use strict'
// Days are UTC midnights representing Moscow calendar dates, independent of device time zone.
const DAY_MS = 86400000
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10)
const localDay = (x) => Date.parse(iso(x).slice(0, 10))
const monthStart = (day) => Date.parse(dayKey(day).slice(0, 7) + '-01')
const nextMonth = (day) => monthStart(monthStart(day) + 32 * DAY_MS)
const dayNumber = (day) => new Date(day).getUTCDate()
const monday = (day) => day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS
const shortDate = (t) => date(t, { day: 'numeric', month: 'long' })
const monthName = (t) => date(t, { month: 'long' })
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1)
const calCount = (n, one, few, many) =>
  n +
  ' ' +
  (n % 100 >= 11 && n % 100 <= 14 ? many : n % 10 === 1 ? one : n % 10 >= 2 && n % 10 <= 4 ? few : many)
const periods = { season: 'С начала сезона', month: 'С начала месяца', week: 'Последние 7 дней' }
const periodTabs = (action, selected) => filterTabs(action, 'Период графика', selected, [
  ['season', 'Сезон'], ['month', 'Месяц'], ['week', '7 дней'],
])
const periodStart = (period, end) =>
  period === 'month' ? monthStart(end) : period === 'week' ? end - 6 * DAY_MS : -Infinity
let cal
function resetCalendar() {
  cal = { period: 'season', day: null, entry: null }
  flowPeriod = 'season'
}
function focusPayment(e) {
  cal.day = localDay(e.time)
  cal.entry = e.n
}
function closeMapMenus(restore = false) {
  document.querySelectorAll('.map-menu[open]').forEach((menu) => {
    menu.open = false
    if (restore) menu.querySelector('summary').focus()
  })
}
function mapMenu(label, cl, choices, action, value, caption) {
  const items = Object.entries(choices)
    .map(
      ([v, t]) =>
        `<button data-act="${action}" data-value="${v}" aria-pressed="${value === v}">${action === 'insight' ? icon(insightIcons[v]) : ''}${t}${value === v ? icon('Check') : ''}</button>`,
    )
    .join('')
  return `<details name="map-menu" class="map-menu ${cl}"><summary title="${caption}" aria-label="${caption}">${label}${icon('ChevronDown')}</summary><div>${items}</div></details>`
}
// Only the original, posted purchase or refund affects totals. A late refund may
// go straight to the bank, so derive it from the category ledger, not wallet delta.
function charge(e) {
  if (e.result !== 'ACCEPTED' || !e.postings.length) return 0
  return e.spent[e.cat] - e.spent_before[e.cat]
}
function breakdown(entries) {
  const amounts = Object.fromEntries(Object.keys(cats).map((k) => [k, 0]))
  let count = 0,
    paid = 0,
    refund = 0,
    rejected = 0
  for (const e of entries) {
    if (e.result === 'REJECTED') rejected++
    const value = charge(e)
    if (value > 0) {
      amounts[e.cat] += value
      count++
      paid += value
    } else refund -= value
  }
  return { amounts, count, paid, refund, net: paid - refund, rejected }
}
function calendarModel() {
  const end = localDay(s.time)
  const events = s.events.filter((e) => e.kind === 'PAY' || e.kind === 'REFUND')
  const first = Math.min(localDay(p.start), end, events.length ? localDay(events[0].time) : end)
  const start = Math.max(first, periodStart(cal.period, end))
  const days = new Map(),
    rows = []
  for (const e of events) {
    const day = localDay(e.time)
    if (day < start || day > end) continue
    if (!days.has(day)) days.set(day, [])
    days.get(day).push(e)
    rows.push(e)
  }
  if (cal.day === null || cal.day < start || cal.day > end) {
    const lastMonth = rows.length ? monthStart(localDay(rows.at(-1).time)) : null
    const latest = rows.filter((e) => localDay(e.time) >= lastMonth)
    const focus =
      latest.findLast((e) => e.kind === 'REFUND' && charge(e) < 0) ||
      latest.findLast((e) => e.code === 'CATEGORY_LIMIT') ||
      latest.at(-1)
    if (focus) focusPayment(focus)
    else {
      cal.day = end
      cal.entry = null
    }
  }
  const month = monthStart(cal.day)
  const monthRows = rows.filter((e) => monthStart(localDay(e.time)) === month)
  const dayRows = days.get(cal.day) || []
  const current = dayRows.find((e) => e.n === cal.entry) || dayRows.at(-1)
  return { start, end, days, rows, month, monthRows, dayRows, current }
}
function selectCalendar(action, v) {
  let focus
  if (action === 'calPeriod' || action === 'mapPeriod') {
    cal.period = v
    cal.day = null
    focus = action === 'mapPeriod' ? '[data-act=mapPeriod][aria-pressed=true]' : '.map-period summary'
  } else if (action === 'calEntry') {
    focusPayment(s.events[Number(v) - 1])
    focus = '.cal-entry[aria-pressed=true]'
  } else {
    cal.day = Date.parse(v)
    cal.entry = null
    if (action === 'calWeek') {
      const events = calendarModel().dayRows
      const payment = events.find((e) => charge(e) > 0)
      if (payment) focusPayment(payment)
    }
    focus = '.cal-day[aria-pressed=true]'
    if (action === 'month') {
      const { monthRows } = calendarModel()
      if (monthRows.length) focusPayment(monthRows.at(-1))
      focus = '.month-controls button:not(:disabled)'
    }
    if (action === 'calWeek') focus = '.cal-week[aria-pressed=true]'
  }
  render()
  $(focus)?.focus({ preventScroll: true })
  if (action === 'calWeek') {
    $('.cal-month').scrollIntoView({ block: 'nearest' })
    if (matchMedia('(max-width:690px)').matches) $('.cal-details').scrollIntoView({ block: 'nearest' })
  } else if (['calDay', 'calEntry'].includes(action))
    $('.cal-details').scrollIntoView({ block: 'nearest' })
}
function expenseRing(model) {
  const { amounts, count, paid, refund } = breakdown(model.rows)
  const order = Object.keys(cats).sort((a, b) => amounts[b] - amounts[a])
  const slices = order.filter((k) => amounts[k])
  let offset = 0
  const ring = slices
    .map((k) => {
      const length = percentOf(amounts[k], paid)
      const gap = slices.length > 1 ? Math.min(0.34, length / 4) : 0
      const sector = `<circle class="cat-${k}" data-slice="${k}" cx="120" cy="120" r="104" pathLength="100" style="--start:${offset};--share:${length}" stroke-dasharray="${length - gap} ${100 - length + gap}" stroke-dashoffset="${-offset}"/>`
      offset += length
      return sector
    })
    .join('')
  const legend = order
    .map((k) =>
      btn(
        `<i class="cat-${k}"></i><span>${cats[k]}</span><b>${money(amounts[k])}</b><span>${ratio(amounts[k], paid)}</span>`,
        'calCategory',
        '',
        'cal-category',
        k,
      ),
    )
    .join('')
  return `<section class="cal-structure"><div class="cal-head"><h2>Структура расхода</h2><span>${calCount(count, 'оплата', 'оплаты', 'оплат')}</span></div>
  ${periodTabs('mapPeriod', cal.period)}
  <div class="cal-donut"><svg viewBox="0 0 240 240" aria-hidden="true">${ring || '<circle cx="120" cy="120" r="104" stroke="var(--line)"/>'}</svg>
  <div><span>${refund ? 'Сумма оплат' : !count ? 'Нет оплат' : cal.period === 'season' ? 'За сезон' : 'За период'}</span><strong>${money(paid)}</strong></div></div>
  <div class="cal-legend">${legend}</div>
  ${refund ? `<div class="cal-refund">Возвраты ${money(refund)} · Чистый расход ${money(paid - refund)}</div>` : ''}</section>`
}
// Each interactive sector has a matching keyboard-accessible button in the legend.
function highlightCategory(key) {
  const ring = $('.cal-donut')
  if (!ring) return
  const legend = [...document.querySelectorAll('.cal-category')].find((el) => el.dataset.value === key)
  for (const circle of ring.querySelectorAll('[data-slice]')) {
    circle.classList.toggle('dimmed', !!legend && circle.dataset.slice !== key)
  }
  ring.querySelector('.slice-tip')?.remove()
  if (legend) {
    const amount = legend.querySelector('b').textContent
    ring.insertAdjacentHTML('beforeend',
      `<div class="slice-tip"><span>${esc(cats[key])}</span><strong>${esc(amount)}</strong></div>`)
  }
}
function showWeekTip(panel, week) {
  panel.append(week.querySelector('template').content.cloneNode(true))
  const tip = panel.querySelector('.week-tip')
  const box = panel.getBoundingClientRect()
  const bar = week.getBoundingClientRect()
  const amount = week.querySelector('.week-stack b').getBoundingClientRect()
  const left = bar.left - box.left + (bar.width - tip.offsetWidth) / 2
  const above = amount.top - tip.offsetHeight - 10
  const top = above < 5 ? bar.bottom + 8 : above
  tip.style.left = Math.max(8, Math.min(left, box.width - tip.offsetWidth - 10)) + 'px'
  tip.style.top = top - box.top + 'px'
}
function chartHint(event) {
  const target = event.target.closest('[data-slice], .cal-category, .cal-week')
  if (!target || target.contains(event.relatedTarget)) return
  const show = event.type === 'pointerover' || event.type === 'focusin'
  if (target.matches('.cal-week')) {
    const panel = target.closest('.cal-weekly')
    panel.querySelector('.week-tip')?.remove()
    if (show) showWeekTip(panel, target)
  } else highlightCategory(show ? target.dataset.slice || target.dataset.value : null)
}
for (const type of ['pointerover', 'pointerout', 'focusin', 'focusout'])
  document.addEventListener(type, chartHint)
function mapCategory(k) {
  const entries = calendarModel().rows.filter((e) => e.cat === k && charge(e))
  const { paid, refund, net } = breakdown(entries)
  modal(
    cats[k],
    facts([
      ['Оплачено за период', money(paid)],
      ['Возвраты за период', money(refund)],
      ['Чистый расход', money(net)],
    ]) +
      table(
        'Дата|Заявка|>Сумма|*',
        entries.map((e) =>
          row([stamp(e.time), esc(e.invoice || e.ref || e.id), money(charge(e)), chevron], 'event', e.n),
        ),
        '',
        'За этот период движений по статье нет.',
      ) +
      nextLink('Лимиты и поставки за сезон', 'category', k),
  )
}
const dayStatus = (e) =>
  e.result === 'REJECTED'
    ? 'Отказ'
    : e.result === 'ACCEPTED'
      ? e.kind === 'PAY'
        ? 'Оплачено'
        : 'Возврат'
      : results[e.result]
function calCell(day, model) {
  const { month, start, end, days } = model
  const entries = days.get(day) || []
  const head = `<span class="date-num">${dayNumber(day)}</span>`
  if (monthStart(day) !== month || day < start || day > end)
    return `<div class="cal-day outside">${head}</div>`
  const today = day === end
  let body = '',
    description = 'Операций нет'
  if (entries.length) {
    const { paid, refund, amounts } = breakdown(entries)
    const last = entries.at(-1)
    const markers = Object.keys(amounts)
      .filter((k) => amounts[k])
      .map((k) => `<i class="cat-${k}"></i>`)
      .join('')
    const amount = paid || refund || last.amount
    const label = refund && !paid ? 'Возврат' : paid ? '' : dayStatus(last)
    const declined = !paid && !refund && last.result === 'REJECTED'
    const text = (!paid && refund ? '+' : '') + money(amount)
    description = entries.map((e) => dayStatus(e) + ' ' + money(e.amount)).join(', ')
    body = `<span class="day-mark ${declined ? 'declined' : ''}">${markers}${label}</span>
      <b class="day-amount ${declined ? 'declined' : ''} ${text.length > 10 ? 'long-sum' : ''}">${text}</b>`
  }
  const extras =
    entries.length > 1
      ? `<span class="day-multiple">×${entries.length}</span>`
      : today
        ? '<span class="today-label">Сегодня</span>'
        : ''
  return `<button class="cal-day" data-act="calDay" data-value="${dayKey(day)}" aria-label="${shortDate(day)}. ${description}" title="${description}" aria-pressed="${day === cal.day}" ${today ? 'aria-current="date"' : ''}>${head}${extras}${body}</button>`
}
function monthGrid(model) {
  const { month, start, end, monthRows } = model
  const { net, rejected, refund } = breakdown(cal.period === 'week' ? model.rows : monthRows)
  const after = nextMonth(month),
    before = month - DAY_MS
  const first = monday(month),
    last = monday(after - DAY_MS) + 6 * DAY_MS
  const cells = []
  for (let t = first; t <= last; t += DAY_MS) cells.push(calCell(t, model))
  const arrow = (t, label, ico) =>
    `<button type="button" aria-label="${label}" title="${label}" data-act="month" data-value="${dayKey(t)}" ${t < start || t > end ? 'disabled' : ''}>${icon(ico)}</button>`
  const week = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((t) => `<span>${t}</span>`).join('')
  const description =
    cal.period === 'week'
      ? 'За период'
      : (refund ? 'Чистый расход' : 'Расход') + ' за ' + monthName(month)
  return `<section class="cal-month">
    <div class="cal-head"><div class="month-controls"><h2 aria-live="polite">${capital(monthName(month))} ${new Date(month).getUTCFullYear()}</h2>${arrow(before, 'Предыдущий месяц', 'ArrowLeft')}${arrow(after, 'Следующий месяц', 'ArrowRight')}</div>
    <div class="month-meta"><span>${description}</span><b>${money(net)}</b><span class="${rejected ? 'has-reject' : ''}">${calCount(rejected, 'отказ', 'отказа', 'отказов')}</span></div></div>
    <div class="month-grid" style="--rows:${cells.length / 7}">${week}${cells.join('')}</div>
  </section>`
}
function weeklyPlot({ start, end, rows }) {
  const label = (day) =>
    dayNumber(day) + ' ' + date(day, { month: 'short' }).replace('.', '').slice(0, 3).toLowerCase()
  // Keep a five-week window centred on the selected day. Older and later
  // weeks are reached from the calendar or the arrows above the bars.
  const weeks = [],
    week = DAY_MS * 7
  const first = Math.max(monday(start), Math.min(monday(cal.day) - 2 * week, monday(end) - 4 * week))
  for (let d = first; d <= end && weeks.length < 5; d += week) {
    const from = Math.max(start, d),
      to = Math.min(end, d + 6 * DAY_MS)
    const entries = rows.filter((e) => monday(localDay(e.time)) === d)
    const totals = breakdown(entries)
    const target = entries.find((e) => charge(e) > 0) || entries[0]
    const range =
      from === to
        ? label(from)
        : (monthStart(from) === monthStart(to) ? dayNumber(from) + '–' : label(from) + ' – ') + label(to)
    weeks.push({
      ...totals,
      range,
      selected: cal.day >= from && cal.day <= to,
      target: target ? localDay(target.time) : from,
    })
  }
  const peak = Math.max(...weeks.map((w) => w.paid), 1)
  const bars = weeks
    .map((w, index) => {
      const parts = Object.keys(cats).filter((k) => w.amounts[k])
      const detail = parts.map((k) => cats[k] + ' ' + money(w.amounts[k])).join(', ')
      const amounts = parts.map((k) =>
        `<span><i class="cat-${k}"></i>${esc(cats[k])}<b>${money(w.amounts[k])}</b></span>`
      ).join('')
      const stack = parts
        .map(
          (k) =>
            `<i class="cat-${k}" style="--length:${percentOf(w.amounts[k], peak)}%;height:var(--length)"></i>`,
        )
        .join('')
      return `<button class="cal-week" data-act="calWeek" data-value="${dayKey(w.target)}" aria-label="${esc(w.range + ', ' + money(w.paid) + '. ' + (detail || 'Нет оплат'))}" aria-pressed="${w.selected}">
       <span class="week-stack" style="--index:${index}">${stack}<b>${money(w.paid)}</b></span>
       <span class="week-label">${w.range}</span>
       <template><span class="week-tip" role="tooltip"><strong>${w.range} · ${money(w.paid)}</strong>${amounts || 'Нет оплат'}</span></template>
      </button>`
    })
    .join('')
  const prev =
    first > monday(start)
      ? `<button data-act="calWeek" data-value="${dayKey(Math.max(start, first - week))}" aria-label="Предыдущие недели">${icon('ArrowLeft')}</button>`
      : ''
  const next =
    first + 5 * week <= end
      ? `<button data-act="calWeek" data-value="${dayKey(first + 5 * week)}" aria-label="Следующие недели">${icon('ArrowRight')}</button>`
      : ''
  return `<section class="cal-weekly"><div class="cal-head"><h2>Расход по неделям</h2><span class="week-actions">Только оплаты${prev}${next}</span></div>
  <div class="week-scroll"><div class="week-bars" style="--weeks:${weeks.length}">${bars}</div></div></section>`
}
function paidDetails(e) {
  const items = e.document?.lines || []
  const prices = items
    .map((line) => {
      const [whole, fraction] = String(line.qty).split('.')
      const qty = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (fraction ? ',' + fraction : '')
      return `<span>${esc(qty)} ${esc(units[line.unit] || line.unit)} × ${money(line.price)}</span>`
    })
    .join('')
  return `<div class="paid-amount"><strong>${money(e.amount)}</strong><div>${prices}</div></div>
   <div class="paid-balance"><div>Остаток после оплаты<b>${money(e.after)}</b></div>${nextLink('Квитанция', 'event', e.n)}</div>`
}
function calDetails({ current: e, dayRows }) {
  const day = shortDate(cal.day)
  if (!e)
    return `<section class="cal-details" aria-live="polite"><h2>${day}</h2>${empty('В этот день заявок и возвратов нет')}</section>`
  const label = dayStatus(e)
  const items =
    dayRows.length > 1
      ? `<div class="cal-entries">${dayRows.map((r) => `<button class="cal-entry" aria-pressed="${r === e}" data-act="calEntry" data-value="${r.n}">${hm(r.time)} · ${dayStatus(r)} · ${money(r.amount)}</button>`).join('')}</div>`
      : ''
  const bad = e.result === 'REJECTED'
  const intro = `<div class="cal-head"><h2>${day} <span>·</span> ${name(e.seller)}</h2>${status(label, bad ? 'bad' : e.result === 'ACCEPTED' ? '' : 'wait')}</div>
    ${items}<div class="cal-reference">${[esc(e.invoice || e.ref || e.id), cats[e.cat], hm(e.time) + ' МСК', !charge(e) && e.code !== 'CATEGORY_LIMIT' ? money(e.amount) : null].filter(Boolean).join(' &nbsp; / &nbsp; ')}</div>`
  if (charge(e) > 0)
    return `<section class="cal-details" aria-live="polite">${intro}${paidDetails(e)}</section>`
  const limit = s.history.find((x) => x.version === e.version)?.limits[e.cat]
  const spent = e.spent_before[e.cat]
  const available = limit - spent
  const gap = e.amount - available
  let body = '',
    summary = '',
    caption = 'К заявке'
  if (e.code === 'CATEGORY_LIMIT' && available >= 0 && gap > 0) {
    body = `<div class="compare-values"><b>${money(available)} доступно</b><b>Счёт на ${money(e.amount)}</b></div>
      <div class="cal-compare"><i style="width:${percentOf(available, e.amount)}%"></i></div>
      <span>Лимит ${money(limit)} &nbsp; · &nbsp; потрачено ${money(spent)}</span>`
    summary = icon('CircleAlert') + 'Не хватает ' + money(gap)
  } else if (charge(e) < 0) {
    body = `<div class="compare-values"><b>Возврат ${money(-charge(e))}</b><b>Остаток ${money(e.after)}</b></div>
    <div class="cal-compare paid"><i style="width:${Math.min(100, percentOf(e.spent[e.cat], limit))}%"></i></div>
    <span>По статье ${money(e.spent[e.cat])} из ${money(limit)}</span>`
    summary = icon('Check') + (e.after === e.before ? 'Возврат банку' : 'Возвращено в аванс')
    caption = 'К операции'
  } else {
    body = `<p>${esc(e.text)}</p>`
    summary =
      icon(bad ? 'CircleAlert' : 'FileText') +
      (e.result === 'REPLAY' ? 'Без повторного списания' : 'Без списания')
    if (e.kind === 'REFUND') caption = 'К операции'
  }
  return `<section class="cal-details" aria-live="polite">${intro}${body}
  ${btn(`<span>${summary}</span><span>${caption}${icon('ArrowRight')}</span>`, 'event', '', 'cal-open ' + (bad ? 'declined' : ''), e.n)}
  </section>`
}
function expenseMap() {
  const model = calendarModel()
  const { start, end } = model
  const range =
    start === end
      ? date(end)
      : (dayKey(start).slice(0, 4) === dayKey(end).slice(0, 4) ? shortDate(start) : date(start)) +
        ' — ' +
        date(end)
  return `<div class="expense-map">
  <div class="map-heading">
    <div>${mapMenu('<h1>Карта расходов</h1>', 'map-title', insightNames, 'insight', 'map', 'Разделы аналитики')}
    ${mapMenu(icon('Calendar') + range, 'map-period', periods, 'calPeriod', cal.period, 'Период карты расходов')}</div>
    <div class="map-tools"><div class="map-balance">${s.status === 'ACTIVE' ? 'Остаток аванса' : phase(s.status)}<b>${money(s.balance)}</b></div>
    ${download(cal.period === 'season' ? 'Выгрузить отчёт' : 'Отчёт за сезон', 'report.html')}${advanceAction()}</div>
  </div>
  ${expenseRing(model)}${monthGrid(model)}${weeklyPlot(model)}${calDetails(model)}
  </div>`
}

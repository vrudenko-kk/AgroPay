'use strict'
const $ = (q) => document.querySelector(q)
let cats = {}
const catLabel = (k, t = cats[k]) =>
  t ? `<span class="cat-label"><i class="cat-${esc(k)}"></i>${esc(t)}</span>` : 'Прочее'
const roles = { farmer: 'Фермер', bank: 'Банк', supplier: 'Поставщик', system: 'Система' }
const modes = {
  FREE: 'Свободный режим',
  MAIN: 'Весь сезон',
  REVOKE: 'Отзыв допуска',
  REFUND: 'Возврат товара',
}
const states = {
  DRAFT: 'До выдачи',
  ISSUED: 'Выдан',
  ACTIVE: 'Активен',
  FROZEN: 'Заморожен',
  EXPIRED: 'Срок истёк',
  RETURNED: 'Остаток возвращён',
  CLOSED: 'Закрыт',
}
const results = {
  ACCEPTED: 'Принято',
  REJECTED: 'Отклонено',
  REPLAY: 'Повтор',
  MANUAL_REVIEW: 'На проверке',
}
const kinds = {
  GAME_WIN: 'Промокод за игру',
  REDEEM: 'Счёт со скидкой',
  FARM_CHECK: 'Контроль хозяйства',
  BANK_CHECK: 'Контроль банка',
  PAY: 'Оплата',
  ACTIVATE: 'Активация',
  ISSUE: 'Выдача',
  RETURN_TO_BANK: 'Перевод банку',
  REFUND: 'Возврат товара',
  EXPIRE: 'Истечение срока',
  CLOSE: 'Закрытие',
  SNAPSHOT: 'Копирование',
  FREEZE: 'Заморозка',
  UNFREEZE: 'Снятие запрета',
  REVOKE_SUPPLIER: 'Отзыв допуска',
  ALLOW: 'Допуск',
  SIGN: 'Согласие',
  CONFIG: 'Условия',
  ADD_EXPENSE: 'Новая статья',
  ASK_EXPENSE: 'Запрос статьи',
  WITHDRAW: 'Отзыв сметы',
  PROPOSE: 'Новая смета',
  REQUEST: 'Запрос',
  RESOLVE: 'Решение банка',
  DELIVERY_ACCEPTED: 'Приёмка',
  DELIVERY_CORRECTION: 'Корректировка',
  ACCEPT: 'Приёмка',
  SUBMIT: 'Передача УПД',
  INVOICE: 'Новый счёт',
}
const units = { t: 'т', l: 'л', kg: 'кг', pcs: 'шт.', ha: 'га', m3: 'м³', service: 'усл.' }
const pages = {
  home: ['Overview', 'Главная'],
  invoices: ['Invoice', 'Закупки'],
  games: ['Gamepad', 'Игры'],
  registry: ['Directory', 'Реестр'],
  monitor: ['Watch', 'Мониторинг'],
  terms: ['Budget', 'Смета'],
  tasks: ['Requests', 'Обращения'],
  journal: ['Journal', 'Журнал'],
  analytics: ['Insights', 'Аналитика'],
  report: ['Report', 'Отчёт'],
  demo: ['Demo', 'Сценарии'],
  runs: ['Runs', 'Запуски'],
}
const entryView = new URLSearchParams(location.search).get('view')
let state,
  s,
  p,
  role,
  free,
  bank,
  farmer,
  supplier,
  page = entryView === 'scenarios' ? 'demo' : ['invoices', 'analytics', 'games'].includes(entryView) ? entryView : 'home',
  filters = page === 'games' ? { game: location.hash.slice(1) } : {},
  last,
  booking
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x],
  )
const icon = (n) => (n ? `<svg aria-hidden="true"><use href="/static/icons.svg#${n}"/></svg>` : '')
const money = (x) =>
  x == null
    ? '—'
    : (x / 100).toLocaleString('ru-RU', {
        minimumFractionDigits: x % 100 ? 2 : 0,
        maximumFractionDigits: 2,
      }) + ' ₽'
const date = (x, opt = { day: 'numeric', month: 'long', year: 'numeric' }) =>
  new Date(x).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', ...opt }).replace(/ г\./, '')
const hm = (x) => date(x, { hour: '2-digit', minute: '2-digit' })
const stamp = (x) => date(x, { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' + hm(x)
const iso = (x) => new Date(+new Date(x) + 10800000).toISOString().slice(0, 19)
const name = (k) => esc(s.sellers[k]?.name || k) || '—'
const inline = (i, t) => `<span class="inline">${icon(i)}${t}</span>`
const btn = (t, a, i = '', cl = 'outline', value = '') =>
  `<button type="button" class="${cl}" data-act="${a}" data-value="${esc(value)}">${icon(i)}${t}</button>`
const link = (t, a, v = '') => btn(t, a, '', 'link', v)
const nextLink = (t, a, v) => link(t + icon('ArrowRight'), a, v)
const download = (t, f) =>
  `<a class="outline" href="/export/${f}" download="AgroPay-${s.id}-${f}">${icon('Download')}${t}</a>`
const actions = (t) => `<div class="actions">${t}</div>`
const panel = (content, cl = '') => `<section class="panel ${cl}">${content}</section>`
const badgeIcon = (symbol) => `<span class="badge-icon">${icon(symbol)}</span>`
function filterTabs(action, label, selected, items) {
  return `<div class="filter-tabs" role="group" aria-label="${label}">${items.map(([value, text, count]) =>
    `<button type="button" data-act="${action}" data-value="${value}" aria-pressed="${selected === value}">${text}${count == null ? '' : `<span>${count}</span>`}</button>`,
  ).join('')}</div>`
}
const title = (t, a = '') =>
  `<div class="row title"><div class="flex"><h1>${t}</h1></div>${actions(a)}</div>`
const section = (t, a = '') => `<div class="row section"><h2>${t}</h2>${actions(a)}</div>`
const note = (t, c = '') => `<div class="notice ${c}">${t}</div>`
const empty = (t) => `<div class="empty">${t}</div>`
const status = (t, cl = '') => `<span class="status ${cl}">${t}</span>`
const phase = (v) => status(states[v], v === 'ACTIVE' ? '' : v === 'FROZEN' ? 'bad' : 'wait')
const verdict = (e) =>
  status(
    e.kind === 'PAY' && e.result === 'ACCEPTED' ? 'Оплачено' : results[e.result],
    e.result === 'REJECTED' ? 'bad' : e.result !== 'ACCEPTED' ? 'wait'
      : ['ACCEPT', 'DELIVERY_ACCEPTED', 'SUBMIT'].includes(e.kind) ? 'document' : '',
  )
const summary = (items) =>
  `<div class="summary">${items.map(([label, v]) => `<div class="stat"><small>${label}</small><b>${v}</b></div>`).join('')}</div>`
const facts = (items) =>
  '<dl>' +
  items
    .filter((x) => x && x[1] != null)
    .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`)
    .join('') +
  '</dl>'
const wrap = (t) => `<div class="wrap">${t}</div>`
const chevron = icon('ChevronRight')
const row = (cells, a = '', v = '') => ({ cells, a, v })
function table(headers, rows, cl = '', blank = 'Записей пока нет') {
  if (!rows.length) return empty(blank)
  const head = headers.split('|')
  const cell = (x, i, el) =>
    `<${el} data-label="${esc((head[i] || '').replace(/^[>*]/, ''))}" class="${head[i]?.startsWith('>') ? 'num' : head[i] === '*' ? 'arrow' : ''}">${x}</${el}>`
  return `<div class="scroll"><table class="${cl}">${headers ? '<thead><tr>' + head.map((x, i) => cell(x.replace(/^[>*]/, ''), i, 'th')).join('') + '</tr></thead>' : ''}<tbody>${rows.map(({ cells, a, v }) => `<tr ${a ? `tabindex="0" data-act="${a}" data-value="${esc(v)}"` : ''}>${cells.map((x, i) => cell(x, i, 'td')).join('')}</tr>`).join('')}</tbody></table></div>`
}
const options = (obj, val) =>
  Object.entries(obj)
    .map(
      ([k, t]) => `<option value="${esc(k)}" ${k === String(val) ? 'selected' : ''}>${esc(t)}</option>`,
    )
    .join('')
const select = (l, n, o, v, extra = '') =>
  `<label>${l}<select name="${n}" ${extra}>${options(o, v)}</select></label>`
const field = (l, n, v = '', type = 'text', extra = 'required') =>
  `<label>${l}<input type="${type}" name="${n}" value="${esc(v)}" ${extra}></label>`
const hidden = (n, v) => `<input type="hidden" name="${n}" value="${esc(v)}">`
const grid = (t) => `<div class="grid">${t}</div>`
const sellers = () =>
  Object.fromEntries(Object.entries(s.sellers).map(([k, v]) => [k, k + ' · ' + v.name]))
const paid = (id) => Object.values(s.paid).find((x) => x.invoice === id)
const docs = (id) => Object.values(s.docs).filter((d) => d.payment === id)
const entry = (id) => s.events.find((e) => e.id === id)
const lines = (ls) =>
  table(
    'Товар|Объём|>Цена|>Сумма',
    ls.map((l) =>
      row([
        wrap(esc(s.catalog[l.item]?.name || l.item)),
        esc(l.qty) + ' ' + esc(units[l.unit] || l.unit),
        money(l.price),
        money(l.amount),
      ]),
    ),
  )
function navigationGroups() {
  const purchases = ['Закупки', ['invoices']]
  if (supplier) return [['Заказы', ['invoices']]]
  if (farmer) return [
    ['Главная', ['home']], purchases, ['Смета', ['terms', 'tasks']],
    ['Мониторинг', ['monitor']],
    ['Журнал', ['journal', 'analytics', 'report']], [pages.demo[1], ['demo', 'runs']],
    ['Игры', ['games']],
  ]
  return [
    ['Финансирование', ['home']],
    purchases,
    ['Согласования', ['tasks', 'terms']],
    ['Мониторинг', bank ? ['monitor', 'journal', 'registry'] : ['monitor', 'journal']],
    ['Аналитика', ['analytics', 'report']],
    [pages.demo[1], ['demo', 'runs']],
  ]
}
const allowedPages = () => navigationGroups().flatMap(([, keys]) => keys)
const navigationRoot = (key) => navigationGroups().find(([, keys]) => keys.includes(key))?.[1][0]

function layout(content) {
  const records = ['invoices', 'journal', 'terms', 'tasks', 'registry', 'report'].includes(
    page,
  )
  const groups = navigationGroups()
  const alert = supplier ? null : monitorStatus()
  const nav = groups.map(([label, keys]) => {
    const k = keys[0]
    const active = keys.includes(page) ? 'class="active" aria-current="page"' : ''
    const dot = k === 'monitor' ? monitorDot(alert) : ''
    return `<button type="button" data-act="go" data-value="${k}" ${active}>
      ${icon(pages[k][0])}<span class="nav-label">${label}</span>${dot}
    </button>`
  }).join('')
  const [group, keys] = groups.find(([, items]) => items.includes(page))
  const tabs = keys.length > 1
    ? filterTabs('go', group, page, keys.map((k) => [k, pages[k][1]]))
    : ''
  const who = roles[role] + (supplier ? ' · ' + state.actor : '')
  const company = badgeIcon('Sprout') +
    `<span class="farm-name">${esc(s.farm)}<small>Учебный симулятор</small></span>`
  const farm = supplier
    ? `<span class="org inline">${company}</span>`
    : btn(company + icon('ChevronDown'), 'conditions', '', 'org')
  const mode = icon('Play') + (s.scenario ? 'Сценарий ' + scenarioNo(s.scenario) : modes[s.mode])
  const logo = '<img class="app-icon" src="/static/favicon.svg" alt=""><span class="wordmark">Agro<span>Pay</span></span>'
  return `<aside id="sidebar" class="${bank ? 'bank-nav' : ''}">
   <div class="rail-head">
     <button type="button" class="brand" aria-label="AgroPay" data-act="go" data-value="${supplier ? 'invoices' : 'home'}">${logo}</button>
     <button type="button" class="rail-toggle" data-act="toggleRail" aria-controls="sections">${icon('Fold')}</button>
   </div>
   <nav id="sections" aria-label="Разделы">${nav}</nav>
   <div class="rail">
     ${btn('<span>' + roles[role] + (supplier ? '<small>' + esc(state.actor) + '</small>' : '') + '</span>', 'role', 'Person', '')}
   </div>
 </aside>
 <main data-page="${page}" class="${records ? 'mobile-records' : ''}"><header class="topbar"><button type="button" class="mobile" aria-label="Открыть меню AgroPay" aria-controls="sidebar" aria-expanded="false" data-act="menu">${icon('Menu')}${logo}</button>${farm}
 ${btn('<span>' + esc(who) + '<small>Учебный симулятор</small></span>' + icon('ChevronDown'), 'role', '', 'mobile role')}
 ${supplier ? '' : monitorShortcut(alert)}
 ${supplier ? `<span class="mode inline">${mode}</span>` : btn(mode + icon('ChevronDown'), 'go', '', 'mode', 'runs')}</header>
 ${!free && !supplier && page !== 'demo' && page !== 'runs' ? note(runProgress(s).label + ' ' + link('К шагам', 'go', 'demo') + link('Свободная копия', 'new', 'copy')) : ''}
 ${s.audit?.errors.length ? note('Сверка остановлена. ' + esc(s.audit.errors.join(' · ')), 'bad') : ''}
 ${tabs}${content}</main>`
}

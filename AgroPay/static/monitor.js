'use strict'
const controlRows = () => s.monitor.rows
const countChecks = (k) => controlRows().filter((r) => !k || r.state === k).length
function monitorStatus() {
  // Show the most urgent group. The number and the shortcut use the same filter.
  for (const [key, title, tone, symbol] of [
    ['late', 'Просрочено', 'issue', 'CircleAlert'],
    ['issue', 'Расхождения', 'issue', 'CircleAlert'],
    ['soon', 'До 7 дней', 'soon', 'Clock'],
    ['review', 'К проверке', 'soon', 'Watch'],
  ]) {
    const count = countChecks(key)
    if (count) return { key, label: title + ' · ' + count, tone, symbol }
  }
  return { key: '', label: 'Всё в порядке', tone: '', symbol: 'Monitor' }
}
function monitorDot({ tone }) {
  return tone ? `<i aria-hidden="true" class="control-dot ${tone}"></i>` : ''
}
function monitorShortcut({ key, label, tone, symbol }) {
  return `<button class="control-link ${tone}" aria-label="Мониторинг. ${label}" data-act="openMonitor" data-value="${key}" title="Мониторинг. ${label}">${icon(symbol)}<span>${label}</span></button>`
}
// Use the same priority order on the overview and in the filtered register.
function priorityChecks(rows) {
  const priority = (r) => {
    if (r.state === 'late') return 0
    if (r.state === 'issue') return 1
    if (r.due || r.submitted) return 2
    if (r.state === 'soon') return 3
    return 4
  }
  const due = (r) => Date.parse(r.due || r.until) || Infinity
  return rows.filter((r) => ['late', 'issue', 'soon', 'review'].includes(r.state) || r.due || r.submitted)
    .sort((a, b) => priority(a) - priority(b) || due(a) - due(b))
}
function checkLink(r) {
  const symbol = { late: 'Clock', issue: 'CircleAlert', soon: 'Calendar' }[r.state] ||
    (r.shipment ? 'Parcel' : 'Watch')
  const urgent = r.state === 'late' || r.state === 'issue'
  const detail = r.due ? remaining({ until: r.due, state: r.state }) : r.action || r.subject
  const headline = urgent ? r.fact : r.title
  const sub = [urgent ? r.title : r.fact, detail].filter(Boolean).join(' · ')
  return btn(badgeIcon(symbol) + `<span><b>${esc(headline)}</b><small>${esc(sub)}</small></span>` + chevron,
    'check', '', 'priority ' + r.state, r.key)
}
function monitorSummary() {
  const top = priorityChecks(controlRows()).slice(0, 2)
  return panel(section('Требует внимания', nextLink('Мониторинг', 'openMonitor')) +
    (top.length ? top.map(checkLink).join('') : empty('Срочных проверок нет.')), 'attention')
}
const checkByKey = (k) => controlRows().find((r) => r.key === k)
const stateText = (r) => `<span class="check-status ${r.state}">${s.monitor.states[r.state]}</span>`
function remaining(r) {
  if (!r.until) return ''
  const ms = Date.parse(r.until) - Date.parse(s.time)
  const diff = Math.abs(ms)
  const t =
    diff >= 86400000
      ? Math.floor(diff / 86400000) + ' дн.'
      : diff >= 3600000
        ? Math.floor(diff / 3600000) + ' ч.'
        : Math.max(1, Math.ceil(diff / 60000)) + ' мин.'
  return ms === 0
    ? r.state === 'late'
      ? 'Срок истёк'
      : 'Срок сейчас'
    : ms < 0
      ? 'Просрочено на ' + t
      : 'Через ' + t
}
function checkCounters() {
  const total = countChecks()
  const active = filters.status || ''
  const segments = []
  let start = 0
  const buttons = Object.entries(s.monitor.states).map(([key, label]) => {
    const count = countChecks(key)
    if (!count && key === 'skip' && active !== key) return ''
    const share = percentOf(count, total)
    if (count) {
      const end = start + share
      segments.push(`var(--${key}) ${start}% ${end}%`)
      start = end
    }
    return `<button type="button" data-act="showChecks" data-value="${key}" aria-pressed="${active === key}" style="--accent:var(--${key})">
      <span class="check-name">${esc(label)}</span>
      <span class="check-amount"><b>${count}</b>${total ? '<small>' + ratio(count, total) + '</small>' : ''}</span>
    </button>`
  })
  const ring = segments.length ? 'conic-gradient(' + segments.join(',') + ')' : 'var(--edge)'
  return `<div class="check-counters" role="group" aria-label="Фильтр проверок">
    <button type="button" class="check-total" data-act="showChecks" data-value="" aria-pressed="${!active}">
      <span class="check-ring" style="background:${ring}"><b>${total}</b></span>
      <span>Все<span class="check-word"> проверки</span></span>
    </button>${buttons.join('')}</div>`
}
function deadlineList() {
  const dates = controlRows()
    .filter((r) => r.until)
    .sort((a, b) => Date.parse(a.until) - Date.parse(b.until))
  if (!dates.length) return ''
  return `<section class="control-dates"><div><h2>Ближайшие сроки</h2></div>${dates
    .slice(0, 3)
    .map((r) =>
      btn(
        `<span class="${r.state}">${date(r.until, { day: 'numeric', month: 'short' })} · ${hm(r.until)}<small>${remaining(r)}</small></span><strong>${esc(r.title)}<small>${esc(r.subject)}</small></strong>${chevron}`,
        'check',
        '',
        'deadline',
        r.key,
      ),
    )
    .join('')}</section>`
}
function matchesCheck(r, filter) {
  if (filter === 'queue') return !!r.due
  if (filter === 'pending') return !!(r.submitted || r.review)
  if (filter === 'mine')
    return (
      (r.responsible || r.owner) === role &&
      (r.attention ?? ['issue', 'late', 'soon', 'review'].includes(r.state))
    )
  return !filter || r.state === filter
}

function lotQueue() {
  const q = s.monitor.queue
  if (!q.keys.length) return deadlineList()
  const amount =
    q.amount == null
      ? esc(q.reason)
      : `Закупки по УПД <strong>${money(q.amount)}</strong>${q.returned ? ' · вычтен возврат ' + money(q.returned) : ''}`
  return `<section class="lot-queue" aria-label="Поручения банка">
    <div class="lot-head"><h2>Поручения банка · ${q.keys.length}</h2>
    <span>Партий · ${q.count}</span><span>${amount}</span>
    ${btn('В реестре', 'showChecks', '', 'link', 'queue')}</div>
    ${q.keys
      .slice(0, 3)
      .map((k) => {
        const r = checkByKey(k)
        const late = Date.parse(s.time) > Date.parse(r.due)
        return btn(
          `<span class="${late ? 'lot-over' : ''}">${date(r.due, { day: 'numeric', month: 'short' })} · ${hm(r.due)}
        <small>${remaining({ until: r.due }).replace('Просрочено на', 'Опоздание')}</small></span>
        <span>${esc(r.title)}<small>${esc(r.lot.batch)} · ${esc(r.lot.seller)}</small></span>
        <span>${esc(r.action)}<small>${roles[r.responsible]}</small></span>
        <span>${money(r.lot.amount)}<small>${esc(r.invoice)}</small></span>${chevron}`,
          'check',
          '',
          'lot-item',
          k,
        )
      })
      .join('')}
    <details><summary>Сроки документов и проверок</summary>${deadlineList()}</details></section>`
}

function registryActions() {
  const actions = { mine: 'Мои действия', pending: 'На проверке' }
  if (filters.status === 'queue') actions.queue = 'Поручения'
  return (
    `<div class="lot-switch">${Object.entries(actions)
      .map(
        ([k, title]) =>
          `<button type="button" data-monitor-filter="${k}" aria-pressed="${filters.status === k}">${title} · ${controlRows().filter((r) => matchesCheck(r, k)).length}</button>`,
      )
      .join('')}</div>` + link('Как считаются статусы', 'aboutChecks')
  )
}

function registerDeadline(r) {
  const dateLabel = (d, label, late) =>
    `<span class="${late ? 'late' : ''}">${stamp(d)}</span><small>${label}${remaining({ until: d, state: late ? 'late' : '' })}</small>`
  if (r.due)
    return (
      dateLabel(r.due, 'Банк · ', Date.parse(s.time) > Date.parse(r.due)) +
      (r.until ? dateLabel(r.until, 'Проверка · ', r.expired) : '')
    )
  return r.until
    ? `<span class="${r.state}">${stamp(r.until)}</span><small>${remaining(r)}</small>`
    : '—'
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-monitor-filter],[data-lot-request]')
  if (!button || document.body.classList.contains('busy')) return
  if (button.dataset.lotRequest) return assignLot(checkByKey(button.dataset.lotRequest))
  const key = button.dataset.monitorFilter
  filters.status = filters.status === key ? '' : key
  render()
  document.querySelector('[data-monitor-filter="' + key + '"]')?.focus({ preventScroll: true })
})

function assignLot(r) {
  modal(
    'Поручение фермеру',
    form(
      'BANK_CHECK',
      hidden('ref', r.key) +
        hidden('revision', r.history.length) +
        hidden('outcome', 'assign') +
        `<div class="order-summary"><span>${esc(r.title)}<small>${esc(r.lot.batch)} · ${esc(r.invoice)}</small></span>${esc(r.lot.seller)}</div>
    <p>${esc(r.fact)}</p>` +
        field(
          'Что нужно проверить и почему',
          'note',
          '',
          'text',
          'required minlength="2" maxlength="240" placeholder="Укажите недостающие сведения или причину повторного анализа"',
        ) +
        field(
          'Срок поручения, МСК',
          'until',
          iso(Date.parse(s.time) + 48 * 3600000),
          'datetime-local',
          'required step="1" min="' + iso(Date.parse(s.time) + 1000) + '"',
        ) +
        '<small>Банк задаёт срок до завершения сверки. Срок действия документа не изменится. Причина будет видна фермеру.</small>',
      'Выдать поручение',
      'execute',
      btn('Назад', 'check', '', 'quiet', r.key),
    ),
  )
  $('dialog [name=note]').focus()
}

function monitorPage() {
  const m = s.monitor
  const list = m.rows.filter(
    (r) =>
      matchesCheck(r, filters.status) &&
      (!filters.group || r.group === filters.group) &&
      (!filters.owner || (r.responsible || r.owner) === filters.owner) &&
      matchesQuery(
        r.title,
        r.subject,
        r.source,
        r.fact,
        r.invoice,
        r.lot?.seller,
        r.lot?.id,
        r.instruction,
        ...(r.history || []).map((h) => h.note),
      ),
  )
  const top = priorityChecks(list).slice(0, 3)
  const header = title(
    'Мониторинг',
    btn('Пример по ГОСТу', 'controlDemo', 'Play', 'quiet') +
      btn('Обновить', 'retry', 'RotateCcw', 'quiet') +
      download('Реестр CSV', 'monitor.csv') +
      (free ? btn('Добавить проверку', 'newCheck', 'Plus', 'primary') : ''),
  )
  return (
    header +
    checkCounters() +
    (top.length
      ? panel(section('В первую очередь') + '<div class="priority-list">' +
          top.map(checkLink).join('') + '</div>', 'priorities')
      : '') +
    lotQueue() +
    section('Реестр проверок · ' + list.length, registryActions()) +
    `<div class="filters check-filters">${searchFilter('Документ, товар или норма')}${select('Основание', 'group', { '': 'Все основания', ...m.groups }, filters.group)}${select('Ответственный', 'owner', { '': 'Все участники', farmer: 'Фермер', bank: 'Банк' }, filters.owner)}${resetFilters()}</div>` +
    '<p class="check-help">Данные запуска и ручные отметки. Набор норм ограничен, связи с госреестрами нет.</p>' +
    table(
      'Проверка и объект|Основание|Результат|Срок, МСК|*',
      list.map((r) =>
        row(
          [
            `<strong>${esc(r.title)}</strong><small>${esc(r.subject)}</small>`,
            `${esc(r.source)}<small>${roles[r.responsible || r.owner]} · ${r.metric || r.expiry || r.vet ? 'По данным участника' : r.manual ? 'Вручную' : 'Автоматически'}</small>`,
            stateText(r) +
              `<small>${esc(r.fact)}</small>` +
              (r.submitted ? '<small>На проверке у банка</small>' : ''),
            registerDeadline(r),
            chevron,
          ],
          'check',
          r.key,
        ),
      ),
      'control-table',
      'Нет проверок по выбранным условиям. ' + link('Сбросить фильтры', 'reset'),
    )
  )
}
const sourceLink = (text, url) =>
  url
    ? `<a href="${esc(url)}" rel="noreferrer noopener" target="_blank" class="norm-link">${esc(text)}${icon('ArrowRight')}</a>`
    : esc(text)
function aboutChecks() {
  modal(
    'Как считаются статусы',
    `<p>В свободном режиме сроки проверяются по системному времени, в сценариях — по шагам. Сроки указаны по Москве. Нажмите на число, чтобы отобрать строки.</p>
 ${facts([
   ['Просрочено', 'Наступил момент окончания действия или пропущен срок ответа.'],
   ['Расхождение', 'Найдено отклонение или участник отметил несоответствие.'],
   ['До 7 дней', 'Ближайшая контрольная дата.'],
   ['Проверить', 'Нет сведений, есть сигнал или нужна сверка банка.'],
   ['В порядке', 'Условие выполнено по данным запуска либо есть отметка ответственного.'],
   ['Не применимо', 'Ответственный указал основание для исключения.'],
 ])}
 <p>Поручения отсортированы по сроку банка. В очереди показаны три ближайших, все доступны по кнопке «В реестре». Сумма охватывает принятые УПД по открытым поручениям с вычетом денежных возвратов. Один УПД учитывается один раз. Сумма не означает убыток.</p>
 <p>Внутренний срок поручения включает момент сверки банка и не продлевает действие документа. «Мои действия» учитывают текущую роль. «На проверке» показывает полученные подтверждения, ожидающие сверки.</p>
 <p>Сроки 30 дней на приёмку и 48 часов на ответ заданы в симуляторе. Сигналы не меняют доступ к платежам. Просроченная дата имеет приоритет, результат проверки виден отдельно.</p>
 <p>Справочник РФ и ЕАЭС от 16.12.2026 охватывает часть требований. Проверьте актуальность редакции, применимость к товару и договору. Для ГОСТов учитывайте в том числе заявление изготовителя о соответствии. ${sourceLink(...s.monitor.standard)}</p>
 <p>Для остальных требований добавьте свою проверку. Сведения вносятся вручную, без автоматического запроса в госреестры. Это учебный контроль, юридического заключения он не даёт.</p>`,
  )
}
function lotDetails(r, log) {
  const lot = r.lot
  const last = r.history.at(-1)
  const returned = last?.role === 'bank' && last.outcome === 'fail'
  const accepted = last?.role === 'bank' && last.outcome === 'pass' && !r.expired
  const due = r.due ? stamp(r.due) + ' МСК · ' + remaining({ until: r.due }) : ''
  const amount =
    lot.amount == null
      ? esc(lot.reason)
      : money(lot.amount) +
        (lot.returned ? ' · ' + money(lot.gross) + ' − возврат ' + money(lot.returned) : '')
  const next = accepted
    ? 'Подтверждение принято'
    : r.submitted
      ? 'На проверке у банка'
      : roles[r.responsible] + ' · ' + esc(r.action)
  const description = r.instruction ? `<p>${esc(r.instruction)}</p>` : ''
  const reason = returned ? `<p><b>На доработку</b> · ${esc(last.note)}</p>` : ''
  const evidence = r.submitted ? `<p>${esc(last.note)}</p>` : ''
  const assign = free && bank && !r.due && !r.submitted && !accepted
  const editable = free && (farmer || r.review)
  const label = r.review
    ? 'Сверить сведения'
    : r.due
      ? 'Передать подтверждение'
      : r.history.length
        ? 'Обновить сведения'
        : 'Внести сведения'
  modal(
    esc(r.title),
    `<div class="lot-sheet"><div class="check-intro">${stateText(r)}<strong>${esc(r.fact)}</strong></div>
    <div class="lot-next"><b>${next}</b>${description}${reason}${evidence}
    ${r.due ? `<p class="${Date.parse(s.time) > Date.parse(r.due) ? 'lot-over' : ''}">Срок банка · ${due}</p>` : ''}</div>` +
      facts([
        ['Партия', esc(r.subject)],
        ['Поставщик', esc(lot.seller) || 'Не указан'],
        ['УПД и счёт', esc(lot.id) + ' · ' + link(esc(r.invoice), 'invoice', r.invoice)],
        ['Сумма по УПД', amount],
        ['Основание', sourceLink(r.source, r.url)],
        [
          r.vet ? 'Срок гашения, МСК' : r.expiry ? 'Срок годности, МСК' : 'Срок проверки, МСК',
          r.until
            ? stamp(r.until) + ' · ' + remaining({ until: r.until, state: r.expired ? 'late' : '' })
            : 'Не указан',
        ],
      ]) +
      `<details><summary>Как проверить партию</summary><p>${esc(r.hint)}</p>
    ${r.group === 'gost' ? '<p>Уточните применимость стандарта к партии. ' + sourceLink(...s.monitor.standard) + '</p>' : ''}
    <p>Повторный анализ уточняет данные этого УПД. Новая поставка проверяется отдельно и не закрывает замечание.</p></details>
    ${log}</div><footer>` +
      btn('К поставке', 'shipment', 'Truck', 'outline', r.shipment) +
      (assign
        ? `<button type="button" class="primary" data-lot-request="${esc(r.key)}">Выдать поручение</button>`
        : '') +
      (editable ? btn(label, 'newCheck', 'Check', 'primary', r.key) : '') +
      '</footer>',
  )
}

function checkHistoryEntry(r, h) {
  let label = esc(s.monitor.outcomes[h.outcome])
  if (h.value != null)
    label =
      esc(h.value) +
      ' ' +
      esc(r.metric.unit) +
      ' · ' +
      (h.outcome === 'pass' ? 'В пределах нормы' : 'Вне нормы')
  else if (h.role === 'bank' && r.lot && h.outcome !== 'assign')
    label = h.outcome === 'pass' ? 'Банк принял подтверждение' : 'Банк вернул на доработку'
  const due =
    h.outcome === 'assign' ? ' · до ' + stamp(h.due) : h.until ? ' · срок ' + stamp(h.until) : ''
  const transport = h.arrived
    ? '<small>' +
      (h.receipt_type === 'full' ? 'Доставка ' : 'Окончание приёмки ') +
      stamp(h.arrived) +
      ' · срок ' +
      stamp(h.due) +
      (h.settled ? ' · погашен ' + stamp(h.settled) : '') +
      '</small>'
    : ''
  return `<div class="check-entry"><b>${label}</b><small>${roles[h.role]} · ${stamp(h.time)} МСК${due}</small>${transport}<p>${esc(h.note)}</p></div>`
}

// The bank enters a separate document. Never prefill its facts from the supplier's UPD.
function evidenceDetails(r) {
  const ref = r.lot.id
  const doc = s.pending[ref] || s.docs[ref]
  const records = s.delivery_checks?.[ref] || []
  const sources = s.monitor.evidence_sources
  const goods = Object.fromEntries(Object.entries(s.catalog).map(([id, g]) => [id, id + ' · ' + g.name]))
  const history = records.length ? '<h3>История сверки</h3>' + [...records].reverse().map((entry) =>
    '<div class="check-entry"><b>' + esc(sources[entry.source]) + ' · ' + esc(entry.number) +
    '</b><small>' + stamp(entry.time) + ' МСК</small><p>' + esc(goods[entry.item] || entry.item) +
    ' · ' + esc(entry.batch) + ' · ' + deliveryQuantity(entry.qty, entry.unit) + '</p>' +
    (entry.differences.length ? '<b class="bad">Расхождение · ' + esc(entry.differences.join(', ')) + '</b>'
      : '<b>Данные совпали</b>') + '</div>').join('') : ''
  const input = bank && free && s.status !== 'CLOSED' ?
    '<h3>Независимый документ</h3><small>Учебный реестр. Внесите сведения третьей стороны вручную. Для каждой партии укажите отдельный номер строки документа.</small>' +
    form('VERIFY_DELIVERY', hidden('ref', ref) + hidden('revision', records.length) +
      grid(select('Источник', 'source', { '': 'Выберите источник', ...sources }, '', 'required') +
        field('Номер документа или строки', 'number', '', 'text', 'required maxlength="100"')) +
      select('Товар по документу', 'item', { '': 'Выберите товар', ...goods }, '', 'required') +
      field('Партия по документу', 'batch', '', 'text', 'required maxlength="100"') +
      grid(field('Количество', 'qty', '', 'number', 'min="0.000001" step="any" required') +
        select('Единица', 'unit', { '': 'Выберите единицу', ...units, [doc.unit]: units[doc.unit] || doc.unit }, '', 'required')),
    'Сверить с УПД') : ''
  const next = r.state === 'issue' ? note(s.pending[ref]
    ? 'Приёмка приостановлена. Банк должен проверить документы и внести уточнённые сведения.'
    : 'Поставка уже принята. Банку нужно проверить расхождение. Оплата и приёмка сохранены.', 'bad') : ''
  modal(esc(r.title),
    '<div class="check-intro">' + stateText(r) + '<strong>' + esc(r.fact) + '</strong></div>' +
    facts([
      ['Поставщик', name(doc.seller)],
      ['Счёт', link(esc(doc.invoice), 'invoice', doc.invoice)],
      ['Товар по УПД', esc(goods[doc.item])],
      ['Партия', esc(doc.batch)],
      ['Объём при отгрузке', deliveryQuantity(doc.qty, doc.unit)],
    ]) + next + input + history)
}

function checkDetails(k) {
  const r = checkByKey(k)
  if (r.evidence) return evidenceDetails(r)
  const mayEdit = free && r.manual && (r.owner === role || r.review)
  const log = r.history?.length
    ? '<h3>История проверки</h3>' +
      [...r.history]
        .reverse()
        .map((h) => checkHistoryEntry(r, h))
        .join('')
    : ''
  if (r.lot) return lotDetails(r, log)
  modal(
    esc(r.title),
    `<div class="check-intro">${stateText(r)}<strong>${esc(r.fact)}</strong></div>` +
      facts([
        ['Объект', esc(r.subject)],
        ['Основание', sourceLink(r.source, r.url)],
        ['Ответственный', roles[r.owner]],
        ['Срок, МСК', r.until ? stamp(r.until) + ' · ' + remaining(r) : 'Не указан'],
        r.invoice && ['Счёт', link(esc(r.invoice), 'invoice', r.invoice)],
      ]) +
      `<p>${esc(r.hint)}</p>` +
      (r.group === 'gost'
        ? `<p>Уточните, обязателен ли стандарт по договору или заявлению изготовителя. ${sourceLink(...s.monitor.standard)}</p>`
        : '') +
      (r.manual && bank && r.owner === 'farmer' && !r.review && !r.history.length
        ? '<small>Сведения вносит фермер. После подтверждения банк сможет их сверить.</small>'
        : '') +
      log +
      '<footer>' +
      (r.shipment
        ? btn('К поставке', 'shipment', 'Truck', 'outline', r.shipment)
        : r.page
          ? btn('Открыть «' + pages[r.page][1] + '»', 'go', '', 'outline', r.page)
          : '') +
      (mayEdit
        ? btn(
            r.review
              ? 'Сверить сведения'
              : r.history.length
                ? 'Обновить сведения'
                : 'Внести сведения',
            'newCheck',
            'Check',
            'primary',
            r.key,
          )
        : '') +
      '</footer>',
  )
}
function editCheck(k) {
  const r = k ? checkByKey(k) : null
  const last = r?.history.filter((h) => h.outcome !== 'assign').at(-1)
  const repeat = r?.lot && !r.review && (r.due || r.expired || last?.outcome === 'fail')
  const opts = { ...s.monitor.groups }
  if (!bank) delete opts.internal
  const states = {
    wait: 'Жду документ',
    pass: 'Соответствует по документу',
    fail: 'Есть несоответствие',
    skip: 'Не применимо',
  }
  if (r?.vet) {
    delete states.fail
    states.wait = 'Не погашен'
    states.pass = 'Погашен в ВетИС'
  }
  if (r?.expiry) delete states.skip
  if (r?.review) {
    delete states.wait
    delete states.skip
    states.pass = r.lot ? 'Принять подтверждение' : 'Сведения сверены'
    if (r.lot) states.fail = 'Вернуть на доработку'
  }
  if (r?.metric && !r.review) {
    delete states.pass
    delete states.fail
    states.measure = 'Сравнить с нормой'
  }
  if (repeat) {
    delete states.skip
    delete states.wait
  }
  const measurement = r?.review
    ? ''
    : !r
      ? select(
          'Способ проверки',
          'op',
          {
            '': 'По документу',
            max: 'Показатель не выше нормы (≤)',
            min: 'Показатель не ниже нормы (≥)',
          },
          '',
        ) + '<div id="metric-fields"></div>'
      : r.metric
        ? readingField(r.metric)
        : ''
  const details = r
    ? `<div class="order-summary"><span>${esc(r.title)}<small>${esc(r.subject)}</small></span>${esc(r.source)}</div>`
    : grid(
        field(
          'Название проверки',
          'check_title',
          '',
          'text',
          'required minlength="2" maxlength="80" placeholder="Например, декларация"',
        ) +
          field(
            'Объект или партия',
            'subject',
            '',
            'text',
            'required minlength="2" maxlength="100"',
          ) +
          select('Раздел', 'group', opts, 'law') +
          field(
            'Норма, пункт или договор',
            'basis',
            '',
            'text',
            'required minlength="2" maxlength="100"',
          ),
      )
  modal(
    !r ? 'Добавить проверку' : r.review ? 'Сверка банка' : 'Сведения о проверке',
    form(
      bank ? 'BANK_CHECK' : 'FARM_CHECK',
      hidden('ref', k || '') +
        hidden('revision', r?.history.length || 0) +
        details +
        (repeat
          ? '<p class="lot-reminder">' +
            esc(r.instruction || r.action) +
            (last?.role === 'bank' && last.outcome === 'fail'
              ? '<br>Замечание банка · ' + esc(last.note)
              : '') +
            '<br>Укажите данные того же УПД. Для новой партии нужна отдельная приёмка.</p>'
          : '') +
        (repeat && r.metric ? '' : measurement) +
        (r?.vet && !r.review ? vetFields(r) : '') +
        (r?.review
          ? '<p>' +
            esc(r.fact) +
            '</p><p>Фермер указал «' +
            esc(last.note) +
            '»' +
            (last.until ? ' до ' + stamp(last.until) : '') +
            '.</p>'
          : '') +
        grid(
          (repeat && r.metric ? measurement : '') +
            (Object.keys(states).length === 1
              ? hidden('outcome', Object.keys(states)[0])
              : select(
                  'Результат',
                  'outcome',
                  states,
                  r?.review || r?.expiry
                    ? 'pass'
                    : r?.metric
                      ? 'measure'
                      : repeat
                        ? 'pass'
                        : 'wait',
                )) +
            (r?.review || r?.vet
              ? ''
              : field(
                  r?.expiry
                    ? 'Окончание срока годности, МСК'
                    : repeat
                      ? r.needs_expiry
                        ? 'Документ действует до, МСК'
                        : 'Срок документа, МСК (если есть)'
                      : 'Контрольный срок, МСК',
                  'until',
                  last?.until && last.outcome !== 'wait' && !r?.expired ? iso(last.until) : '',
                  'datetime-local',
                  'step="1"',
                )),
        ) +
        field(
          r?.review && r?.lot
            ? 'Обоснование решения для фермера'
            : repeat
              ? 'Реквизиты нового подтверждения'
              : 'Документ или основание',
          'note',
          '',
          'text',
          r?.review && r.lot
            ? 'required minlength="2" maxlength="240" placeholder="Объясните, что сверили или что нужно исправить"'
            : 'required minlength="2" maxlength="240" placeholder="Номер документа, причина или что запросили"',
        ) +
        '<small>' +
        (r?.review
          ? 'Результат будет виден фермеру.'
          : bank
            ? 'Запись доступна только банку.'
            : 'Сведения будут видны банку.') +
        ' Используйте учебные реквизиты без персональных данных.</small>',
      r?.review && r?.lot ? 'Передать решение' : repeat ? 'Передать сведения' : 'Сохранить',
      'execute',
      r ? btn('Назад', 'check', '', 'quiet', k) : undefined,
    ),
  )
  syncCheckDate()
}
function syncCheckDate() {
  const fields = $('dialog form').elements
  if (fields.reading) {
    fields.reading.disabled = fields.outcome.value !== 'measure'
    fields.reading.parentElement.hidden = fields.reading.disabled
  }
  if (fields.arrived) {
    for (const k of ['arrived', 'receipt_type', 'settled']) {
      const hide =
        fields.outcome.value === 'skip' || (k === 'settled' && fields.outcome.value !== 'pass')
      fields[k].disabled = hide
      fields[k].parentElement.hidden = hide
    }
    $('#vet-label').textContent =
      fields.receipt_type.value === 'full' ? 'Доставка, МСК' : 'Конец приёмки, МСК'
    vetPreview()
  }
  if (!fields.until) return
  fields.until.disabled = fields.outcome.value === 'skip'
  const r = checkByKey(fields.ref.value)
  fields.until.required = ['pass', 'measure'].includes(fields.outcome.value) && !!r?.needs_expiry
}
function readingField(metric) {
  return field(
    metric
      ? 'Факт, ' +
          esc(metric.unit) +
          ' · норма ' +
          (metric.op === 'max' ? '≤' : '≥') +
          ' ' +
          esc(metric.limit)
      : 'Факт',
    'reading',
    '',
    'number',
    'required step="0.000001"',
  )
}
function updateMetric(op) {
  $('#metric-fields').innerHTML = op
    ? grid(
        field('Нормативное значение', 'threshold', '', 'number', 'required step="0.000001"') +
          field(
            'Единица измерения',
            'measure_unit',
            '',
            'text',
            'required maxlength="20" placeholder="Например, %"',
          ) +
          readingField(),
      )
    : ''
  const states = op
    ? { measure: 'Сравнить с нормой', wait: 'Жду документ' }
    : {
        wait: 'Жду документ',
        pass: 'Соответствует по документу',
        fail: 'Есть несоответствие',
        skip: 'Не применимо',
      }
  $('dialog [name=outcome]').innerHTML = options(states, Object.keys(states)[0])
  syncCheckDate()
}
function shipmentChecks(id) {
  const rows = controlRows().filter((r) => (r.manual || r.evidence) && r.shipment === id)
  return rows.length
    ? '<h3>Мониторинг партии</h3>' +
        rows
          .map((r) =>
            btn(
              '<span>' + esc(r.title) + '</span>' + stateText(r) + chevron,
              'check',
              '',
              'lot-check',
              r.key,
            ),
          )
          .join('')
    : ''
}

function vetFields(r) {
  const before = [...r.history].reverse().find((h) => h.arrived)
  return (
    grid(
      select(
        'Приёмка',
        'receipt_type',
        { full: 'Полная', immediate: 'Частичная или отказ' },
        before?.receipt_type || 'full',
      ) +
        field(
          '<span id="vet-label">Доставка, МСК</span>',
          'arrived',
          before ? iso(before.arrived) : '',
          'datetime-local',
          'required step="1" max="' + iso(s.time) + '"',
        ) +
        field(
          'Гашение, МСК',
          'settled',
          '',
          'datetime-local',
          'required step="1" max="' + iso(s.time) + '"',
        ),
    ) + '<div class="order-summary" aria-live="polite" id="vet-due"></div>'
  )
}
function vetPreview() {
  const f = $('dialog form').elements
  const time = Date.parse(f.arrived.value + '+03:00')
  const full = f.receipt_type.value === 'full'
  $('#vet-due').textContent = f.arrived.disabled
    ? 'Укажите основание исключения проверки.'
    : Number.isFinite(time)
      ? 'Срок гашения · ' + stamp(time + (full ? 86400000 : 0)) + ' МСК'
      : full
        ? '24 часа с фактической доставки'
        : 'Сразу после окончания приёмки'
}
document.addEventListener('input', (e) => {
  if (e.target.name === 'arrived') vetPreview()
})

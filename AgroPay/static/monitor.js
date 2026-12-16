'use strict'
const controlRows = () => s.monitor.rows
const countChecks = (k) => controlRows().filter((r) => !k || r.state === k).length
const flagClass = () =>
  countChecks('late') || countChecks('issue') ? 'issue' : countChecks('soon') ? 'soon' : ''
function monitorLabel() {
  return (
    'Мониторинг' + (flagClass() ? `<i aria-hidden="true" class="control-dot ${flagClass()}"></i>` : '')
  )
}
function monitorShortcut() {
  const late = countChecks('late'),
    other = countChecks('issue'),
    soon = countChecks('soon')
  const label = late
    ? 'Просрочено · ' + late
    : other
      ? 'Расхождения · ' + other
      : soon
        ? 'До 7 дней · ' + soon
        : 'Мониторинг'
  return `<button class="control-link ${flagClass()}" aria-label="Мониторинг. ${label}" data-act="openMonitor" title="${label}">${icon('Monitor')}<span>${label}</span></button>`
}
function monitorSummary() {
  return `<button data-act="openMonitor" class="control-summary">${inline('Monitor', 'Мониторинг')}<span class="${countChecks('late') ? 'late' : ''}">Просрочено <b>${countChecks('late')}</b></span><span class="${countChecks('issue') ? 'issue' : ''}">Расхождения <b>${countChecks('issue')}</b></span><span>До 7 дней <b>${countChecks('soon')}</b></span><span>Проверить <b>${countChecks('review')}</b></span>${chevron}</button>`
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
  const statuses = { '': 'Все', ...s.monitor.states }
  return `<div class="check-counters">${Object.entries(statuses)
    .filter(([k]) => k !== 'skip' || countChecks(k) || filters.status === k)
    .map(
      ([k, t]) =>
        `<button type="button" data-act="showChecks" aria-pressed="${(filters.status || '') === k}" data-value="${k}"><span>${t}</span><b class="${countChecks(k) ? k : ''}">${countChecks(k)}</b></button>`,
    )
    .join('')}</div>`
}
function deadlineList() {
  const dates = controlRows()
    .filter((r) => r.until)
    .sort((a, b) => Date.parse(a.until) - Date.parse(b.until))
  if (!dates.length) return ''
  return `<section class="control-dates"><div><h2>Ближайшие сроки</h2><small>${stamp(s.time)} МСК</small></div>${dates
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
function monitorPage() {
  const m = s.monitor
  const list = m.rows.filter(
    (r) =>
      (!filters.status || r.state === filters.status) &&
      (!filters.group || r.group === filters.group) &&
      (!filters.owner || r.owner === filters.owner) &&
      matchesQuery(r.title, r.subject, r.source, r.fact, r.invoice, r.history?.at(-1)?.note),
  )
  const header = title(
    'Мониторинг',
    btn('Обновить', 'retry', 'RotateCcw', 'quiet') +
      download('Реестр CSV', 'monitor.csv') +
      (free ? btn('Добавить проверку', 'newCheck', 'Plus', 'primary') : ''),
  )
  return (
    header +
    checkCounters() +
    deadlineList() +
    section('Реестр проверок · ' + list.length, link('Как считаются статусы', 'aboutChecks')) +
    `<div class="filters check-filters">${searchFilter('Документ, товар или норма')}${select('Основание', 'group', { '': 'Все основания', ...m.groups }, filters.group)}${select('Ответственный', 'owner', { '': 'Все участники', farmer: 'Фермер', bank: 'Банк' }, filters.owner)}${resetFilters()}</div>` +
    '<p class="check-help">Данные запуска и ручные отметки. Набор норм ограничен, связи с госреестрами нет.</p>' +
    table(
      'Проверка и объект|Основание|Результат|Срок, МСК|*',
      list.map((r) =>
        row(
          [
            `<strong>${esc(r.title)}</strong><small>${esc(r.subject)}</small>`,
            `${esc(r.source)}<small>${roles[r.owner]} · ${r.metric || r.expiry || r.vet ? 'По данным участника' : r.manual ? 'Вручную' : 'Автоматически'}</small>`,
            stateText(r) + `<small>${esc(r.fact)}</small>`,
            r.until
              ? `<span class="${r.state}">${stamp(r.until)}</span><small>${remaining(r)}</small>`
              : '—',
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
    `<p>Время берётся из часов модели в МСК. Показатели пересчитываются при каждом действии и обновлении. Нажмите на число, чтобы отобрать строки.</p>
 ${facts([
   ['Просрочено', 'Наступил момент окончания действия или пропущен срок ответа.'],
   ['Расхождение', 'Найдено отклонение или участник отметил несоответствие.'],
   ['До 7 дней', 'Ближайшая контрольная дата.'],
   ['Проверить', 'Нет сведений, есть сигнал или нужна сверка банка.'],
   ['В порядке', 'Условие выполнено по данным запуска либо есть отметка ответственного.'],
   ['Не применимо', 'Ответственный указал основание для исключения.'],
 ])}
 <p>Сроки 30 дней на приёмку и 48 часов на ответ заданы в симуляторе. Сигналы не меняют доступ к платежам. Просроченная дата имеет приоритет, результат проверки виден отдельно.</p>
 <p>Справочник РФ и ЕАЭС от 16.12.2026 охватывает часть требований. Проверьте актуальность редакции, применимость к товару и договору. Для ГОСТов учитывайте в том числе заявление изготовителя о соответствии. ${sourceLink(...s.monitor.standard)}</p>
 <p>Для остальных требований добавьте свою проверку. Сведения вносятся вручную, без автоматического запроса в госреестры. Это учебный контроль, юридического заключения он не даёт.</p>`,
  )
}
function checkDetails(k) {
  const r = checkByKey(k)
  const mayEdit = free && r.manual && (r.owner === role || r.review)
  const log = r.history?.length
    ? '<h3>История проверки</h3>' +
      [...r.history]
        .reverse()
        .map(
          (h) =>
            `<div class="check-entry"><b>${h.value != null ? esc(h.value) + ' ' + esc(r.metric.unit) + ' · ' + (h.outcome === 'pass' ? 'В пределах нормы' : 'Вне нормы') : esc(s.monitor.outcomes[h.outcome])}</b><small>${roles[h.role]} · ${stamp(h.time)} МСК${h.until ? ' · срок ' + stamp(h.until) : ''}</small>${h.arrived ? '<small>' + (h.receipt_type === 'full' ? 'Доставка ' : 'Окончание приёмки ') + stamp(h.arrived) + ' · срок ' + stamp(h.due) + (h.settled ? ' · погашен ' + stamp(h.settled) : '') + '</small>' : ''}<p>${esc(h.note)}</p></div>`,
        )
        .join('')
    : ''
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
            r.review ? 'Сверить сведения' : r.history.length ? 'Обновить сведения' : 'Внести сведения',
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
  const last = r?.history.at(-1)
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
    states.pass = 'Сведения сверены'
  }
  if (r?.metric && !r.review) {
    delete states.pass
    delete states.fail
    states.measure = 'Сравнить с нормой'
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
          field('Объект или партия', 'subject', '', 'text', 'required minlength="2" maxlength="100"') +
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
        measurement +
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
          select(
            'Результат',
            'outcome',
            states,
            r?.review || r?.expiry ? 'pass' : r?.metric ? 'measure' : 'wait',
          ) +
            (r?.review || r?.vet
              ? ''
              : field(
                  r?.expiry ? 'Окончание срока годности, МСК' : 'Контрольный срок, МСК',
                  'until',
                  last?.until ? iso(last.until) : '',
                  'datetime-local',
                  'step="1"',
                )),
        ) +
        field(
          'Документ или основание',
          'note',
          '',
          'text',
          'required minlength="2" maxlength="240" placeholder="Номер документа, причина или что запросили"',
        ) +
        '<small>' +
        (r?.review
          ? 'Результат будет виден фермеру.'
          : bank
            ? 'Запись доступна только банку.'
            : 'Сведения будут видны банку.') +
        ' Используйте учебные реквизиты без персональных данных.</small>',
      'Сохранить',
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
  fields.until.required = fields.outcome.value === 'pass' && !!checkByKey(fields.ref.value)?.expiry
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
  const rows = controlRows().filter((r) => r.manual && r.shipment === id)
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

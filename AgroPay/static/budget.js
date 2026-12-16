'use strict'
const budgetLabels = (h) => ({
  ...Object.fromEntries(Object.entries(cats).filter(([key]) => key in h.shares)),
  ...Object.fromEntries(Object.entries(h.custom || {}).map(([k, x]) => [k, x.title])),
})
const pct = (x) => (x / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' %'
const fixedValue = (x, scale = 2) => {
  if (!/^\d+(?:[.,]\d+)?$/.test(x)) return null
  const [a, b = ''] = x.replace(',', '.').split('.')
  if (b.length > scale || a.length > 12) return null
  return BigInt(a + b.padEnd(scale, '0'))
}
function costOf(qty, price) {
  const q = fixedValue(qty, 6),
    v = fixedValue(price)
  if (!q || !v || (q * v) % 1000000n !== 0n || q * v >= 100000000000000000000n) return null
  return Number((q * v) / 1000000n)
}
// Same largest-remainder allocation as the engine. The server checks again on submit.
function splitLimits(total, shares) {
  const parts = Object.entries(shares).map(([k, v]) => [k, BigInt(total) * BigInt(v)])
  const result = Object.fromEntries(parts.map(([k, v]) => [k, Number(v / 10000n)]))
  const left = total - sum(Object.values(result))
  for (const [k] of parts.sort((a, b) => Number((b[1] % 10000n) - (a[1] % 10000n))).slice(0, left))
    result[k]++
  return result
}
function canBudget() {
  return free && !s.proposal && (s.status === 'ACTIVE' || (bank && s.status === 'DRAFT' && !s.signed))
}
const addExpenseButton = (style = 'outline') =>
  canBudget() ? btn(farmer ? 'Предложить статью' : 'Добавить статью', 'expense', 'Plus', style) : ''
function budgetStrip(h) {
  const labels = budgetLabels(h)
  return `<div class="budget-strip" aria-hidden="true">${Object.keys(labels)
    .filter((k) => h.shares[k])
    .map(
      (k) =>
        `<i class="cat-${k}" style="flex:${h.shares[k]}" title="${esc(labels[k])} · ${pct(h.shares[k])}"></i>`,
    )
    .join('')}</div>`
}
function budgetBreakdown(h, compare = false) {
  const labels = budgetLabels(h)
  return (
    budgetStrip(h) +
    table(
      compare
        ? 'Статья|>Доля|>Сейчас|>После согласия|>Изменение'
        : 'Статья|>Доля|>План|>Лимит|>Расход|>Остаток|*',
      Object.entries(labels).map(([k, t]) => {
        const x = h.custom?.[k],
          change = h.limits[k] - (p.limits[k] || 0)
        const label =
          catLabel(k, t) +
          (x
            ? `<small>${esc(x.product)} · ${esc(x.qty)} ${units[x.unit]} × ${money(x.price)} · ${name(x.seller)}</small>`
            : '')
        return compare
          ? row([
              label,
              pct(h.shares[k]),
              money(p.limits[k]),
              '<b>' + money(h.limits[k]) + '</b>',
              change
                ? `<b class="${change > 0 ? 'credit' : 'muted'}">${change > 0 ? '+' : ''}${money(change)}</b>`
                : '—',
            ])
          : row(
              [
                label,
                pct(h.shares[k]),
                money(s.plans[k]),
                money(h.limits[k]),
                money(s.spent[k]),
                '<b>' + money(h.limits[k] - s.spent[k]) + '</b>',
                chevron,
              ],
              'category',
              k,
            )
      }),
      compare ? 'budget-table comparison' : 'budget-table',
    )
  )
}
function terms() {
  const next = s.proposal
  const controls = canBudget()
    ? (bank
        ? btn(
            s.status === 'DRAFT' ? 'Настроить аванс' : 'Изменить доли',
            'configure',
            'SlidersHorizontal',
          )
        : btn('Изменить смету', 'request', 'SlidersHorizontal')) + addExpenseButton('primary')
    : free &&
        ((farmer && s.status === 'DRAFT' && !s.signed) || (bank && s.status === 'DRAFT' && s.signed))
      ? advanceAction()
      : ''
  const review = next
    ? `<section class="proposal">${section('Смета на согласовании · версия ' + next.version, free && s.status === 'ACTIVE' ? (bank ? btn('Отозвать предложение', 'withdraw') : btn('Принять условия', 'sign', 'Check', 'primary')) : '')}
 <small>Разовый лимит ${money(next.cap)}. Изменения вступят в силу после согласия фермера.</small>${budgetBreakdown(next, true)}</section>`
    : ''
  const tasksForFarmer =
    farmer && Object.values(s.tasks).some((t) => t.type === 'expense')
      ? section('Заявки на новые статьи') + tasks('expense')
      : ''
  return (
    title(
      'Смета и условия',
      next && bank && free && s.status === 'ACTIVE'
        ? btn('Дополнить смету', 'configure', 'Plus', 'primary')
        : controls,
    ) +
    summary([
      ['Сумма аванса', money(p.amount)],
      ['Разовый лимит', money(p.cap)],
      ['Начало закупок', date(p.start)],
      ['Последний день', date(Date.parse(p.end) - 1000)],
    ]) +
    review +
    section('Распределение аванса', phase(s.status) + '<small>Версия ' + p.version + '</small>') +
    budgetBreakdown(p) +
    tasksForFarmer +
    section('История версий', btn('Договор ' + esc(s.contract), 'conditions', 'FileText', 'link')) +
    table(
      'Версия|>Разовый лимит|' +
        Object.values(cats)
          .map((t) => '>' + esc(t))
          .join('|'),
      [...s.history]
        .reverse()
        .map((h) =>
          row(
            ['№ ' + h.version, money(h.cap), ...Object.keys(cats).map((k) => money(h.limits[k]))],
            'history',
            h.version,
          ),
        ),
    )
  )
}
function conditions(h) {
  const labels = budgetLabels(h)
  return (
    facts([
      ['Версия', h.version],
      ['Аванс', money(h.amount)],
      ['Срок, МСК', stamp(h.start) + ' — ' + stamp(h.end)],
      ['Разовый предел', money(h.cap)],
    ]) +
    (h === s.proposal
      ? budgetBreakdown(h, true)
      : budgetStrip(h) +
        facts(
          Object.keys(h.shares).map((k) => [
            catLabel(k, labels[k]),
            pct(h.shares[k]) + ' · ' + money(h.limits[k]),
          ]),
        )) +
    Object.entries(h.custom || {})
      .map(
        ([k, x]) =>
          `<div class="order-summary"><span>${esc(x.title)}<small>${esc(x.product)} · ${esc(x.sku)} · ${name(x.seller)} · ${profiles[x.profile || 'general']}</small></span><b>${money(x.plan)}</b></div>`,
      )
      .join('')
  )
}
const profiles = { general: 'Общий', food: 'Пищевая продукция', meat: 'Мясо и мясная продукция' }
function expenseSellers() {
  return Object.fromEntries(
    Object.entries(s.sellers)
      .filter(([, v]) => v.status === 'ALLOWLISTED' && !v.stale)
      .map(([k, v]) => [k, v.name]),
  )
}
function expenseInputs(approved, inline = false) {
  return grid(
    field(
      inline ? 'Название категории' : 'Название статьи',
      'title',
      '',
      'text',
      'required maxlength="56" minlength="2" placeholder="Например, Мясо"',
    ) +
      select('Поставщик', 'seller', { '': 'Выберите из реестра', ...approved }, '', 'required') +
      field(
        'Товар или услуга',
        'product',
        '',
        'text',
        'required minlength="2" maxlength="56" placeholder="Например, говядина"',
      ) +
      select('Единица измерения', 'unit', units, inline ? 'kg' : 'ha') +
      field(
        'Плановый объём',
        'qty',
        '',
        'number',
        'min="0.000001" step="0.000001" required placeholder="0"',
      ) +
      amount('Цена за единицу, ₽', 'price', '') +
      select('Профиль мониторинга', 'profile', profiles, 'general') +
      (inline
        ? field(
            'Доля аванса, %',
            'share',
            '',
            'number',
            'required min="0.01" max="100" step="0.01" placeholder="По стоимости"',
          )
        : ''),
  )
}
function expenseForm(taskId = '') {
  const task = taskId ? s.tasks[taskId] : null,
    x = task?.expense
  const approved = expenseSellers()
  if (!Object.keys(approved).length)
    return modal(
      'Новая статья',
      note('В реестре нет допущенных поставщиков. Банк может предоставить допуск в разделе «Реестр».'),
    )
  const draft = s.status === 'DRAFT'
  const donors = Object.keys(cats)
    .filter((k) => p.limits[k] > s.spent[k])
    .sort((a, b) => p.limits[b] - s.spent[b] - p.limits[a] + s.spent[a])
  if (bank && !donors.length)
    return modal('Новая статья', note('В смете нет свободного остатка для переноса.'))
  const fields = x
    ? hidden('task', taskId) +
      hidden('profile', x.profile || 'general') +
      ['title', 'product', 'qty', 'unit', 'seller'].map((k) => hidden(k, x[k])).join('') +
      hidden('price', x.price / 100) +
      facts([
        ['Статья', esc(x.title)],
        ['Профиль', profiles[x.profile || 'general']],
        ['Поставщик', name(x.seller)],
        ['Позиция', esc(x.product)],
        ['План', esc(x.qty) + ' ' + units[x.unit] + ' × ' + money(x.price)],
      ])
    : expenseInputs(approved)
  const funding = bank
    ? '<h3>Источник лимита</h3>' +
      grid(
        select(
          'Перенести из статьи',
          'donor',
          Object.fromEntries(donors.map((k) => [k, cats[k] + ' · ' + money(p.limits[k] - s.spent[k])])),
          donors[0],
        ) +
          field(
            'Доля аванса, %',
            'share',
            '',
            'number',
            'min="0.01" max="100" step="0.01" required placeholder="0,00"',
          ),
      ) +
      (!draft
        ? field(
            'Будущая потребность по исходной статье, ₽',
            'future',
            '',
            'number',
            'required min="0" step="0.01" placeholder="Укажите 0, если закупок больше нет"',
          )
        : '') +
      '<div class="funding" aria-live="polite"></div>'
    : ''
  const info = farmer
    ? 'Банк проверит заявку и предложит источник лимита. До вашего согласия смета останется прежней.'
    : draft
      ? 'Лимит переносится внутри аванса. Перед выдачей фермер примет условия.'
      : 'После согласия фермера поставщик получит допуск к статье, а позиция появится в каталоге.'
  modal(
    task ? 'Рассмотрение статьи' : farmer ? 'Предложить статью' : 'Новая статья расхода',
    form(
      farmer ? 'ASK_EXPENSE' : 'ADD_EXPENSE',
      hidden('version', p.version) +
        fields +
        '<div class="order-summary"><span>Плановая стоимость</span><b id="expense-cost">—</b></div>' +
        funding +
        '<small>' +
        info +
        '</small>',
      farmer ? 'Направить в банк' : draft ? 'Добавить в смету' : 'Передать фермеру',
    ),
  )
  updateExpense()
}
function updateExpense() {
  const f = $('#sheet form'),
    v = (k) => f.elements.namedItem(k)?.value || ''
  const plan = costOf(v('qty'), v('price'))
  $('#expense-cost').textContent = plan ? money(plan) : '—'
  const quantity = f.elements.namedItem('qty')
  quantity.setCustomValidity(
    !plan && v('price') && v('qty') ? 'Проверьте объём и цену. Итог должен быть точным до копейки.' : '',
  )
  if (farmer) return
  const donor = v('donor'),
    left = p.limits[donor] - s.spent[donor],
    share = f.elements.namedItem('share')
  if (plan && !share.dataset.manual)
    share.value = String(
      Number((BigInt(plan) * 10000n + BigInt(p.amount) - 1n) / BigInt(p.amount)) / 100,
    )
  const portion = Number(fixedValue(share.value))
  const valid = portion > 0 && portion <= p.shares[donor]
  const limits = valid
    ? splitLimits(p.amount, { ...p.shares, [donor]: p.shares[donor] - portion, extra: portion })
    : null
  const limit = limits?.extra || 0,
    after = valid ? limits[donor] - s.spent[donor] : left
  const remaining = after - Number(fixedValue(v('future')))
  const warning =
    !valid && v('share')
      ? 'Доля превышает доступную долю статьи'
      : valid && remaining < 0
        ? 'Не хватает ' + money(-remaining) + ' по статье «' + cats[donor] + '»'
        : valid && plan > limit
          ? 'Лимит меньше плана на ' + money(plan - limit)
          : ''
  share.setCustomValidity(warning)
  $('.funding').innerHTML =
    `<div><span>Лимит новой статьи</span><b>${money(limit)}</b></div><div><span>Остаток по статье «${esc(cats[donor])}»</span><b>${money(after)}</b></div>${warning ? '<p class="bad">' + esc(warning) + '</p>' : ''}`
}
function suggestProfile(el) {
  const f = el.form.elements
  if (el.name === 'profile') f.profile.dataset.edited = 'true'
  if (el.name === 'unit') f.unit.dataset.edited = 'true'
  if (!['title', 'product'].includes(el.name) || !f.profile || f.profile.dataset.edited) return
  const meat = /мяс|говядин|баранин|свинин|телятин|курятин|птиц/i.test(
    f.namedItem('title').value + ' ' + f.product.value,
  )
  f.profile.value = meat ? 'meat' : 'general'
  if (meat && !f.unit.dataset.edited) f.unit.value = 'kg'
}
function toggleCategory(add) {
  const f = $('#sheet form'),
    slot = $('#new-category')
  if (!add) {
    undoTransfer(f)
    slot.innerHTML = ''
    $('#add-category').hidden = false
    refreshDistribution()
    return
  }
  const sellers = expenseSellers()
  if (!Object.keys(sellers).length) return error('Сначала подтвердите допуск поставщика в реестре.')
  const donors = Object.keys(cats).sort((a, b) => p.limits[b] - s.spent[b] - (p.limits[a] - s.spent[a]))
  const source = Object.fromEntries(donors.map((k) => [k, cats[k]]))
  $('#add-category').hidden = true
  slot.innerHTML =
    hidden('extra', 'yes') +
    '<div class="row"><h3>Новая категория</h3>' +
    btn('Убрать', 'dropCategory', 'X', 'link') +
    '</div>' +
    expenseInputs(sellers, true) +
    grid(
      select(
        'Уменьшить долю статьи',
        'from',
        { '': 'Распределю вручную', ...source },
        sum(Object.values(allocationShares(f))) === 10000 ? donors[0] : '',
      ) +
        (s.status === 'ACTIVE'
          ? field(
              'Потребность по этой статье, ₽',
              'reserve',
              '',
              'number',
              'min="0" step="0.01" placeholder="Если нет закупок, укажите 0"',
            )
          : ''),
    ) +
    '<div class="funding" aria-live="polite" id="allocation-preview"></div>'
  refreshDistribution()
  slot.querySelector('[name=title]').focus({ preventScroll: true })
  if (slot.offsetHeight + 155 > dialog.clientHeight)
    slot.querySelector('[name=title]').scrollIntoView({ block: 'start' })
  else slot.scrollIntoView({ block: 'center' })
}
function undoTransfer(f) {
  const donor = f.dataset.donor
  if (!donor) return
  f.elements[donor].value = f.dataset.base
  f.elements[donor].readOnly = false
  delete f.dataset.donor
}
function newAllocation(f, amount, el) {
  const fields = f.elements
  const val = (k) => fields.namedItem(k).value
  const plan = costOf(val('qty'), val('price'))
  const donor = val('from')
  undoTransfer(f)
  if (el?.name === 'share') el.dataset.manual = el.value ? 'true' : ''
  if (!fields.share.dataset.manual) {
    fields.share.value =
      plan && amount
        ? String(Number((BigInt(plan) * 10000n + BigInt(amount) - 1n) / BigInt(amount)) / 100)
        : ''
  }
  const portion = Number(fixedValue(val('share')))
  if (donor) {
    const input = fields[donor]
    f.dataset.donor = donor
    f.dataset.base = input.value
    input.readOnly = true
    input.value = String((Number(fixedValue(input.value)) - portion) / 100)
  }
  if (fields.reserve) {
    const target = donor && fields['need' + donor]
    if (target && el?.name === 'reserve') target.value = fields.reserve.value
    fields.reserve.value = target ? target.value : ''
    fields.reserve.parentElement.hidden = !target
    fields.reserve.disabled = !target
  }
  return { plan, donor, portion }
}
function allocationShares(f) {
  const shares = { ...(s.proposal || p).shares }
  for (const key of Object.keys(cats)) shares[key] = Number(fixedValue(f.elements[key].value))
  return shares
}
function refreshDistribution(el) {
  const f = $('#sheet form')
  const totalAmount = f.elements.amount ? Number(fixedValue(f.elements.amount.value)) : p.amount
  const extra = f.elements.extra ? newAllocation(f, totalAmount, el) : null
  const shares = allocationShares(f)
  if (extra) shares.extra = extra.portion
  const total = sum(Object.values(shares))
  const amount = totalAmount
  const limits = total === 10000 ? splitLimits(amount, shares) : null
  let ok = !!limits
  for (const k of Object.keys(cats)) {
    const need = f.elements['need' + k]
    if (need) need.required = !!limits && limits[k] < p.limits[k]
    const short =
      !!limits && limits[k] < s.spent[k] + (need?.required ? Number(fixedValue(need.value)) : 0)
    if (short) ok = false
    const cell = $('#limit-' + k)
    cell.textContent = limits ? money(limits[k]) : '—'
    cell.classList.toggle('bad', short)
  }
  if (extra) {
    const { plan, donor, portion } = extra
    const limit = limits?.extra
    const after =
      donor && limits
        ? limits[donor] - s.spent[donor] - Number(fixedValue(f.elements['need' + donor]?.value || '0'))
        : null
    const warning =
      total !== 10000
        ? 'Сумма долей должна быть 100 %'
        : donor && shares[donor] < 0
          ? 'Доля превышает доступную'
          : after !== null && after < 0
            ? 'По статье «' + cats[donor] + '» не хватает ' + money(-after)
            : plan && limit < plan
              ? 'Не хватает ' + money(plan - limit) + ' на новую категорию'
              : !ok
                ? 'Проверьте остатки по статьям'
                : ''
    if (f.elements.reserve)
      f.elements.reserve.required = !!(donor && f.elements['need' + donor]?.required)
    ok = ok && !!plan && !!portion && !warning
    $('#allocation-preview').innerHTML =
      `<div><span>Стоимость</span><b>${money(plan)}</b></div><div><span>Лимит категории</span><b>${money(limit)}</b></div>${donor ? '<div><span>' + esc(cats[donor]) + ' · остаток сверх потребности</span><b>' + money(after) + '</b></div>' : ''}${warning ? '<p class="bad">' + esc(warning) + '</p>' : ''}`
  }
  $('#allocation-total').textContent =
    'Распределено ' + pct(total) + (total !== 10000 ? ' из 100 %' : ok ? '' : ' · проверьте остатки')
  $('#allocation-total').classList.toggle('bad', !ok)
  f.querySelector('[type=submit]').disabled = !ok
}
function configure() {
  const base = s.proposal || p
  const locked = Object.entries(base.custom || {})
    .filter(([key]) => !(key in cats))
    .map(
      ([key, item]) =>
        `<div class="pending-row">${catLabel(key, item.title)}<b>${pct(base.shares[key])} · ${money(base.limits[key])}</b></div>`,
    )
    .join('')
  const draft = s.status === 'DRAFT'
  const fields = grid(
    (draft ? amount('Аванс, ₽', 'amount', p.amount / 100) : '') +
      amount('Разовый лимит, ₽', 'cap', base.cap / 100) +
      (draft ? when('Начало, МСК', 'start', p.start) + when('Конец, МСК', 'end', p.end) : ''),
  )
  const rows = Object.entries(cats)
    .map(
      ([k, t]) =>
        `<div class="budget-row ${draft ? 'draft' : ''}"><div>${catLabel(k, t)}<b id="limit-${k}"></b></div>${amount('Доля, %', k, base.shares[k] / 100)}${draft ? '' : field('Потребность, ₽', 'need' + k, s.proposal_needs?.[k] == null ? '' : s.proposal_needs[k] / 100, 'number', 'min="0" step="0.01"')}</div>`,
    )
    .join('')
  modal(
    draft ? 'Условия выдачи' : 'Изменить смету',
    form(
      draft ? 'CONFIG' : 'PROPOSE',
      hidden('version', p.version) +
        (s.proposal
          ? hidden('replaces', base.version) +
            note(
              'Версия ' +
                base.version +
                ' на согласовании. После отправки её заменит версия ' +
                (base.version + 1) +
                '. Фермеру потребуется принять все изменения.',
            )
          : '') +
        fields +
        '<div class="row allocation-heading"><h3>Распределение аванса</h3><div id="add-category">' +
        btn('Добавить категорию', 'addCategory', 'Plus', 'link') +
        '</div><span id="allocation-total" aria-live="polite"></span></div>' +
        rows +
        locked +
        '<div id="new-category"></div>' +
        (draft
          ? ''
          : '<small>При снижении лимита укажите оставшуюся потребность до конца сезона, включая нулевую.</small>'),
      draft ? 'Сохранить условия' : s.proposal ? 'Заменить предложение' : 'Передать фермеру',
    ),
  )
  refreshDistribution()
}

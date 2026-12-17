'use strict'
const searchFilter = (hint) =>
  `<label class="search-field">Поиск<span>${icon('Search')}<input name="query" type="search" autocomplete="off" value="${esc(filters.query || '')}" placeholder="${esc(hint)}"></span></label>`
const matchesQuery = (...texts) =>
  texts
    .join(' ')
    .toLocaleLowerCase('ru')
    .includes((filters.query || '').trim().toLocaleLowerCase('ru'))
const resetFilters = () => btn('Сбросить', 'reset', 'RotateCcw', 'quiet')
const registerInfo = (items) =>
  `<div class="register-info">${items.map(([key, value]) => `<div>${key} <b>${value}</b></div>`).join('')}</div>`
const orderSummary = (x) =>
  `<div class="order-summary"><span>${esc(x.product)}<small>${name(x.seller)} · ${esc(x.qty)} ${units[x.unit]} × ${money(x.price)}${x.sku ? ' · ' + esc(x.sku) : ''}</small></span><b>${money(x.plan)}</b></div>`
function taskPage() {
  const all = Object.values(s.tasks)
  const open = all.filter((t) => !t.resolved)
  return (
    title('Обращения') +
    registerInfo([
      ['В работе', open.length],
      ['Срок истёк', open.filter((t) => Date.parse(t.due) < Date.parse(s.time)).length],
      ['Закрыто', all.length - open.length],
    ]) +
    tasks()
  )
}
function updateInvoice() {
  const rows = [...document.querySelectorAll('#lines .line')]
  const amounts = rows.map((r, index) => {
    const item = r.querySelector('[name=item]').value
    const cost = costOf(r.querySelector('[name=qty]').value, r.querySelector('[name=price]').value)
    r.querySelector('.line-caption').textContent =
      index + 1 + '. ' + (s.catalog[item]?.name || 'Позиция счёта')
    r.querySelector('.line-cost').textContent = money(cost)
    return cost
  })
  $('#invoice-total').textContent = money(amounts.every(Boolean) ? sum(amounts) : null)
  $('#sheet [data-act=delLine]').disabled = rows.length === 1
  $('#sheet [data-act=addLine]').disabled = rows.length >= 30
}
function chooseInvoiceCategory(k) {
  const row = $('#lines .line')
  if (!row || $('#lines').children.length !== 1) return
  const current = row.querySelector('[name=item]')
  if (current.value && current.dataset.autofill !== current.value) return
  const sku = Object.keys(s.catalog).find((key) => s.catalog[key].cat === k)
  if (!sku) return
  current.value = sku
  current.dataset.autofill = sku
  const item = s.catalog[sku]
  row.querySelector('[name=unit]').value = item.unit
  row.querySelector('[name=price]').value = item.price / 100
  row.querySelector('[name=qty]').value = k.startsWith('EXT') ? item.plan : 1
  updateInvoice()
}
document.addEventListener('change', (event) => {
  if (event.target.id === 'invoice-file') loadInvoice(event.target)
})
function paymentBalance() {
  const field = $('dialog [name=amount]')
  if (!field || !$('#payment-available')) return
  const k = field.form.elements.cat?.value ?? s.invoices[field.form.elements.invoice.value]?.cat
  const max = s.available[k] || 0
  const amount = Number(fixedValue(field.value))
  const diff = max - amount
  $('#payment-available').innerHTML =
    `<span>К оплате по статье <b>${money(max)}</b></span><span class="${diff < 0 ? 'bad' : ''}">${diff < 0 ? 'Превышение' : 'После оплаты в кошельке'} <b>${money(diff < 0 ? -diff : s.balance - amount)}</b></span>`
}
document.addEventListener('input', (e) => {
  const el = e.target
  if (el.matches('.filters [name=query]')) {
    const caret = el.selectionStart
    filters.query = el.value
    render()
    const input = $('.filters [name=query]')
    input.focus({ preventScroll: true })
    input.setSelectionRange(caret, caret)
    return
  }
  const k = el.form?.elements.namedItem('kind')?.value
  if (['ADD_EXPENSE', 'ASK_EXPENSE', 'PROPOSE', 'CONFIG'].includes(k)) suggestProfile(el)
  if (k === 'ADD_EXPENSE' || k === 'ASK_EXPENSE') {
    if (el.name === 'share') el.dataset.manual = el.value ? 'true' : ''
    updateExpense()
  }
  if (k === 'PROPOSE' || k === 'CONFIG') refreshDistribution(el)
  if (k === 'PAY') paymentBalance()
  if (k === 'INVOICE') updateInvoice()
})
function receiptHeader(e) {
  const blocked = e.result === 'REJECTED'
  const change = e.before - e.after
  const label = change > 0 ? 'Списано' : change < 0 ? 'Зачислено' : 'Сумма заявки'
  return `<div class="receipt-top ${blocked ? 'decline' : ''}"><div><small>${label}</small><b>${money(Math.abs(change) || e.amount)}</b></div>${verdict(e)}</div>`
}
function receipt(e) {
  return (
    receiptHeader(e) +
    `<div class="explanation"><b>${esc(e.id)}</b><span>${esc(e.code)}</span><p>${esc(e.text)}</p></div>` +
    facts([
      ['Кошелёк', money(e.before) + ' → ' + money(e.after)],
      cats[e.cat] && ['Расход по статье', money(e.spent_before[e.cat]) + ' → ' + money(e.spent[e.cat])],
      e.receipt && ['Исходная квитанция', esc(e.receipt.text)],
    ])
  )
}

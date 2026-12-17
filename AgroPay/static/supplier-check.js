const checkInnButton = () => btn('Проверить ИНН', 'checkInn', 'Search')
const supplierResultBox = '<div id="supplier-result" aria-live="polite"></div>'

function innInput(value = '') {
  return field('ИНН поставщика', 'inn', value, 'text',
    'required inputmode="numeric" autocomplete="off" list="supplier-inns" placeholder="Например, 0000000025"') +
    '<datalist id="supplier-inns">' +
    Object.values(s.sellers).map(v => `<option value="${esc(v.inn)}">${esc(v.name)}</option>`).join('') +
    '</datalist>'
}

function checkInn() {
  modal('Проверка поставщика',
    '<form data-action="supplier_check">' + hidden('kind', 'SUPPLIER_CHECK') +
    '<small>Поиск по реестру этого запуска и локальному справочнику компаний.</small>' +
    grid(innInput(s.sellers[filters.seller]?.inn) +
      select('Статья расходов', 'cat', { '': 'Показать все статьи', ...cats }, filters.cat)) +
    '<button type="submit" class="primary">' + icon('Search') + 'Проверить</button>' +
    supplierResultBox + '</form>')
  $('#sheet [name=inn]').focus({ preventScroll: true })
}

function checkPayee(form) {
  const { inn, cat } = form.elements
  if (inn.reportValidity()) api({ action: 'supplier_check', inn: inn.value, cat: cat.value })
}

function showSupplierResult(info, query) {
  const box = $('#supplier-result')
  if (!box || !dialog.open) return
  const f = box.closest('form').elements
  if (f.inn.value !== query.inn || f.cat.value !== query.cat) return
  $('#error').replaceChildren()
  box.innerHTML = supplierCard(info, f)
  box.scrollIntoView({ block: 'nearest' })
}

function supplierCard(info, f) {
  if (info.status === 'INVALID')
    return note('Проверьте ИНН. Нужно 10 или 12 цифр с верной контрольной суммой.', 'bad')
  if (info.status === 'UNKNOWN')
    return note('ИНН не найден в локальном справочнике и реестре. Определить статью расходов не удалось.')

  const labels = {
    ALLOWLISTED: 'Допущен банком', PENDING: 'На рассмотрении',
    REVOKED: 'Допуск отозван', REFERENCE: 'Только справочно',
  }
  const approved = info.status === 'ALLOWLISTED'
  const reference = info.status === 'REFERENCE'
  const mismatch = info.matches === false
  const title = info.seller ? info.seller + ' · ' + info.name : info.name
  const details = facts([
    ['ИНН', esc(info.inn)],
    reference && ['Основной ОКВЭД', esc(info.okved)],
    reference && ['Регион', esc(info.region)],
    ['Статьи расходов', info.cats.map(k => catLabel(k)).join(' ')],
  ])
  let message = ''
  if (info.cat) {
    const category = esc(cats[info.cat] || 'Прочее')
    message = mismatch ? 'Статья «' + category + '» не входит в профиль поставщика.' :
      'Статья «' + category + '» соответствует профилю поставщика.'
  }
  if (reference) message += ' Данные справочника, ' + esc(info.period) + '. Платежи этой компании недоступны.'
  else if (!approved) message += ' Оплата недоступна без действующего допуска банка.'

  let buttons = ''
  if (f.kind.value === 'PAY') {
    if (f.invoice.value && (f.seller.value !== info.seller || f.address.value !== info.address)) {
      message += ' Реквизиты получателя не совпадают. Сверьте их со счётом.'
      return section(esc(title)) + details + note(message, 'bad')
    }
    if (approved && !f.invoice.value) {
      buttons = info.cats.map(k => btn('Подставить · ' + esc(cats[k]), 'applyPayee', '', 'outline', k)).join('')
    }
  } else if (info.seller && !mismatch) {
    buttons = btn('Счета поставщика', 'supplierInvoices', 'Invoice', 'outline', info.seller)
  }
  return section(esc(title), status(labels[info.status], approved ? '' : info.status === 'REVOKED' ? 'bad' : 'wait')) +
    details + (message ? note(message, mismatch || info.status === 'REVOKED' ? 'bad' : approved ? 'ok' : '') : '') +
    (buttons ? actions(buttons) : '')
}

function applyPayee(form, cat) {
  const f = form.elements
  const inn = f.inn.value.replace(/\s/g, '')
  const key = Object.keys(s.sellers).find(k => s.sellers[k].inn === inn)
  const seller = s.sellers[key]
  if (f.invoice.value || seller?.status !== 'ALLOWLISTED' || !seller.cats.includes(cat)) return
  f.inn.value = inn
  f.seller.value = key
  f.address.value = seller.address
  f.cat.value = cat
  paymentCategoryHint()
  paymentBalance()
  $('#supplier-result').innerHTML = note('Реквизиты заполнены. ' + name(key) + ' · ' + esc(cats[cat]), 'ok')
}

document.addEventListener('input', e => {
  if (['inn', 'seller', 'address', 'cat'].includes(e.target.name)) {
    e.target.form?.querySelector('#supplier-result')?.replaceChildren()
  }
})

const views = {
  home,
  invoices,
  registry,
  terms,
  monitor: monitorPage,
  tasks: taskPage,
  journal,
  analytics,
  report,
  demo,
  runs,
}
const mobileMenu = matchMedia('(max-width: 980px)')
let compactMenu = false
try {
  compactMenu = JSON.parse(localStorage.getItem('agropay.sidebar'))?.compact === true
} catch {
  // Keep the menu usable when browser storage is blocked or corrupt.
}
function updateMenu() {
  const compact = !mobileMenu.matches && compactMenu
  document.body.classList.toggle('rail-compact', compact)
  const toggle = $('.rail-toggle')
  if (!toggle) return
  toggle.title = mobileMenu.matches ? 'Закрыть меню' : compact ? 'Развернуть меню' : 'Свернуть меню'
  toggle.setAttribute('aria-label', toggle.title)
  toggle.setAttribute('aria-expanded', String(!compact))
  // Keep the selected section in view on short displays, including after a re-render.
  $('nav .active')?.scrollIntoView({ block: 'nearest' })
}
function toggleRail() {
  if (mobileMenu.matches) return
  compactMenu = !compactMenu
  updateMenu()
  try {
    localStorage.setItem('agropay.sidebar', JSON.stringify({ compact: compactMenu }))
  } catch {
    // The choice still applies to this session.
  }
}
function setDrawer(open) {
  if (document.body.classList.contains('menu') === open) return
  document.body.classList.toggle('menu', open)
  const opener = $('header [data-act=menu]')
  opener.setAttribute('aria-expanded', String(open))
  $('main').inert = open
  if (mobileMenu.matches) (open ? $('.rail-toggle') : opener).focus({ preventScroll: true })
}
mobileMenu.addEventListener('change', () => {
  setDrawer(false)
  updateMenu()
})
function render() {
  if (!allowedPages().includes(page)) page = allowedPages()[0]
  const previous = $('main')
  $('#app').innerHTML = layout(views[page]())
  updateMenu()
  animateView(previous)
  document.title = 'AgroPay · ' + (page === 'analytics' ? insightNames[insight] : pages[page][1])
}
// A filter or a calendar selection also replaces the DOM. Only animate a new view or series.
const chartObserver = new IntersectionObserver((entries, observer) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue
    entry.target.classList.add('revealed')
    observer.unobserve(entry.target)
  }
}, { rootMargin: '12px 0px' })
function animateView(previous) {
  chartObserver.disconnect()
  const main = $('main')
  const tab = page === 'analytics' ? insight : ''
  const range = { map: cal.period, flow: series + flowPeriod, prices: increase }[tab] || ''
  main.dataset.tab = tab
  main.dataset.range = range
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return

  const pageChanged = previous?.dataset.page !== page
  const tabChanged = previous?.dataset.tab !== tab
  if (pageChanged) {
    main.classList.add('enter-page')
    const from = previous && $(`nav [data-value="${navigationRoot(previous.dataset.page)}"]`)
    const active = $('nav .active')
    if (from && active) {
      active.style.setProperty('--travel', from.offsetTop - active.offsetTop + 'px')
      active.classList.add('enter-nav')
    }
  } else if (tabChanged) {
    const tabs = Object.keys(insightNames)
    const forward = tabs.indexOf(tab) > tabs.indexOf(previous.dataset.tab)
    main.style.setProperty('--shift', forward ? '12px' : '-12px')
    main.classList.add('enter-tab')
  } else if (range === previous.dataset.range) return

  if (!pageChanged && !tabChanged && tab === 'prices') {
    const old = previous.querySelectorAll('.twin-track i')
    main.querySelectorAll('.twin-track i').forEach((bar, index) => {
      bar.style.setProperty('--old-width', old[index].style.width)
      bar.classList.add('resize-bar')
    })
    return
  }
  const charts = '.cal-donut, .week-bars, .cal-compare, .gridlines, .composition, .ranking-track, .twin-track, .limits, .budget-card'
  main.querySelectorAll(charts).forEach((chart) => {
    // Start visible charts before the first paint, including when switching series.
    const rect = chart.getBoundingClientRect()
    if (rect.top < innerHeight && rect.bottom > 0) chart.classList.add('revealed')
    else chartObserver.observe(chart)
  })
}
function go(key, initialFilters = {}) {
  dialog.close()
  page = key
  filters = initialFilters
  render()
  window.scrollTo(0, 0)
}
function error(text) {
  const msg = note(esc(text), 'bad')
  if (dialog.open) {
    $('#error').innerHTML = msg
    $('#error').scrollIntoView({ block: 'nearest' })
  } else if (!s) $('#app').innerHTML = msg + btn('Повторить', 'retry')
  else $('main').insertAdjacentHTML('afterbegin', msg + btn('Обновить', 'retry'))
}
function toast(t) {
  $('#toast').textContent = t
  $('#toast').hidden = false
  clearTimeout(last)
  last = setTimeout(() => ($('#toast').hidden = true), 2500)
}
async function finishSplash() {
  const splash = $('#splash')
  if (!splash) return
  // The landscape can keep moving during a slow request. Only wait for the short reveal.
  const finished = (el) => Promise.allSettled(el.getAnimations().map((a) => a.finished))
  await finished($('.splash-track span'))
  splash.classList.add('leaving')
  finished(splash).then(() => splash.remove())
}
async function api(b = null, to = null) {
  if (document.body.classList.contains('busy')) return
  document.body.classList.add('busy')
  const timer = s && setTimeout(() => toast('Загружаем данные…'), 400)
  try {
    const r = await fetch(
      b ? '/api/action' : '/api/state',
      b
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...b, run: s.id, role }),
          }
        : {},
    )
    const data = await r.json()
    if (!r.ok) throw Error(data.error === 'INVALID_REQUEST' ? 'Проверьте значения полей.' : data.error)
    if (!s) await finishSplash()
    if (b?.action === 'supplier_check') return showSupplierResult(data, b)
    if (b?.action === 'preview') return preview(data.event, b, data.s.invoices)
    const copyRefusal = b?.action === 'new' && b.type === 'copy' && !free &&
      (dialog.open ? $('#sheet [data-copy-invoice]')?.dataset.copyInvoice :
        page === 'demo' && s.events.at(-1)?.code === 'CATEGORY_LIMIT' && s.events.at(-1).invoice)
    const retryInvoice = b?.kind === 'SIGN' && data.event?.code === 'OK_SIGN'
      ? s.tasks[s.proposal_task]?.invoice : ''
    if (s?.id !== data.s.id) resetCalendar()
    if (b?.action === 'execute' && ['PAY', 'REFUND'].includes(data.event?.kind)) focusPayment(data.event)
    state = data
    ;({ s, role } = data)
    p = s.policy
    cats = s.categories
    free = s.mode === 'FREE'
    farmer = role === 'farmer'
    bank = role === 'bank'
    supplier = role === 'supplier'
    if (
      b?.action === 'execute' &&
      [
        'ADD_EXPENSE',
        'ASK_EXPENSE',
        'CONFIG',
        'PROPOSE',
        'INVOICE',
        'FARM_CHECK',
        'BANK_CHECK',
        'VERIFY_DELIVERY',
      ].includes(b.kind) &&
      data.event.result === 'REJECTED' &&
      dialog.open
    ) {
      if (b.kind === 'PROPOSE' && b.task) {
        dialog.close()
        go('tasks')
        return error(data.event.text + ' Откройте обращение заново для пересчёта.')
      }
      $('#sheet [name=key]').value = id()
      render()
      return error(data.event.text)
    }
    const resumePayment = b?.kind === 'ASK_EXPENSE' && $('#sheet [data-act=resumePayment]')
    dialog.close()
    if (b?.action === 'role') to = supplier ? 'invoices' : 'home'
    if (to) go(to)
    else render()
    if (copyRefusal && farmer) {
      if (!purchaseBlock(s.invoices[copyRefusal])) return request(copyRefusal)
    }
    if (b?.action === 'execute') {
      if (!supplier && b.kind === 'PAY') eventDetails(data.event)
      else
        modal(
          'Результат операции',
          decision(data.event) + '<footer>' +
            (resumePayment ? btn('К платежу', 'resumePayment') : '') +
            (retryInvoice ? btn('Новый платёж · ' + esc(retryInvoice), 'pay', '', 'outline', retryInvoice) : '') +
            btn('Готово', 'close', '', 'primary') + '</footer>',
        )
    }
  } catch (err) {
    $('#splash')?.remove()
    error(
      err instanceof TypeError
        ? 'Не удалось получить данные. Проверьте соединение и обновите страницу.'
        : err.message,
    )
    if (err instanceof TypeError) console.error(err)
  } finally {
    clearTimeout(timer)
    document.body.classList.remove('busy')
  }
}
function act(a, v, trigger) {
  setDrawer(false)
  switch (a) {
    case 'checkInn':
      return checkInn()
    case 'checkPayee':
      return checkPayee(trigger.form)
    case 'applyPayee':
      return applyPayee(trigger.form, v)
    case 'supplierInvoices':
      return go('invoices', { seller: v, cat: $('#sheet [name=cat]').value })
    case 'downloadInvoice':
      return downloadInvoice(v)
    case 'controlDemo':
      return api({ action: 'monitor_demo' }, 'monitor')
    case 'aboutChecks':
      return aboutChecks()
    case 'check':
      return checkDetails(v)
    case 'newCheck':
      return editCheck(v)
    case 'showChecks':
      filters.status = v
      render()
      return $(`[data-act="showChecks"][data-value="${v}"]`)?.focus({ preventScroll: true })
    case 'purchases':
      return go('invoices', { stage: v })
    case 'invoiceFilter':
    case 'logFilter':
      if (a === 'invoiceFilter') filters.stage = v
      else {
        delete filters.fromAnalytics
        delete filters.group
        delete filters.kind
        delete filters.result
        Object.assign(filters, logTabs[v].query)
      }
      render()
      return $(`[data-act="${a}"][data-value="${v}"]`).focus({ preventScroll: true })
    case 'openMonitor':
      return go('monitor', v ? { status: v } : {})
    case 'menu':
      return setDrawer(true)
    case 'toggleRail':
      return toggleRail()
    case 'close':
      if (dialog.dataset.view === 'ASK_EXPENSE' && $('#sheet [data-act=resumePayment]'))
        return act('resumePayment')
      return dialog.close()
    case 'retry':
      return api()
    case 'go':
      if (v === 'analytics') insight = 'map'
      return go(v)
    case 'month':
    case 'mapPeriod':
    case 'calDay':
    case 'calWeek':
    case 'calPeriod':
    case 'calEntry':
      return selectCalendar(a, v)
    case 'insight':
      insight = v
      if (page !== 'analytics') return go('analytics')
      render()
      window.scrollTo(0, 0)
      return document
        .querySelector('[data-act="insight"][aria-pressed=true], .map-title summary')
        ?.focus({ preventScroll: true })
    case 'series':
    case 'flowPeriod':
    case 'increase':
      if (a === 'increase') increase = v
      else if (a === 'flowPeriod') flowPeriod = v
      else series = v
      render()
      return document
        .querySelector(`[data-act="${a}"][aria-pressed=true]`)
        .focus({ preventScroll: true })
    case 'trace':
      page = 'journal'
      filters = { ...JSON.parse(v), fromAnalytics: true }
      render()
      return window.scrollTo(0, 0)
    case 'reset':
      return go(page)
    case 'role':
      return chooseRole()
    case 'pay':
      return pay(v)
    case 'manualPay':
      return manualPay(v)
    case 'paymentExpense':
      booking = Object.fromEntries(new FormData($('#sheet form')))
      return expenseForm('', true)
    case 'resumePayment':
      pay(booking.invoice, booking)
      return ($('#payment-cat') || $('#sheet [name=invoice]'))?.focus()
    case 'editPay':
      return pay(booking.invoice, { ...booking, keyField: booking.key })
    case 'checkInvoice':
      return api({ ...booking, action: 'preview', invoice: v, revision: Number(trigger.dataset.revision) })
    case 'confirm':
      return api({ ...booking, action: 'execute' })
    case 'calCategory':
      return mapCategory(v)
    case 'category':
      return category(v)
    case 'invoice':
      return invoice(v)
    case 'event':
      return eventDetails(s.events[+v - 1])
    case 'shipment':
      return invoice(s.paid[v].invoice)
    case 'deliveryIssue':
      return deliveryIssue(v)
    case 'request':
      return request(v)
    case 'expense':
      return expenseForm(v)
    case 'withdraw':
      return modal(
        'Отозвать предложение',
        note(
          'Согласование версии ' + s.proposal.version + ' будет отменено. Действующая смета сохранится.',
        ) + form('WITHDRAW', hidden('version', s.proposal.version), 'Отозвать'),
      )
    case 'history':
      return modal('Условия · версия ' + v, conditions(s.history.find((h) => h.version === Number(v))))
    case 'addCategory':
    case 'dropCategory':
      return toggleCategory(a === 'addCategory')
    case 'configure':
      return configure(v)
    case 'resolve':
      return resolve(v)
    case 'conditions':
      return modal('Условия', conditions(p))
    case 'sign':
      return modal(
        'Принять условия',
        conditions(s.proposal || p) +
          form('SIGN', hidden('version', (s.proposal || p).version), 'Принять условия'),
      )
    case 'issue':
      return modal('Выдача аванса', conditions(p) + form('ISSUE', '', 'Выдать аванс'))
    case 'hold':
      return modal(
        s.hold ? 'Снять запрет' : 'Заморозка',
        note(
          s.hold
            ? s.status === 'EXPIRED'
              ? 'Срок истёк. После снятия запрета остаток поступит банку.'
              : 'Платежи снова станут доступны. Отклонённые заявки нужно подать заново.'
            : 'Оплаты и возвраты будут приостановлены. Срок закупок продолжит идти.',
        ) + form(s.hold ? 'UNFREEZE' : 'FREEZE', comment(), s.hold ? 'Снять запрет' : 'Заморозить'),
      )
    case 'permit': {
      const revoked = s.sellers[v].status === 'ALLOWLISTED'
      return modal(
        name(v),
        facts([
          ['ИНН', s.sellers[v].inn],
          ['Получатель', s.sellers[v].address],
        ]) +
          form(
            revoked ? 'REVOKE_SUPPLIER' : 'ALLOW',
            hidden('seller', v) + comment(),
            revoked ? 'Отозвать допуск' : 'Подтвердить допуск',
          ),
      )
    }
    case 'new':
      return api({ action: 'new', type: v }, v === 'copy' && page === 'invoices' ? 'invoices' : 'home')
    case 'open':
      return api({ action: 'open', value: v }, 'home')
    case 'seasonMenu':
      return modal('Контрольный прогон',
        '<p>Выберите данные для сверки. Текущий запуск сохранится.</p>' +
        actions(btn('Весь сезон', 'season', 'Wheat', 'outline', 'main') +
          btn('С возвратом топлива', 'season', 'Fuel', 'outline', 'refund')))
    case 'season':
      return api({ action: 'season', variant: v }, 'demo')
    case 'scenario':
      return api({ action: 'scenario', number: +v }, 'demo')
    case 'step':
    case 'finish':
      return api({ action: 'step', step: s.step, all: a === 'finish' }, 'demo')
    case 'invoiceNew':
      return invoiceNew()
    case 'addLine':
      $('#lines').insertAdjacentHTML('beforeend', newLine())
      $('#lines .line:last-child input').focus()
      return updateInvoice()
    case 'delLine':
      if ($('#lines').children.length > 1) $('#lines').lastElementChild.remove()
      return updateInvoice()
    case 'submitDoc':
      return docForm(v, 'SUBMIT')
    case 'correct':
      return docForm(v, 'DELIVERY_CORRECTION')
    case 'refund':
      return docForm(v, 'REFUND')
    case 'accept': {
      const d = s.pending[v]
      return modal(
        'Приёмка партии',
        note('При отправке УПД система сверила товар, объём и сумму с оплатой. Подтвердите только фактически полученную партию.', 'ok') +
        facts([
          ['УПД', esc(v)],
          ['Партия', esc(d.batch)],
          ['Товар', esc(s.catalog[d.item].name)],
          ['Объём', esc(d.qty) + ' ' + esc(units[d.unit] || d.unit)],
          ['Сумма', money(d.amount)],
        ]) +
          (checkByKey('food:' + v) ? shipmentChecks(d.payment) : '') +
          form('ACCEPT', hidden('ref', v), 'Товар получен',
            'execute', link('Сообщить о проблеме', 'deliveryIssue', d.payment)),
      )
    }
  }
}
dialog.addEventListener('cancel', (e) => {
  if (dialog.dataset.view === 'ASK_EXPENSE') {
    e.preventDefault()
    act('close')
  }
})
document.addEventListener('click', (e) => {
  if (e.target.closest('.report-menu a')) closeMapMenus(true)
  else if (!e.target.closest('.map-menu')) closeMapMenus()
  if (e.target.dataset.slice) return mapCategory(e.target.dataset.slice)
  const el = e.target.closest('[data-act]')
  if (el) act(el.dataset.act, el.dataset.value, el)
  else if (!e.target.closest('aside')) setDrawer(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    setDrawer(false)
    closeMapMenus(true)
  }
  if (e.target.matches('tr[data-act]') && ['Enter', ' '].includes(e.key)) {
    e.preventDefault()
    e.target.click()
  }
})
document.addEventListener('change', (e) => {
  const el = e.target,
    n = el.name,
    x = el.value
  if (el.closest('.filters')) {
    if (n === 'query') return
    if (n === 'result') {
      delete filters.group
      delete filters.kind
    }
    filters[n] = x
    render()
    return
  }
  if (!el.form) return
  const f = el.form.elements,
    k = f.kind.value
  if (n === 'op') updateMetric(x)
  if (n === 'outcome' || n === 'receipt_type') syncCheckDate()
  if (k === 'INVOICE' && n === 'cat') chooseInvoiceCategory(x)
  if (k === 'PAY' && n === 'cat') paymentCategoryHint()
  if (n === 'value' && el.form.dataset.action === 'role') showSeller()
  if (n === 'invoice' && k === 'REQUEST') updateRequestGap()
  if (n === 'invoice' && k === 'PAY') {
    if (f.fromInvoice) pay(x)
    else manualPay(x, { invoice: x })
  }
  if (n === 'seller' && k === 'PAY' && s.sellers[x]) {
    f.inn.value = s.sellers[x].inn
    f.address.value = s.sellers[x].address
  }
  if (n === 'item' && k === 'INVOICE' && s.catalog[x]) {
    const line = el.closest('.line')
    line.querySelector('[name=unit]').value = s.catalog[x].unit
    line.querySelector('[name=price]').value = s.catalog[x].price / 100
    updateInvoice()
  }
  if ((n === 'item' || n === 'qty') && ['SUBMIT', 'DELIVERY_CORRECTION'].includes(k)) {
    const d = s.docs[f.ref.value],
      l = d || outstandingLines(s.paid[f.ref.value]).find((line) => line.item === f.namedItem('item').value)
    f.unit.value = l.unit
    if ($('#doc-info'))
      $('#doc-info').innerHTML =
        esc(s.catalog[l.item]?.name || l.item) + ' · ' + esc(l.qty) + ' ' + esc(units[l.unit] || l.unit)
    if (n === 'item') f.qty.value = l.qty
    const q = fixedValue(f.qty.value, 6),
      full = fixedValue(String(l.qty), 6)
    if (q && full && (q * BigInt(l.amount)) % full === 0n) {
      const cents = (q * BigInt(l.amount)) / full
      f.amount.value = String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0')
      f.qty.setCustomValidity('')
    } else {
      f.amount.value = ''
      f.qty.setCustomValidity('Укажите объём с точной стоимостью в копейках.')
    }
  }
})
document.addEventListener('submit', (e) => {
  e.preventDefault()
  const f = e.target,
    b = Object.fromEntries(new FormData(f))
  b.action = f.dataset.action
  for (const k of ['start', 'end', 'until', 'arrived', 'settled'])
    if (f.elements[k]?.type === 'datetime-local' && b[k]) b[k] += '+03:00'
  if (b.kind === 'PAY') b.key = b.keyField
  if (b.kind === 'INVOICE') {
    b.lines = Array.from(f.querySelectorAll('.line'), (line) =>
      Object.fromEntries([...line.querySelectorAll('input')].map((i) => [i.name, i.value])),
    )
  }
  api(b)
})
api()

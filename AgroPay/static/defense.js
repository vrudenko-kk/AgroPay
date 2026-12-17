'use strict'
const byId = (id) => document.getElementById(id)
function presentation() {
  const { events, audit, policy, verified, speech, source } = JSON.parse(byId('data').textContent)
  if (verified !== 42 || speech.length !== 9 || !speech.every(line => line.trim())) {
    throw new Error('Неполный показ')
  }
  const escapeText = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  const main = audit.MAIN,
    refund = audit.REFUND
  if ([main, refund].some(branch => branch.balance !== 0 || branch.delta !== 0 || branch.errors.length)) {
    throw new Error('Сверка не завершена')
  }
  function rub(x) {
    if (!Number.isSafeInteger(x)) throw new Error('Ожидалась сумма в копейках')
    return (x / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽'
  }
  const num = (x) => x.toLocaleString('ru-RU')
  const clock = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0')
  const stamp = (time) =>
    new Date(time).toLocaleString('ru-RU', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/Moscow',
    })
  const t = events.T014,
    room = policy.limits.FERT - t.category_spent
  const table = (rows) =>
    `<div class="numbers">${rows.map(([label, amount]) => `<div>${label}<b>${amount}</b></div>`).join('')}</div>`
  function log(...ids) {
    return `<div class="log">${ids
      .map((id) => {
        const e = events[id]
        const delta = e.after - e.before
        const action = delta < 0 || (e.kind === 'PAY' && e.code === 'FROZEN')
          ? 'Списано' : delta > 0 ? 'Зачислено' : 'Движение'
        const title = e.code === 'CATEGORY_LIMIT' ? 'Превышен лимит на удобрения' : e.text.split('.')[0]
        const refs = [e.invoice, e.seller, e.code].filter(Boolean).join(' · ')
        const amount = e.kind === 'DELIVERY_CORRECTION' ? 'Сумма корректировки' : 'Сумма заявки'
        const request = e.amount && !delta ? ` ${amount} ${rub(e.amount)}.` : ''
        const posting = e.postings.length ? 'Проводка ' + escapeText(e.postings.join(', ')) : 'Без проводки'
        return `<details><summary>
          <span>${id}<small>${stamp(e.time)}</small></span>
          <span>${escapeText(title)}<small>${escapeText(refs)}</small></span>
          <span><small>${action}</small>${rub(Math.abs(delta))}</span>
          <span><small>В кошельке</small>${rub(e.after)}</span>
        </summary><p>${escapeText(e.text)}${request} До операции ${rub(e.before)}. ${action} ${rub(Math.abs(delta))}. ${posting}.</p></details>`
      })
      .join('')}</div>`
  }
  const bar = (label, value, max) =>
    `<div class="bar"><span>${label}</span><i><span style="width:${(100 * value) / max}%"></span></i><b>${rub(value)}</b></div>`
  const speakers = [4, 2, 2, 1, 1, 3, 3, 3, 4]
  const phases = [
    [
      40,
      'Задача',
      'Почему банк отклонил покупку удобрений?',
      () =>
        table([
          ['В кошельке', rub(t.before)],
          ['Счёт за тонну', rub(t.amount)],
          ['Доступно по статье', rub(room)],
        ]) +
        bar('Запрос', t.amount, t.amount) +
        bar('Можно оплатить', room, t.amount) +
        `<p>Не хватает <b>${rub(t.amount - room)}</b>. Фермер может запросить пересмотр сметы до оплаты.</p>`,
    ],
    [
      80,
      'Условия',
      'Кто отвечает за закупку?',
      () =>
        table([
          ['Аванс', rub(policy.amount)],
          ['Разовый лимит', rub(policy.cap)],
          ['Последний день', '31 мая 2027'],
        ]) +
        `<dl><dt>Банк</dt><dd>Задаёт срок, четыре лимита и допуски. Рассматривает спорные позиции.</dd><dt>Фермер</dt><dd>Принимает условия, подтверждает перевод и отдельно принимает партию.</dd><dt>Поставщик</dt><dd>Выставляет счёт, передаёт УПД и оформляет возврат.</dd></dl><p>Учебный реестр не подтверждает проверку продавца в ФНС.</p>`,
    ],
    [
      140,
      'Покупка',
      'Почему счёт за семена оплачен один раз?',
      () =>
        log('P001', 'T002', 'T003', 'T004') +
        `<p>После P001 на семена остаётся ${rub(policy.limits.SEEDS - events.P001.category_spent)}. Один ключ возвращает исходную квитанцию. Новый ключ не позволяет повторно оплатить тот же счёт.</p>`,
    ],
    [
      180,
      'Допуск и лимиты · MAIN',
      'Что изменилось после отзыва допуска?',
      () =>
        log('E-REVOKE', 'T006', 'T014') +
        `<p>В MAIN отзыв произошёл после двух оплат D01. В сценарии 05 банк отзывает допуск сразу после P001. На удобрения ушло ${rub(t.category_spent)} из ${rub(policy.limits.FERT)}. Заявка T014 превышает остаток на ${rub(t.amount - room)}.</p>`,
    ],
    [
      220,
      'Запрет',
      'Когда можно снова купить топливо?',
      () =>
        log('E-FREEZE', 'T017', 'E-UNFREEZE', 'P007') +
        `<p>По T017 списано ${rub(events.T017.before - events.T017.after)}, в кошельке осталось ${rub(events.T017.after)}. После снятия запрета фермер отправил новое поручение P007.</p>`,
    ],
    [
      260,
      'Срок действия · MAIN',
      'Что произойдёт в полночь 1 июня?',
      () =>
        log('E-MAIN-EXP', 'T020', 'E-MAIN-BANK', 'E-MAIN-CLOSE') +
        '<p>Банк получает остаток один раз. Для зачёта долга потребовалось бы отдельное подтверждение.</p>',
    ],
    [
      305,
      'Возврат товара · REFUND',
      'Как вернуть часть принятой партии?',
      () =>
        log('KUPD-R001', 'R001', 'R002') +
        `<p>Вернули ${num(Number(events.R001.qty))} л × ${rub(refund.refunds / Number(events.R001.qty))}. Осталось ${num(Number(refund.quantities['FUEL-01']))} л топлива, из них ${num(Number(events.P007.qty) - Number(events.R001.qty))} л по P007. Вернуть ещё ${num(Number(events.R002.qty))} л по P007 нельзя.</p>`,
    ],
    [
      350,
      'Сверка',
      'Сколько получил банк?',
      () =>
        bar('MAIN', main.returned, Math.max(main.returned, refund.returned)) +
        bar('REFUND', refund.returned, Math.max(main.returned, refund.returned)) +
        table([
          ['Разница выплат банку', rub(refund.returned - main.returned)],
          ['Топливо после возврата', num(Number(refund.quantities['FUEL-01'])) + ' л'],
          ['Проверено шагов', verified],
        ]) +
        `<p>Поставщик вернул ${rub(refund.refunds)}. Чистый расход снизился с ${rub(main.net)} до ${rub(refund.net)}. Остаток и расхождение в обеих ветках 0 ₽. При росте цен на 10% план превысит аванс на ${rub(main.gross * 110 / 100 - main.issued)}.</p>`,
    ],
    [
      395,
      'Экономика пилота',
      'Как часто потребуется ручной разбор?',
      () =>
        `<div class="range"><label for="share">Доля спорных заявок</label><input id="share" type="range" min="0" max="100" step="1" value="25"><output id="rate"></output></div><div id="costs" aria-live="polite"></div><p>Гипотеза для 3 600 заявок с затратами первого сезона 180 000 ₽. Время сотрудников учтено один раз. Цифровой рубль имитируется, эффект канала проверяется отдельно.</p>`,
    ],
  ]
  let index = 0,
    share = 25,
    accumulated = 0,
    start = null,
    finished = false
  const timings = Array(phases.length).fill(0)
  let lastSplit = 0
  function recordSplit() {
    const current = elapsed()
    timings[index] += current - lastSplit
    lastSplit = current
  }
  function saveTime() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            recorded: new Date().toISOString(),
            active_seconds: elapsed(),
            limit_seconds: 420,
            sections: phases.map(([target, topic], i) => ({
              topic,
              speaker: speakers[i],
              target_end: target,
              active_seconds: timings[i],
            })),
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    )
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'AgroPay-rehearsal.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const activeMs = () => accumulated + (start === null ? 0 : performance.now() - start)
  const elapsed = () => Math.floor(activeMs() / 1000)
  const key = 'agropay.pitch.v2.' + source + location.pathname
  function checkpoint() {
    try {
      sessionStorage.setItem(key, JSON.stringify({
        index, share, timings, lastSplit, finished, ms: activeMs(),
      }))
    } catch {
      byId('status').textContent = 'Хранилище недоступно. После перезагрузки выберите экран цифрой.'
    }
  }
  function restore() {
    let saved
    try {
      saved = JSON.parse(sessionStorage.getItem(key))
    } catch {
      return
    }
    if (!saved || !Number.isInteger(saved.index) || !phases[saved.index] ||
        typeof saved.finished !== 'boolean' ||
        !Number.isInteger(saved.share) || saved.share < 0 || saved.share > 100 ||
        !Number.isFinite(saved.ms) || saved.ms < 0 || saved.ms > Number.MAX_SAFE_INTEGER ||
        !Array.isArray(saved.timings) || saved.timings.length !== phases.length ||
        !saved.timings.every(n => Number.isSafeInteger(n) && n >= 0) ||
        saved.timings.reduce((a, b) => a + b, 0) !== saved.lastSplit ||
        saved.lastSplit > Math.floor(saved.ms / 1000) ||
        (saved.finished && (saved.index !== phases.length - 1 || saved.lastSplit !== Math.floor(saved.ms / 1000)))) return
    index = saved.index
    share = saved.share
    accumulated = saved.ms
    lastSplit = saved.lastSplit
    finished = saved.finished === true
    timings.splice(0, timings.length, ...saved.timings)
    if (accumulated && !finished) byId('status').textContent = 'Время восстановлено. Таймер на паузе.'
  }
  function model() {
    share = Number(byId('share').value)
    const cost = 4500 + 180 * share
    const effect = 3600 * (18000 - cost) - 18000000
    const hours = 600 - Number(share) * 7.2
    checkpoint()
    byId('rate').textContent = share + ' %'
    byId('costs').innerHTML =
      table([
        ['На одну заявку', rub(cost)],
        [
          'Рабочее время банка',
          num(Math.abs(Math.round(hours * 10) / 10)) + ' ч ' + (hours >= 0 ? 'экономии' : 'сверх плана'),
        ],
        ['Эффект сезона', rub(effect)],
      ]) +
      bar('Вручную', 18000, Math.max(18000, cost)) +
      bar('AgroPay', cost, Math.max(18000, cost))
  }
  function timer() {
    const t = elapsed()
    byId('elapsed').textContent = clock(t)
    byId('elapsed').className = t > 420 ? 'late' : ''
    byId('target').textContent = finished
      ? t > 420
        ? 'Лимит превышен на ' + clock(t - 420)
        : 'Осталось ' + clock(420 - t) + ' до лимита'
      : 'План до ' +
        clock(phases[index][0]) +
        (t > phases[index][0] ? ' · отставание ' + clock(t - phases[index][0]) : '')
    byId('pause').textContent = finished
      ? 'Сначала'
      : start !== null
        ? 'Пауза'
        : accumulated
          ? 'Продолжить'
          : 'Начать'
    checkpoint()
    byId('reset').disabled = !(finished || start !== null || accumulated || index || share !== 25)
  }
  function render() {
    const [, phase, title] = phases[index]
    byId('notes').hidden = false
    byId('phase').textContent = index + 1 + ' / ' + phases.length + ' · ' + phase + ' · Участник ' + speakers[index]
    document.querySelector('.progress div').style.width = (100 * (index + 1)) / phases.length + '%'
    byId('slide').innerHTML = `<h1>${title}</h1>${screens[index]}`
    byId('previous').disabled = index === 0
    byId('next').textContent = index === phases.length - 1 ? 'Завершить' : 'Далее'
    document.querySelector('#notes p').textContent = speech[index]
    if (byId('share')) {
      byId('share').value = share
      model()
      byId('share').oninput = model
    }
    timer()
    window.scrollTo(0, 0)
  }
  function stop() {
    if (start !== null) accumulated += performance.now() - start
    start = null
  }
  function reset() {
    start = null
    accumulated = index = lastSplit = 0
    timings.fill(0)
    finished = false
    share = 25
    byId('status').textContent = ''
    byId('notes').open = false
    render()
  }
  byId('pause').onclick = () => {
    if (finished) return reset()
    if (start !== null) stop()
    else {
      byId('status').textContent = ''
      start = performance.now()
    }
    timer()
  }
  function jump(destination) {
    if (finished || destination === index || !phases[destination]) return
    if (!accumulated) byId('status').textContent = ''
    recordSplit()
    index = destination
    render()
  }
  byId('previous').onclick = () => {
    if (!finished) return jump(index - 1)
    finished = false
    render()
  }
  byId('reset').onclick = reset
  byId('next').onclick = () => {
    if (finished) return reset()
    if (index < phases.length - 1) return jump(index + 1)
    if (!accumulated && start === null) {
      byId('status').textContent = 'Для замера нажмите «Начать».'
      return
    }
    stop()
    recordSplit()
    finished = true
    result()
  }
  function result() {
    document.querySelector('.progress div').style.width = '100%'
    byId('phase').textContent = 'Итог репетиции'
    byId('status').textContent = ''
    byId('previous').disabled = false
    byId('notes').hidden = true
    timer()
    byId('next').textContent = 'Сначала'
    byId('slide').innerHTML =
      '<h1>Репетиция завершена</h1>' +
      table([
        ['Фактически', clock(elapsed())],
        ['План', '6:35'],
        ['Лимит', '7:00'],
      ]) +
      '<p>' +
      (elapsed() > 420
        ? 'Сократите выступление.'
        : elapsed() > 395
          ? 'Часть резерва использована.'
          : 'Резерв для вопросов сохранён.') +
      '</p><p><button id="saveTime">Сохранить хронометраж</button></p>'
    byId('saveTime').onclick = saveTime
    byId('notes').open = false
    window.scrollTo(0, 0)
  }
  document.onkeydown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (e.target.matches('input,textarea') && !/^[1-9]$/.test(e.key)) return
    if (e.repeat) return
    if (finished) {
      if (e.key === 'ArrowLeft') byId('previous').click()
      return
    }
    if (/^[1-9]$/.test(e.key)) jump(Number(e.key) - 1)
    if (e.key === 'ArrowRight') byId('next').click()
    if (e.key === 'ArrowLeft') byId('previous').click()
  }
  // Prepare all nine screens before starting so incomplete evidence fails up front.
  const screens = phases.map(([, , , content]) => content())
  restore()
  if (finished) result()
  else render()
  addEventListener('pagehide', checkpoint)
  document.addEventListener('visibilitychange', timer)
  setInterval(() => {
    if (start !== null) timer()
  }, 500)
}

try {
  presentation()
} catch {
  byId('slide').innerHTML = '<h1>Показ недоступен</h1><p>Откройте свежий defense.html или отчёты MAIN и REFUND.</p>'
  document.querySelectorAll('button').forEach(button => { button.disabled = true })
  byId('notes').hidden = true
}

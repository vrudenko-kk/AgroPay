'use strict'
const byId = (id) => document.getElementById(id)
const { events, audit, policy, verified, speech } = JSON.parse(byId('data').textContent)
const main = audit.MAIN,
  refund = audit.REFUND
const rub = (x) => (x / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽'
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
      return `<details><summary><span>${id}<small>${stamp(e.time)}</small></span><span>${e.code === 'CATEGORY_LIMIT' ? 'Превышен лимит на удобрения' : e.text.split('.')[0]}<small>${[e.invoice, e.seller, e.code].filter(Boolean).join(' · ')}</small></span><span>${rub(e.after)}<small>${e.postings.length ? 'Проводка ' + e.postings.join(', ') : 'Без проводки'}</small></span></summary><p>${e.text} Баланс до операции — ${rub(e.before)}. Сумма операции — ${rub(e.amount)}.</p></details>`
    })
    .join('')}</div>`
}
const bar = (label, value, max) =>
  `<div class="bar"><span>${label}</span><i><span style="width:${(100 * value) / max}%"></span></i><b>${rub(value)}</b></div>`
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
    'Одна оплата и две проверки',
    () =>
      log('P001', 'T002', 'T003', 'T004') +
      '<p>Один ключ возвращает исходную квитанцию. Новый ключ не позволяет повторно оплатить тот же счёт.</p>',
  ],
  [
    220,
    'Допуск и лимиты',
    'Что изменилось после отзыва допуска?',
    () =>
      log('E-REVOKE', 'T006', 'T014') +
      `<p>Первые две оплаты D01 сохранены. По удобрениям потрачено ${rub(t.category_spent)} из ${rub(policy.limits.FERT)}. Заявка T014 превышает остаток на ${rub(t.amount - room)}.</p>`,
  ],
  [
    270,
    'Запрет',
    'Когда можно снова купить топливо?',
    () =>
      log('E-FREEZE', 'T017', 'E-UNFREEZE', 'P007') +
      '<p>После снятия запрета фермер отправляет новое поручение. T017 остаётся в журнале отказов.</p>',
  ],
  [
    300,
    'Срок действия',
    'Что произойдёт в полночь 1 июня?',
    () =>
      log('E-MAIN-EXP', 'T020', 'E-MAIN-BANK', 'E-MAIN-CLOSE') +
      '<p>Банк получает остаток один раз. Для зачёта долга потребовалось бы отдельное подтверждение.</p>',
  ],
  [
    330,
    'Возврат товара',
    'Как вернуть часть принятой партии?',
    () =>
      log('KUPD-R001', 'R001', 'R002') +
      `<p>Копия создана до закрытия. По P007 после возврата ${events.R001.qty} л осталось ${num(Number(events.P007.qty) - Number(events.R001.qty))} л. Запрос на ${num(Number(events.R002.qty))} л отклонён.</p>`,
  ],
  [
    350,
    'Сверка',
    'Сколько получил банк?',
    () =>
      bar('Основной прогон', main.returned, Math.max(main.returned, refund.returned)) +
      bar('С возвратом', refund.returned, Math.max(main.returned, refund.returned)) +
      table([
        ['Разница', rub(refund.returned - main.returned)],
        ['Топливо после возврата', num(Number(refund.quantities['FUEL-01'])) + ' л'],
        ['Проверено шагов', verified],
      ]) +
      `<p>Поставщик вернул ${rub(refund.refunds)}. Чистый расход снизился с ${rub(main.net)} до ${rub(refund.net)}. В обеих ветках конечный баланс и расхождение равны нулю.</p>`,
  ],
  [
    395,
    'Экономика пилота',
    'Как часто потребуется ручной разбор?',
    () =>
      `<div class="range"><label for="share">Доля спорных заявок</label><input id="share" type="range" min="0" max="100" step="1" value="${share}"><output id="rate"></output></div><div id="costs" aria-live="polite"></div><p>Гипотеза для 3 600 заявок с затратами первого сезона 180 000 ₽. Время сотрудников учтено один раз. Цифровой рубль имитируется, эффект канала проверяется отдельно.</p>`,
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
const elapsed = () => Math.floor((accumulated + (start === null ? 0 : performance.now() - start)) / 1000)
function model() {
  share = Number(byId('share').value)
  const cost = 4500 + 180 * share
  const effect = 3600 * (18000 - cost) - 18000000
  const hours = 600 - Number(share) * 7.2
  byId('rate').textContent = share + ' %'
  byId('costs').innerHTML =
    table([
      ['На одну заявку', rub(cost)],
      [
        'Время команды',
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
  byId('reset').disabled = !(finished || start !== null || accumulated || index || share !== 25)
}
function render() {
  const [, phase, title, content] = phases[index]
  byId('phase').textContent = index + 1 + ' / ' + phases.length + ' · ' + phase
  document.querySelector('.progress div').style.width = (100 * (index + 1)) / phases.length + '%'
  byId('slide').innerHTML = `<h1>${title}</h1>${content()}`
  byId('previous').disabled = index === 0
  byId('next').textContent = index === phases.length - 1 ? (finished ? 'Сначала' : 'Завершить') : 'Далее'
  document.querySelector('#notes p').textContent = speech[index]
  if (byId('share')) {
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
  byId('notes').open = false
  render()
}
byId('pause').onclick = () => {
  if (finished) return reset()
  if (start !== null) stop()
  else start = performance.now()
  timer()
}
byId('previous').onclick = () => {
  if (index > 0) {
    recordSplit()
    if (!finished) index--
    finished = false
    render()
  }
}
byId('reset').onclick = reset
byId('next').onclick = () => {
  recordSplit()
  if (index < phases.length - 1) {
    index++
    render()
    return
  }
  if (finished || (!accumulated && start === null)) return reset()
  stop()
  recordSplit()
  finished = true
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
  if (e.target.matches('input,textarea') || e.altKey || e.ctrlKey || e.metaKey) return
  if (e.key === 'ArrowRight') byId('next').click()
  if (e.key === 'ArrowLeft') byId('previous').click()
}
render()
setInterval(timer, 500)

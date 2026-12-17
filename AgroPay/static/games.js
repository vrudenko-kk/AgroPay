'use strict'
const arcade = (() => {
  const games = {
    field: {
      title: 'Круги на полях', prize: 'на дизель', icon: 'Fuel',
      description: 'Проведи трактор по огням и вычерти таинственный знак на пшеничном поле.',
      help: 'Собери все огни и доедь до тарелки. На каждую клетку можно заехать один раз.',
      tip: 'Нажимай на соседние клетки, веди пальцем или используй стрелки. На один ход уходит литр топлива.',
    },
    orbit: {
      title: 'Спутник', prize: 'на селитру', icon: 'Sprout',
      description: 'Сравни три снимка со спутника и найди капсулы с фрагментами промокода.',
      help: 'Найди три клетки, где сигнал есть на всех трёх картах. Отправь спутник проверить каждую точку и собрать капсулы.',
      tip: 'Выбери сигнал и переключай карты. Рамка останется на месте. На три капсулы есть шесть попыток.',
    },
  }
  const sensors = ['Тепло', 'Влага', 'Растения']

  const skies = {
    night: ['Ночь', 'M19 15A9 9 0 0 1 9 4a9 9 0 1 0 10 11Z'],
    sunset: ['Закат', 'M3 16h18M7 20h10M6 16a6 6 0 1 1 12 0M12 6V3M5 9 3 7M19 9l2-2'],
    fog: ['Туман', 'M2 10h11m3 0h5M5 15h3m3 0h11M3 20h14M7 5h11'],
    storm: ['Гроза', 'M9 14H6a4 4 0 1 1 0-8 6 6 0 0 1 11 1 4 4 0 0 1 2 7h-2M13 10l-4 7h5l-3 5'],
  }
  const motionOff = matchMedia('(prefers-reduced-motion: reduce)')
  const art = (file, part, box) =>
    `<svg aria-hidden="true" viewBox="${box}"><use href="/static/${file}.svg#${part}"/></svg>`
  const machine = art('tractor', 'machine', '0 0 100 100')
  const capsule = art('capsule', 'pod', '0 0 160 184')

  // A new run changes both the route and the weather, including after a reload.
  let lastField = {}
  try { lastField = JSON.parse(sessionStorage.getItem('agropay.lastField')) || {} } catch {}
  function nextField() {
    const pick = (items, last) => {
      const choices = items.filter(value => value !== last)
      return choices.length ? choices[Math.floor(Math.random() * choices.length)] : items[0]
    }
    const boards = [s.games.field, ...(s.games.alternatives || [])]
      .sort((a, b) => a.targets.length - b.targets.length)
    const level = pick(boards.map((_, i) => i + 1), lastField.level)
    const sky = pick(Object.keys(skies), lastField.sky)
    lastField = { level, sky }
    try { sessionStorage.setItem('agropay.lastField', JSON.stringify(lastField)) } catch {}
    return { field: boards[level - 1], level, sky }
  }
  function fieldTitle() {
    const [weather, path] = skies[round.sky]
    return `<h2 class="ag-level">Уровень ${round.level}
      <span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>${weather}</span></h2>`
  }
  function tractor() {
    const finish = round.field.finish
    return `<span class="ag-saucer" aria-hidden="true" style="left:${finish % 7 * 100 / 7}%;top:${Math.floor(finish / 7) * 100 / 7}%">
        ${art('field', 'saucer-body', '-136 -71 272 116')}
      </span>
      <span class="ag-tractor" aria-hidden="true">
        <i class="ag-lights"></i>${machine}
        <i class="ag-stack"></i><i class="ag-stack"></i><i class="ag-stack"></i>
      </span>`
  }
  function kickDust(from, to) {
    if (motionOff.matches) return
    const board = $('.ag-board')
    const dx = to % 7 - from % 7, dy = Math.floor(to / 7) - Math.floor(from / 7)
    // Release a separate plume at each rear wheel in world coordinates.
    for (let i = 0; i < 10; i++) {
      const dust = document.createElement('i')
      const offset = (i % 2 ? 1 : -1) * (.24 + Math.random() * .14)
      const advance = i * .061 - .15
      dust.className = 'ag-dust'
      dust.style.left = (from % 7 + .5 + advance * dx - offset * dy) * 100 / 7 + '%'
      dust.style.top = (Math.floor(from / 7) + .5 + advance * dy + offset * dx) * 100 / 7 + '%'
      board.append(dust)
      const wind = 35 + Math.random() * 65
      dust.animate([
        { transform: 'scale(.25)', opacity: 0 },
        { opacity: .83, offset: .12 },
        { transform: `translate(${wind - dx * 170}%,${-wind - dy * 170}%) scale(2.3)`, opacity: 0 },
      ], { duration: 410 + Math.random() * 280, delay: i * 14, fill: 'both' })
        .finished.then(() => dust.remove(), () => dust.remove())
    }
  }

  const coordinates = (i, n) => 'АБВГДЕЖЗ'[i % n] + (Math.floor(i / n) + 1)
  const codes = () => Object.entries(s.promos || {}).reverse()
  const today = key => codes().find(([, v]) => v.game === key && v.day === s.games.day)?.[0]
  const practice = () => !free || s.status === 'CLOSED'
  const mode = () => Object.hasOwn(games, filters.game) ? filters.game : ''
  const gameBtn = (label, a, value = '', image = '', cl = 'outline') =>
    btn(label, 'game-' + a, image, cl, value)
  const prize = key => `${icon(games[key].icon)}−${s.games.offers[key].percent}% ${games[key].prize}`
  const job = key => {
    const g = games[key], done = today(key)
    return `<button type="button" class="ag-card" data-act="game-play" data-value="${key}">
      <span class="ag-cover"><img src="/static/${key}.svg" alt="">
        <span class="ag-prize">${prize(key)}</span></span>
      <span class="ag-caption"><strong>${g.title}</strong>
        <span>${g.description}</span></span>
      <span class="ag-cta">${done ? 'Ещё раз' : 'Играть'}${icon('ArrowRight')}</span>
    </button>`
  }
  function ticket(code) {
    const o = s.promos[code], g = games[o.game]
    const open = o.invoice
      ? btn(paid(o.invoice) ? 'Оплачено' : 'Открыть счёт', 'invoice', 'Invoice', 'outline', o.invoice)
      : gameBtn('Применить', 'offer', code, '', 'primary')
    return `<div class="ag-ticket">
      <div class="ag-percent">−${o.percent}%</div>
      <div><strong>${o.qty} ${units[s.catalog[o.item].unit]} · ${o.game === 'field' ? 'Дизельное топливо' : 'Аммиачная селитра'}</strong>
        <small>${g.title} · ${date(o.day)}</small></div>
      ${gameBtn(esc(code), 'copy', code, 'Copy', 'ag-code')}${open}
    </div>`
  }
  function wallet() {
    const list = codes()
    return `<div class="ag-wallet">${list.length ? list.map(([code]) => ticket(code)).join('') :
      `<div class="ag-empty">${icon('Ticket')}<div><b>Пока нет промокодов</b>
      <p>Пройди любую миссию, чтобы получить скидку на учебную закупку.</p></div></div>`}</div>`
  }
  function offer(code) {
    const o = s.promos[code]
    const product = s.catalog[o.item], total = o.price * o.qty, original = o.original * o.qty
    const blocked = !free || s.status !== 'ACTIVE' || s.hold
    modal('Закупка со скидкой',
      `<h3>${esc(product.name)}</h3>` + facts([
        ['Поставщик', name(o.seller)], ['Количество', o.qty + ' ' + units[product.unit]],
        ['До скидки', money(original)], [esc(code), '−' + money(original - total)],
        ['Сумма счёта', '<b>' + money(total) + '</b>'],
      ]) + (blocked ? note('Для заказа нужен активный аванс в свободном режиме.') :
        note('Промокод можно использовать один раз. Счёт появится в закупках. Оплату нужно подтвердить отдельно.')) +
      `<footer>${btn('Отмена', 'close', '', 'quiet')}${blocked ? '' :
        gameBtn('Создать счёт', 'redeem', code, 'Invoice', 'primary')}</footer>`)
  }
  function hub() {
    const count = Object.keys(games).filter(today).length
    return `<div class="ag-heading"><div><h1>АгроАномалия</h1>
      <p>За каждую миссию можно получить один промокод в день.</p></div>
      <span>${icon('Gamepad')}Миссии дня <b>${count} / 2</b></span></div>
      <div class="ag-cards">${job('field')}${job('orbit')}</div>
      ${section('Мои промокоды', nextLink('К закупкам', 'go', 'invoices'))}
      ${wallet()}`
  }

  let round
  function reset(game = mode()) {
    round = {
      key: s.id + s.games.day + game, attempts: [],
      layer: 0, selected: -1, hint: -1, won: false, angle: -90,
    }
    if (game === 'field') {
      Object.assign(round, nextField())
      round.moves = [round.field.start]
    }
  }
  function view() {
    if (!s.games) return note('Перезапустите сервер для доступа к играм.')
    const key = mode(), g = games[key]
    const warning = practice() ? note('Тренировка без наград. Для промокодов открой свободный запуск с действующим авансом. ' +
      btn('К запускам', 'go', '', 'link', 'runs')) : ''
    if (!g) return warning + hub()
    if (round?.key !== s.id + s.games.day + key) reset()
    const field = key === 'field'
    const size = field ? 7 : 8
    const controls = field
      ? gameBtn('Ход назад', 'undo', '', 'ArrowLeft') + gameBtn('Подсказка', 'hint')
      : gameBtn('Сканировать точку', 'dig', '', '', 'primary')
    const layers = `<div class="ag-sensors" role="group" aria-label="Карты спутника">
      ${sensors.map((label, i) => gameBtn(label, 'layer', i, '', 'ag-layer')).join('')}</div>`
    return warning + `<div class="ag-breadcrumb">${gameBtn('Игры', 'home', '', 'ArrowLeft', 'link')}
        <span>/</span><h1>${g.title}</h1></div>
      <div class="ag-scene ag-${key}">
        <div class="ag-map">
          <div class="ag-columns" aria-hidden="true">${[...'АБВГДЕЖЗ'.slice(0, size)].map(c => '<span>' + c + '</span>').join('')}</div>
          <div class="ag-rows" aria-hidden="true">${Array.from({ length: size }, (_, i) => '<span>' + (i + 1) + '</span>').join('')}</div>
          <div class="ag-board" style="--cells:${size}" role="group" aria-label="${g.title}">
            <canvas class="ag-terrain" width="896" height="896" aria-hidden="true"></canvas>
            <canvas class="ag-air" width="896" height="896" aria-hidden="true"></canvas>
            ${field ? `<svg viewBox="0 0 700 700" aria-hidden="true">
              <polyline class="ag-earth"/><polyline class="ag-tread"/><polyline class="ag-stubble"/><polyline class="ag-track"/></svg>` : '<span class="ag-scan"></span>'}
            ${Array.from({ length: size * size }, (_, i) =>
              `<button type="button" class="ag-cell" data-cell="${i}"></button>`).join('')}
            ${field ? tractor() : `
              <span class="ag-probe" aria-hidden="true">
                <span class="ag-axis">
                  <span class="ag-beam"></span><span class="ag-lift">${capsule}</span>
                  <svg class="ag-orbiter" viewBox="-285 -105 570 210"><use href="/static/orbit.svg#satellite"/></svg>
                </span>
                <span class="ag-reticle"></span>
              </span>`}
          </div>
        </div>
        <div class="ag-info">
          <div class="ag-banner"><img src="/static/${key}.svg" alt=""><span class="ag-prize">${prize(key)}</span></div>
          <div class="ag-intro">${field ? fieldTitle() : '<h2>Поймай сигнал</h2>'}<p>${g.help}</p></div>
          <div class="ag-stats"></div>
          ${field ? '' : layers}
          <div class="ag-feedback" role="status"></div>
          <div class="ag-controls">${controls}${gameBtn('Заново', 'reset', '', 'RotateCcw')}</div>
          <p class="ag-tip">${g.tip}</p>
        </div>
      </div>`
  }
  function statusLine(text, bad = false) {
    const line = $('.ag-feedback')
    line.classList.toggle('ag-alert', bad)
    line.textContent = text
  }
  const distance = (a, b) => Math.abs(a % 7 - b % 7) + Math.abs(Math.floor(a / 7) - Math.floor(b / 7))
  const track = moves => moves.map(i => (i % 7 * 100 + 50) + ',' + (Math.floor(i / 7) * 100 + 50)).join(' ')
  function drawField() {
    const { moves, hint } = round, pos = moves.at(-1), f = round.field
    const fuel = f.targets.length - moves.length
    const left = f.targets.filter(i => !moves.includes(i))
    const blocked = i => f.rocks.includes(i) || f.water.includes(i)
    for (const line of document.querySelectorAll('.ag-board polyline')) line.setAttribute('points', track(moves))
    const tractor = $('.ag-tractor')
    if (moves.length === 1) {
      // Point the headlights towards an adjacent light at the start.
      const first = f.targets.find(i => distance(i, pos) === 1)
      round.angle = { 1: 0, 7: 90, '-1': 180, '-7': -90 }[first - pos]
    } else {
      const turn = { 1: 0, 7: 90, '-1': 180, '-7': -90 }[pos - moves.at(-2)]
      round.angle += ((turn - round.angle) % 360 + 540) % 360 - 180
    }
    tractor.style.transform = `translate(${pos % 7 * 100}%, ${Math.floor(pos / 7) * 100}%) rotate(${round.angle}deg)`
    document.querySelectorAll('.ag-cell').forEach((el, i) => {
      const finish = i === f.finish, light = left.includes(i)
      const kind = i === pos ? 'Трактор' : moves.includes(i) ? 'Пройдено' :
        finish ? 'Тарелка' : light ? 'Огонь' : blocked(i) ? 'Препятствие' : 'Пшеница'
      el.setAttribute('aria-label', coordinates(i, 7) + ' · ' + kind)
      el.tabIndex = pos === i ? 0 : -1
      el.classList.toggle('ag-next', !moves.includes(i) && !blocked(i) && distance(i, pos) === 1)
      el.classList.toggle('ag-hint', i === hint)
      el.innerHTML = light ? (finish ? '<i class="ag-pad"></i>' : '<i class="ag-star"></i>') : ''
    })
    $('.ag-stats').innerHTML = `<span>Топливо <b>${fuel} л</b></span>
      <span>Огни <b>${f.targets.length - left.length - 1} / ${f.targets.length - 1}</b></span>`
    $('[data-act=game-undo]').disabled = moves.length === 1
    if (left.length > fuel) statusLine('Сбился с узора. Отмени ход, иначе не хватит топлива.', true)
    else if (!left.length) statusLine('Узор готов!')
    else if (hint >= 0) statusLine('Следующий ход отмечен рамкой · ' + coordinates(hint, 7))
    else if (!left.some(i => distance(i, pos) === 1 && (left.length === 1 || i !== f.finish)))
      statusLine('Тупик. Вернись на шаг назад или воспользуйся подсказкой.', true)
    else statusLine(left.length === 1 ? 'Последний ход — к тарелке!' : 'Трактор · ' + coordinates(pos, 7) + '   /   Финиш · ' + coordinates(f.finish, 7))
  }
  function move(i) {
    const { moves } = round, f = round.field
    if (i === moves.at(-1)) return
    if (distance(i, moves.at(-1)) !== 1) return statusLine('Сделай ход на соседнюю клетку по горизонтали или вертикали.', true)
    if (moves.includes(i)) return statusLine('Здесь уже есть след. Нажми «Ход назад».', true)
    if (f.rocks.includes(i) || f.water.includes(i)) return statusLine('Впереди препятствие. Выбери другой путь.', true)
    if (moves.length === f.targets.length) return statusLine('Топливо кончилось. Отмени ход или начни заново.', true)
    if (i === f.finish && !f.targets.every(t => t === i || moves.includes(t)))
      return statusLine('Сначала собери остальные огни.', true)
    kickDust(moves.at(-1), i)
    moves.push(i)
    round.hint = -1
    drawField()
    if (i === f.finish) complete(moves)
  }
  // Solve the remaining graph from the actual position, including alternate routes.
  function hint() {
    const { targets, finish } = round.field
    function next(pos, left) {
      for (const i of left) {
        if (distance(i, pos) !== 1) continue
        if (i === finish ? left.length === 1 : next(i, left.filter(t => t !== i)) !== -1) return i
      }
      return -1
    }
    const moves = round.moves
    round.hint = moves.every(i => targets.includes(i)) ?
      next(moves.at(-1), targets.filter(i => !moves.includes(i))) : -1
    drawField()
    if (round.hint < 0) statusLine('Отсюда узор не закончить. Отмени последний ход.', true)
  }
  const real = i => s.games.layers.every(layer => layer.includes(i))

  const finds = [
    ['Метеорит', '<path fill="#ffb249" d="m3 12 6-8 8-1 5 9-5 9-10-1Z"/><path fill="#bb543f" d="m3 12 12 1 7-1-5 9-10-1Z"/><path fill="#ffea92" d="m3 12 6-8 8-1-3 5Z"/><circle cx="10" cy="13" r="3" fill="#924632"/>'],
    ['Инопланетный чип', '<path stroke="#aeffcf" stroke-width="2" d="M8 2v20m8-20v20M2 8h20M2 16h20"/><rect x="5" y="5" width="14" height="14" rx="3" fill="#5ddab8"/><path fill="#153e60" d="M8 8h8v8H8z"/><path fill="#bfffca" d="M11 9h3l-2 3h2l-4 4 1-3H9Z"/>'],
    ['Фрагмент ракеты', '<path fill="#b6dfff" d="M6 12 16 2l6 6-10 10Z"/><path fill="#6589da" d="m9 15 10-10 3 3-10 10Z"/><path fill="#ff8060" d="m6 12-4-1 4-4 6-1Zm6 6 1 4 4-4 1-6Z"/><path fill="#ffe276" d="M8 17 2 22l3-7Z"/>'],
  ]
  const findAt = i => finds[s.games.layers[0].filter(real).indexOf(i)]
  function drawOrbit(message = '') {
    const { attempts, selected, layer } = round
    const found = attempts.filter(real).length, remaining = 6 - attempts.length
    const current = s.games.layers[layer]
    $('.ag-scene').dataset.layer = layer
    document.querySelectorAll('.ag-layer').forEach((el, i) => el.setAttribute('aria-pressed', layer === i))
    document.querySelectorAll('.ag-cell').forEach((el, i) => {
      const done = attempts.includes(i), signal = current.includes(i)
      const label = done ? (real(i) ? 'Капсула · ' + findAt(i)[0] : 'Пусто') : signal ? 'Сигнал' : 'Нет сигнала'
      el.setAttribute('aria-label', coordinates(i, 8) + ' · ' + label)
      el.tabIndex = (selected < 0 ? 0 : selected) === i ? 0 : -1
      el.setAttribute('aria-pressed', i === selected)
      el.classList.toggle('ag-lock', selected === i)
      el.innerHTML = done ? (real(i) ? `<i class="ag-found" title="${findAt(i)[0]}"><svg aria-hidden="true" viewBox="0 0 24 24">${findAt(i)[1]}</svg></i>` : '<i class="ag-miss">×</i>') :
        signal ? '<i class="ag-ping"></i>' : ''
    })
    $('.ag-stats').innerHTML = `<span>Попытки <b>${remaining} / 6</b></span>
      <span>Капсулы <b>${found} / 3</b></span>`
    const dig = $('[data-act=game-dig]')
    dig.disabled = !remaining || !current.includes(selected) || attempts.includes(selected)
    dig.textContent = dig.disabled ? 'Сканировать точку' : 'Сканировать · ' + coordinates(selected, 8)
    if (found === 3) return statusLine('Все три фрагмента найдены. Код собран!')
    if (!remaining) return statusLine('Попытки закончились. Нажми «Заново» и сравни карты ещё раз.', true)
    statusLine(message || (selected < 0 ? 'Выбери светящуюся точку на карте.' :
      coordinates(selected, 8) + ' · ' + sensors[layer] + (current.includes(selected) ? ' · есть сигнал' : ' · нет сигнала')))
  }
  async function scanPoint(board, point) {
    const probe = board.querySelector('.ag-probe')
    const x = point % 8, y = Math.floor(point / 8)
    const side = x < 4 ? 1 : -1
    // Pivot the whole assembly around the target so the lens stays aligned at the edges.
    const tilt = side * (x === 0 || x === 7 ? 35 : 16)
    probe.style.left = x * 12.5 + '%'
    probe.style.top = y * 12.5 + '%'
    probe.style.setProperty('--tilt', (y < 2 ? 180 - tilt : tilt) + 'deg')
    const address = coordinates(point, 8)
    const button = $('[data-act=game-dig]')
    const layerButtons = document.querySelectorAll('.ag-layer')
    board.inert = true
    button.disabled = true
    layerButtons.forEach(el => el.disabled = true)
    const reduced = motionOff.matches
    try {
      if (!reduced) {
        button.textContent = 'Подлёт · ' + address
        statusLine('Спутник подлетает к точке ' + address + '…')
        const from = (side > 0 ? 9 - x : -2 - x) * 100
        await probe.animate([
          { transform: `translate(${from}%, ${y < 2 ? 100 : -100}%) rotate(${side * 28}deg) scale(.65)` },
          { transform: `translate(${-side * 10}%, 4%) rotate(${-side * 4}deg)`, offset: .78 },
          { transform: 'none' },
        ], { duration: 670, easing: 'cubic-bezier(.2,.53,.32,1)' }).finished
      }
      if (!board.isConnected) return
      button.textContent = 'Сканирование · ' + address
      statusLine('Сканируем точку ' + address + '…')
      probe.classList.add('ag-reading')
      const beam = probe.querySelector('.ag-beam')
      await beam.animate(reduced ? [{ opacity: 1 }, { opacity: 1 }] : [
        { transform: 'scale(.2, 0)', opacity: 0 },
        { transform: 'scale(1)', opacity: 1, offset: .18 },
        { transform: 'scale(.68, 1)', offset: .5 },
        { transform: 'scale(1)', opacity: 1, offset: .84 },
        { transform: 'scale(.1, 0)', opacity: 0 },
      ], reduced ? 280 : 960).finished
      if (!board.isConnected) return
      if (real(point) && !reduced) {
        statusLine('Поднимаем капсулу · ' + address)
        button.textContent = 'Захват капсулы'
        probe.classList.add('ag-collect')
        await probe.querySelector('.ag-lift').animate([
          { transform: 'translateY(0) scale(.12)', opacity: 0 },
          { transform: 'translateY(-12%) scale(1.1)', opacity: 1, offset: .28 },
          { transform: 'translateY(-117%) scale(.82)', opacity: 1, offset: .72 },
          { transform: 'translateY(-174%) scale(.2)', opacity: 0 },
        ], { duration: 860, easing: 'ease-in-out' }).finished
        probe.classList.remove('ag-collect')
      }
      probe.classList.remove('ag-reading')
      if (!reduced && board.isConnected) {
        await probe.animate([
          { transform: 'none', opacity: 1 },
          { transform: `translate(${-side * 340}%, -120%) rotate(${-side * 26}deg) scale(.7)`, opacity: 0 },
        ], { duration: 300, easing: 'ease-in' }).finished
      }
    } finally {
      board.inert = false
      layerButtons.forEach(el => el.disabled = false)
    }
  }
  async function dig() {
    const { selected, attempts } = round
    const board = $('.ag-board')
    if ($('[data-act=game-dig]').disabled || board.inert) return
    await scanPoint(board, selected)
    // A reset or a different page replaces the board and cancels this attempt.
    if (!board.isConnected) return
    attempts.push(selected)
    round.selected = -1
    const count = attempts.filter(real).length
    drawOrbit(real(selected) ? `${findAt(selected)[0]} · фрагмент кода ${count} из 3`
      : 'Ложный сигнал. Ищи точку, которая видна на всех трёх картах.')
    if (count === 3) complete(attempts)
  }

  function confetti() {
    if (motionOff.matches) return
    const zone = $('.ag-confetti')
    const width = zone.clientWidth
    const colors = ['#ffce39', '#88ffbf', '#ff846c', '#63d6ff', '#faf8cb', '#ce99ff']
    for (let i = 0; i < 56; i++) {
      const bit = document.createElement('i')
      const side = i % 2 ? 1 : -1
      bit.style.left = side > 0 ? '4%' : '96%'
      bit.style.background = colors[Math.floor(Math.random() * colors.length)]
      zone.append(bit)
      const dx = side * width * (.08 + .79 * Math.random())
      const height = 72 + Math.random() * 105
      const turn = (Math.random() - .5) * 1060
      const frames = Array.from({ length: 17 }, (_, k) => {
        const t = k / 16
        const x = dx * t
        const y = -4 * height * t * (1 - t)
        return { transform: `translate(${x}px, ${y}px) rotate(${turn * t}deg) rotateX(${t * 720}deg)`,
          opacity: Math.min(1, (1 - t) * 4) }
      })
      bit.animate(frames, { duration: 720 + Math.random() * 420, delay: Math.random() * 80, fill: 'both' })
        .finished.then(() => bit.remove(), () => bit.remove())
    }
  }
  function celebrate() {
    const code = today(mode())
    const message = practice() ? 'Тренировка пройдена. В свободном режиме за победу выдаётся промокод.' :
      'Промокод сохранён. Новая награда появится завтра.'
    modal('Миссия выполнена', `<div class="ag-reveal">
      <div class="ag-confetti" aria-hidden="true"></div>
      <div class="ag-coupon"><span>${prize(mode())}</span>
        <strong>${code ? esc(code) : 'Тренировка'}</strong>
      </div></div><p>${message}</p>
      <footer>${gameBtn('К играм', 'home', '', 'ArrowLeft', 'quiet')}
        ${!code ? '' : s.promos[code].invoice ? btn('Открыть счёт', 'invoice', 'Invoice', 'primary', s.promos[code].invoice) :
        gameBtn('Применить', 'offer', code, 'Ticket', 'primary')}</footer>`)
    confetti()
  }
  async function complete(steps) {
    const board = $('.ag-board')
    round.won = true
    board.classList.add('ag-victory')
    const play = round
    play.pending = true
    const reveal = new Promise(resolve => setTimeout(resolve,
      motionOff.matches ? 0 : 750))
    if (!practice() && !today(mode())) {
      await api({ action: 'execute', kind: 'GAME_WIN', key: id(), game: mode(), day: s.games.day, steps })
    }
    await reveal
    play.pending = false
    if (!board.isConnected || play !== round) return
    if (practice() || today(mode())) {
      if (!dialog.open) celebrate()
    } else {
      play.won = false
      board.classList.remove('ag-victory')
      statusLine('Не удалось записать победу. Обнови страницу и попробуй снова.', true)
    }
  }
  function result(b, event) {
    if (event.result === 'REJECTED') {
      if (!dialog.open) render()
      return error(event.text)
    }
    if (b.kind === 'REDEEM') {
      const number = s.promos[b.promo].invoice
      go('invoices')
      return invoice(number)
    }
    // Keep the winning board on screen while the final animation plays.
    if (page !== 'games' || mode() !== b.game) render()
  }
  function action(a, v) {
    if (a === 'home') return go('games')
    if (a === 'wallet') return modal('Промокоды', wallet() +
      `<footer>${gameBtn('К играм', 'home', '', 'Gamepad', 'primary')}</footer>`)
    if (a === 'play') {
      reset(v)
      return go('games', { game: v })
    }
    if (a === 'offer') return offer(v)
    if (a === 'copy') return navigator.clipboard?.writeText(v).then(
      () => toast('Промокод скопирован'), () => toast('Промокод · ' + v))
    if (a === 'redeem') return api({ action: 'execute', kind: 'REDEEM', key: id(), promo: v })
    if (round.pending) return
    if (a === 'reset') {
      reset()
      render()
      return
    }
    if (round.won) return celebrate()
    if (a === 'hint') return hint()
    if (a === 'undo' && round.moves.length > 1) {
      round.hint = -1
      round.moves.pop()
      drawField()
    }
    if (a === 'layer' && !$('.ag-board').inert) {
      round.layer = Number(v)
      drawOrbit()
    }
    if (a === 'dig') dig()
  }
  function cell(i) {
    if (round.won) return round.pending ? undefined : celebrate()
    if (mode() === 'field') return move(i)
    round.selected = i
    drawOrbit()
  }
  function mount() {
    if (entryView === 'games' && location.hash.slice(1) !== mode()) {
      history.replaceState(null, '', location.pathname + location.search + (mode() ? '#' + mode() : ''))
    }
    const board = $('.ag-board')
    if (!board) return
    const field = mode() === 'field'
    if (field) board.closest('.ag-field').dataset.sky = round.sky
    drawTerrain(board.querySelector('.ag-terrain'), field ? round.field : null, s.games.day)
    if (field) drawField()
    else drawOrbit()
    board.classList.toggle('ag-victory', round.won)
    board.addEventListener('click', e => {
      const el = e.target.closest('[data-cell]')
      if (el && !dragged) cell(Number(el.dataset.cell))
    })
    let start, dragged = false
    if (!field) return
    board.addEventListener('pointerdown', e => {
      dragged = false
      start = e.target.closest('[data-cell]')?.dataset.cell
    })
    board.addEventListener('pointermove', e => {
      if (start == null || !e.buttons || round.won) return
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-cell]')
      if (!el || el.dataset.cell === start) return
      dragged = true
      if (Number(start) !== round.moves.at(-1)) move(Number(start))
      if (round.won) return
      start = el.dataset.cell
      move(Number(start))
    })
    board.addEventListener('pointercancel', () => { start = null })
  }
  window.addEventListener('hashchange', () => {
    if (entryView === 'games' && farmer) go('games', { game: location.hash.slice(1) })
  })
  document.addEventListener('keydown', e => {
    if (page !== 'games' || !mode() || !round || dialog.open || e.altKey || e.ctrlKey || e.metaKey ||
        document.body.matches('.busy, .menu') || !$('.ag-board')) return
    const field = mode() === 'field'
    if (field && e.key === 'Backspace') {
      e.preventDefault()
      return action('undo')
    }
    if (!field && ['1', '2', '3'].includes(e.key)) return action('layer', +e.key - 1)
    const n = field ? 7 : 8
    const delta = {ArrowUp: -n, ArrowDown: n, ArrowLeft: -1, ArrowRight: 1,
      KeyW: -n, KeyS: n, KeyA: -1, KeyD: 1}[e.code]
    if (!delta) return
    e.preventDefault()
    if (round.won || $('.ag-board').inert) return
    const pos = field ? round.moves.at(-1) : round.selected
    const next = pos < 0 ? 0 : pos + delta
    if (next < 0 || next >= n*n || (pos >= 0 && Math.abs(next % n - pos % n) > 1)) return
    cell(next)
    $('.ag-cell[tabindex="0"]')?.focus({ preventScroll: true })
  })
  return { view, mount, action, result }
})()

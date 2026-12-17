'use strict'
// A stationary, seeded map keeps landmarks aligned across sensor changes.
function drawTerrain(canvas, field, day) {
  const ctx = canvas.getContext('2d')
  const size = canvas.width
  let seed = Number(day.replaceAll('-', ''))
  function rand(n) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return n * seed / 4294967296
  }
  function line(color, width, x, y, dx, dy) {
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + dx, y + dy)
    ctx.stroke()
  }
  function oval(fill, x, y, rx, ry) {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI)
    ctx.fill()
  }
  function rock(x, y, r) {
    oval('#10122699', x + r / 6, y + r / 2, r * 1.1, r * .67)
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(r / 40, r / 40)
    for (const [color, path] of [
      ['#292540', 'M-41 13 -25-26 8-36 35-19 41 16 24 31 -21 29Z'],
      ['#706487', 'M-41 13 -25-26 8-36 15-6 -23 20Z'],
      ['#a99cb9', 'M-25-26 8-36 35-19 12-10 -18-10Z'],
      ['#4c466a', 'M-23 20 12-10 35-19 25 12 7 22Z'],
    ]) {
      ctx.fillStyle = color
      ctx.fill(new Path2D(path))
    }
    ctx.restore()
  }
  function wheat() {
    ctx.fillStyle = '#32263d'
    ctx.fillRect(0, 0, size, size)
    for (let x = -96; x < size; x += 16) {
      line('#1e1b31', 5, x, 0, 96, size)
      for (let y = -1; y < size + 8; y += 6) {
        const px = x + 96 * y / size + rand(10)
        line('#f4b65b35', 1.8, px, y, 4, -10)
        line(rand(1) < .5 ? '#ffa76356' : '#f7d99b42', 3, px + 1, y - 6, 2, -4)
      }
    }
    for (let i = 0; i < 49; i++) {
      const x = (i % 7 + .5) * 128, y = (Math.floor(i / 7) + .5) * 128
      if (field.targets.includes(i)) {
        ctx.fillStyle = '#e7932526'
        ctx.fillRect(x - 64, y - 64, 128, 128)
      }
      if (field.rocks.includes(i)) {
        rock(x - 7, y, 37)
        rock(x + 24, y + 20, 17)
        rock(x - 29, y + 30, 10)
      }
      if (field.water.includes(i)) {
        for (const [r, fill] of [[48, '#20192c'], [44, '#4382ac'], [40, '#1d547e'], [33, '#18395d']]) {
          oval(fill, x, y, r, r * .8)
          oval(fill, x + 18, y - 17, r * .68, r * .56)
        }
        line('#7bc4df', 3, x - 24, y - 7, 24, 0)
        line('#7bc4df', 2, x - 8, y, 14, 0)
        oval('#5eae89', x + 20, y + 12, 12, 7)
        oval('#99bc64', x + 6, y + 21, 7, 5)
      }
    }
    const shade = ctx.createRadialGradient(448, 448, 110, 448, 448, 600)
    shade.addColorStop(0, '#3720470a')
    shade.addColorStop(1, '#080921a8')
    ctx.fillStyle = shade
    ctx.fillRect(0, 0, size, size)
  }
  function satellite() {
    const soils = ['#76944a', '#b2a84e', '#33644c', '#89a955', '#987c47', '#497441', '#b9b663']
    ctx.fillStyle = '#a59864'
    ctx.fillRect(0, 0, size, size)
    ctx.save()
    ctx.translate(448, 448)
    ctx.rotate(-.29)
    for (let x = -650; x < 640;) {
      const w = 98 + rand(120)
      for (let y = -650; y < 640;) {
        const h = 50 + rand(128)
        ctx.fillStyle = soils[Math.floor(rand(soils.length))]
        ctx.fillRect(x, y, w - 4, h - 4)
        if (rand(1) < .5) {
          for (let j = 0; j < w - 4; j += 4) line('#191f2836', 2, x + j, y, 0, h - 4)
        } else {
          for (let j = 0; j < h - 4; j += 5) line('#1e2c3036', 2, x, y + j, w - 4, 0)
        }
        if (rand(1) < .2) {
          for (let j = 0; j < 11; j++) {
            ctx.fillStyle = '#343d3a'
            const a = x + rand(w - 18), b = y + rand(h - 18)
            ctx.fillRect(a, b + 3, 10, 7)
            ctx.fillStyle = j % 3 ? '#ddd4b0' : '#a14532'
            ctx.fillRect(a, b, 10, 6)
          }
        }
        y += h
      }
      x += w
    }
    ctx.restore()
    const river = new Path2D('M670-60C870 280 60 150 379 464S160 696 202 977')
    for (const [color, width] of [['#275143', 99], ['#589299', 62], ['#316480', 54], ['#1e526a', 39]]) {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.stroke(river)
    }
    ctx.lineWidth = 94
    for (let i = 0; i < 9000; i++) {
      const x = rand(size), y = rand(size)
      if (!ctx.isPointInStroke(river, x, y)) continue
      ctx.lineWidth = 67
      if (!ctx.isPointInStroke(river, x, y)) {
        oval('#142929', x + 3, y + 3, 7, 7)
        oval(i % 2 ? '#34604a' : '#487850', x, y, 6, 6)
      }
      ctx.lineWidth = 94
    }
    for (const [color, width] of [['#283838', 14], ['#c5bf9e', 9], ['#797c70', 5]])
      line(color, width, -10, 571, 922, -276)
    for (let i = 0; i < 85000; i++) {
      ctx.fillStyle = i % 2 ? '#ffffff12' : '#10192a22'
      ctx.fillRect(rand(size), rand(size), 3, 3)
    }
  }
  if (field) wheat()
  else satellite()

  // Keep the static terrain cached. Only the wind, weather and sky move.
  const board = canvas.parentElement
  const scene = board.closest('.ag-scene')
  const air = board.querySelector('.ag-air').getContext('2d')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const plants = []
  if (field) {
    const bare = new Set([...field.rocks, ...field.water])
    for (let x = -96; x < size; x += 16) {
      for (let y = 6; y < size + 16; y += 17) {
        const px = x + 96 * y / size + rand(11)
        if (px >= 0 && px < size && !bare.has(Math.floor(y / 128) * 7 + Math.floor(px / 128)))
          plants.push([px, y + rand(9), 8 + rand(14)])
      }
    }
  }
  const drops = Array.from({length: 185}, () => [rand(size), rand(size), 12 + rand(27)])
  const cloud = document.createElement('canvas')
  cloud.width = 420
  cloud.height = 180
  const vapour = cloud.getContext('2d')
  for (let i = 0; i < 62; i++) {
    const x = 70 + rand(280), y = 90 + rand(54) - 27
    const puff = vapour.createRadialGradient(x, y, 0, x, y, 25 + rand(43))
    puff.addColorStop(0, '#eefff97d')
    puff.addColorStop(1, '#f5ffff00')
    vapour.fillStyle = puff
    vapour.fillRect(x - 70, y - 70, 140, 140)
  }
  function clouds(t, fog) {
    air.globalAlpha = fog ? .21 : .32
    for (let i = 0; i < (fog ? 7 : 4); i++) {
      const w = fog ? 930 : 330 + i * 43
      const x = (t * (16 + i * 2) + 633 + i * 569) % (w + size) - w
      air.drawImage(cloud, x, i * (fog ? 140 : 230) - 48 + 40 * Math.sin(t * .27 + i), w, w * .43)
    }
    air.globalAlpha = 1
  }
  const sways = new Float32Array(200)
  function wind(t, sky) {
    const storm = sky === 'storm'
    for (let i = 0; i < sways.length; i++) {
      sways[i] = (storm ? 10 : 6) * Math.sin(i * .18 - t * (storm ? 4.5 : 2.6)) +
        3 * Math.sin(i * .29 - t * 1.7) + (storm ? -5 : 2)
    }
    for (let pass = 0; pass < 2; pass++) {
      air.lineWidth = pass ? 3.6 : 1.8
      air.strokeStyle = pass ? (sky === 'sunset' ? '#ffe184b5' : '#ffce7590') : '#fee6a337'
      air.beginPath()
      for (const [x, y, h] of plants) {
        const lean = sways[Math.floor((x + y * .47) / 8)] * h / 19
        if (pass) air.moveTo(x + lean * .56, y - h * .68)
        else air.moveTo(x, y)
        air.lineTo(x + lean, y - h)
      }
      air.stroke()
    }
    if (sky === 'fog' || storm) clouds(t, true)
    if (sky === 'sunset') {
      const sun = air.createLinearGradient(0, 0, 730, 896)
      sun.addColorStop(0, '#ffe4757a')
      sun.addColorStop(.55, '#ff74241a')
      sun.addColorStop(1, '#5c21486b')
      air.fillStyle = sun
      air.fillRect(0, 0, size, size)
    }
    if (!storm) return
    air.strokeStyle = '#caedff8a'
    air.lineWidth = 1.8
    air.beginPath()
    for (const [x, y, len] of drops) {
      const px = (x + size - (t * len * 16) % size) % size
      const py = (y + t * len * 41) % size
      air.moveTo(px, py)
      air.lineTo(px - len * .36, py + len)
    }
    air.stroke()
    const elapsed = (t + 5.6) % 8
    if (elapsed < .75 && !reduced.matches) {
      air.globalAlpha = Math.sin(elapsed * Math.PI / .75) * .46
      air.fillStyle = '#b2cfff66'
      air.fillRect(0, 0, size, size)
      air.strokeStyle = '#f3fdff'
      air.lineWidth = 4
      air.stroke(new Path2D('M682 0l-72 97 29-5-67 88 17-2-54 66M610 97l-40 14-9 31-32 10'))
      air.globalAlpha = 1
    }
  }
  const plane = new Path2D('M0-44Q6-43 6-23L7-10 43 14V21L6 11 4 32 15 40V44L0 41-15 44V40L-4 32-6 11-43 21V14L-7-10-6-23Q-6-43 0-44Z')
  function fly(t) {
    clouds(t, false)
    const travel = ((t + 2.3) % 21) / 12
    if (travel > 1) return
    air.save()
    air.translate(-150 + travel * 1220, 693 - travel * 541)
    air.rotate(1.154)
    air.scale(.76, .76)
    const trail = air.createLinearGradient(0, 0, 0, 250)
    trail.addColorStop(0, '#ffffffad')
    trail.addColorStop(1, '#ffffff00')
    air.fillStyle = trail
    for (const x of [-18, 18]) air.fillRect(x, 11, 3.5, 245)
    air.shadowColor = '#151e3999'
    air.shadowOffsetY = 14
    air.shadowBlur = 6
    air.fillStyle = '#e5faff'
    air.fill(plane)
    air.restore()
  }
  const start = performance.now()
  let last = -Infinity
  function frame(now) {
    if (!board.isConnected) return
    if (now - last >= 40) {
      last = now
      air.clearRect(0, 0, size, size)
      const t = (now - start) / 1000
      if (field) wind(t, scene.dataset.sky)
      else fly(t)
    }
    if (!reduced.matches) requestAnimationFrame(frame)
  }
  frame(start)
}

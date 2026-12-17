'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { season } = require('./browser.cjs')
const { pathToFileURL } = require('node:url')
const { chromium, webkit } = require('playwright')

const [folder, port, name, filename] = process.argv.slice(2)
assert.ok(folder && /^\d+$/.test(port) && ['chromium', 'webkit'].includes(name) && filename,
  'node tests/pitch.cjs OUT PORT chromium|webkit VERIFY/defense.html')
const file = fs.realpathSync(filename)
assert.notEqual(file, path.resolve('artifacts/defense.html'), 'Укажите свежий файл verify')
const html = fs.readFileSync(file, 'utf8')
const expected = JSON.parse(html.split('id="data">')[1].split('</script>')[0])
assert.deepEqual(expected.audit, JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'audit.json'))))
assert.ok(html.includes(fs.readFileSync('static/defense.js', 'utf8')))
const out = path.join(folder, name)
fs.mkdirSync(out, { recursive: true })
const origin = 'http://127.0.0.1:' + port
const local = pathToFileURL(file).href
const errors = []
const targets = [40, 80, 140, 180, 220, 260, 305, 350, 395]
const speakers = [4, 2, 2, 1, 1, 3, 3, 3, 4]
const text = async (page, selector) => (await page.locator(selector).innerText()).replace(/\s+/g, ' ')
const shot = (page, label) => page.screenshot({ path: path.join(out, label + '.png') })

async function context(browser, offline) {
  const ctx = await browser.newContext({
    viewport: { width: 1366, height: 768 }, locale: 'ru-RU', timezoneId: 'America/New_York',
  })
  ctx.setDefaultTimeout(6000)
  ctx.on('page', page => {
    page.on('pageerror', e => errors.push(String(e)))
    page.on('console', m => {
      if (['error', 'warning'].includes(m.type())) errors.push(m.text())
    })
  })
  ctx.on('request', request => {
    const url = request.url()
    if (url === local || /^(blob|data):/.test(url)) return
    if (offline || !url.startsWith(origin + '/')) errors.push(url)
  })
  await ctx.route(/^https?:/, route => {
    if (!offline && route.request().url().startsWith(origin + '/')) return route.continue()
    return route.abort()
  })
  // WebKit's offline flag also blocks file://. The route above blocks HTTP(S) in both.
  if (offline && name === 'chromium') await ctx.setOffline(true)
  return ctx
}

async function live(browser) {
  const ctx = await context(browser, false)
  const app = await ctx.newPage()
  const act = async (action, value) => {
    const suffix = value ? '[data-value="' + value + '"]' : ''
    await app.locator('[data-act="' + action + '"]' + suffix).first().click()
    await app.waitForSelector('body:not(.busy) main')
  }
  await app.goto(origin)
  await act('go', 'demo')
  const response = ctx.waitForEvent('response', r => r.url() === origin + '/export/defense.html')
  const opened = app.waitForEvent('popup')
  await app.locator('a[href="/export/defense.html"]').click()
  const deck = await opened
  const headers = (await response).headers()
  assert.match(headers['content-security-policy'], /default-src 'self'; style-src 'self' 'unsafe-inline'/)
  await deck.waitForSelector('#slide .numbers')
  assert.deepEqual(JSON.parse(await deck.locator('#data').textContent()), expected)
  assert.equal(await deck.locator('script#presentation').count(), 0)
  if (name === 'webkit') await deck.locator('#pause').focus()
  else await deck.keyboard.press('Tab')
  assert.equal(await deck.evaluate(() => document.activeElement.id), 'pause')
  await deck.keyboard.press('Enter')
  await app.bringToFront()
  await app.waitForTimeout(1200)
  await deck.bringToFront()
  await deck.locator('#pause').click()
  const paused = await text(deck, '#elapsed')
  assert.notEqual(paused, '0:00')
  await deck.waitForTimeout(1100)
  assert.equal(await text(deck, '#elapsed'), paused)
  await deck.locator('#pause').click()
  const started = Date.now()
  for (const [slide, scenario, codes] of [
    [3, '1', ['OK']],
    [3, '2', ['SUPPLIER_NOT_ALLOWED']],
    [4, '5', ['OK_REVOKE', 'SUPPLIER_REVOKED']],
    [4, '3', ['CATEGORY_LIMIT']],
    [5, '6', ['OK_FREEZE', 'FROZEN']],
    [6, '4', ['OK_EXPIRE', 'EXPIRED', 'OK_RETURN', 'OK_CLOSE']],
    [7, 'refund', ['OK_SNAPSHOT', 'OK_REFUND', 'REFUND_EXCEEDS_ORIGINAL', 'OK_EXPIRE', 'OK_RETURN', 'OK_CLOSE']],
  ]) {
    await deck.bringToFront()
    await deck.keyboard.press(String(slide))
    await app.bringToFront()
    if (scenario === 'refund') await season(app, 'refund')
    else {
      await act('go', 'demo')
      await act('scenario', scenario)
    }
    for (const code of codes) {
      await act('step')
      assert.equal(await text(app, '.demo-result [role=status] small'), code)
    }
    if (scenario === '5') {
      assert.match(await text(app, 'main .summary'), /Проведено оплат\s*1 .*P001.*280 000 ₽.*1 420 000 ₽/)
      assert.match(await text(app, 'main'), /INV-P002/)
    }
    if (scenario === '4' || scenario === 'refund') {
      await act('go', 'report')
      assert.ok((await text(app, 'main')).includes(scenario === '4' ? '141 500' : '158 100'))
      await shot(app, 'report-' + scenario)
    }
  }
  console.log('Технический прогон 17 шагов и двух отчётов, мс', Date.now() - started)
  await deck.bringToFront()
  const beforeReload = await text(deck, '#elapsed')
  await deck.reload()
  assert.match(await text(deck, '#phase'), /^7 \/ 9/)
  assert.equal(await text(deck, '#pause'), 'Продолжить')
  assert.notEqual(await text(deck, '#elapsed'), '0:00')
  const seconds = value => value.split(':').reduce((total, part) => total * 60 + Number(part), 0)
  assert.ok(seconds(await text(deck, '#elapsed')) >= seconds(beforeReload))
  await deck.locator('#pause').click()
  await deck.keyboard.press('8')
  await deck.keyboard.press('9')
  await deck.locator('#next').click()
  await deck.reload()
  await download(deck, 'technical')
  await ctx.close()
}

async function download(deck, label) {
  const pending = deck.waitForEvent('download')
  await deck.locator('#saveTime').click()
  const saved = path.join(out, label + '.json')
  await (await pending).saveAs(saved)
  const timing = JSON.parse(fs.readFileSync(saved, 'utf8'))
  assert.deepEqual(timing.sections.map(s => s.target_end), targets)
  assert.deepEqual(timing.sections.map(s => s.speaker), speakers)
  assert.ok(timing.active_seconds > 0)
  assert.equal(timing.active_seconds, timing.sections.reduce((sum, s) => sum + s.active_seconds, 0))
  return timing
}

async function offline(browser) {
  const ctx = await context(browser, true)
  const page = await ctx.newPage()
  await page.goto(local)
  await page.waitForSelector('#slide .numbers')
  assert.deepEqual(JSON.parse(await page.locator('#data').textContent()), expected)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await page.setViewportSize({ width, height })
    await page.keyboard.press('1')
    for (let i = 0; i < targets.length; i++) {
      if (i) await page.keyboard.press('ArrowRight')
      assert.ok((await text(page, '#phase')).startsWith((i + 1) + ' / 9'))
      assert.equal(await page.locator('#notes p').textContent(), expected.speech[i])
      const layout = await page.evaluate(async () => {
        await document.fonts.ready
        return [document.documentElement.scrollWidth, document.documentElement.scrollHeight,
          document.fonts.check('17px Inter', 'Аванс')]
      })
      assert.deepEqual(layout, [width, height, true], 'Экран ' + (i + 1) + ' ' + layout)
      await shot(page, width + '-' + (i + 1))
      if (i === 3) assert.match(await text(page, '#slide'), /MAIN.*двух оплат.*сценарии 05.*после P001/)
      if (i === 4) assert.match(await text(page, '#slide'), /По T017 списано 0 ₽, в кошельке осталось 339 500 ₽/)
      if (i === 6) assert.match(await text(page, '#slide'), /3 800 л топлива.*1 800 л по P007/)
      if (i === 2) {
        const row = page.locator('.log summary').nth(1)
        await row.focus()
        await page.keyboard.press('Enter')
        assert.match(await text(page, 'details[open] p'), /56 000 ₽.*Движение 0 ₽.*Без проводки/)
        await page.keyboard.press('Enter')
      }
    }
  }
  assert.match(await text(page, '#costs'), /420 ч.*144 000/)
  await page.locator('#share').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator('#share').inputValue(), '26')
  await page.locator('#share').fill('50')
  assert.match(await text(page, '#costs'), /-18 000/)
  await shot(page, 'negative')
  await page.reload()
  await page.waitForSelector('#share')
  assert.equal(await page.locator('#share').inputValue(), '50')
  await page.locator('#reset').click()
  await page.reload()
  await page.waitForSelector('#slide .numbers')
  await page.clock.install()
  const stop = new Date(Date.now() + 2000)
  await page.clock.pauseAt(stop)
  await page.locator('#pause').click()
  for (const [i, end] of targets.entries()) {
    await page.clock.fastForward((end - (targets[i - 1] || 0)) * 1000)
    await page.keyboard.press('ArrowRight')
  }
  const timing = await download(page, 'simulated')
  assert.equal(timing.active_seconds, 395)
  assert.deepEqual(timing.sections.map(s => s.active_seconds), targets.map((t, i) => t - (targets[i - 1] || 0)))
  await page.locator('#reset').click()
  assert.equal(await text(page, '#elapsed'), '0:00')
  await ctx.close()
}

async function edgeCases(browser) {
  const ctx = await context(browser, true)
  const page = await ctx.newPage()
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      get() { throw new Error('Storage disabled') },
    })
  })
  await page.goto(local)
  await page.keyboard.press('8')
  assert.match(await text(page, '#status'), /Хранилище недоступно/)
  assert.match(await text(page, '#slide'), /158 100/)
  const testPage = async data => {
    const test = await ctx.newPage()
    const raw = JSON.stringify(data).replaceAll('<', '\\u003c')
    await test.setContent(html.replace(/(id="data">).*?(<\/script>)/s, (_, start, end) => start + raw + end))
    return test
  }
  const empty = await testPage({})
  assert.match(await text(empty, 'h1'), /недоступен/)
  assert.equal(await empty.locator('#next').isDisabled(), true)
  const longData = structuredClone(expected)
  longData.events.P001.invoice = 'INV-' + 'A'.repeat(100)
  const long = await testPage(longData)
  await long.keyboard.press('3')
  assert.match(await text(long, '.log'), /A{100}/)
  assert.ok(await long.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await ctx.close()
}

async function main() {
  const browser = await (name === 'chromium' ? chromium : webkit).launch()
  try {
    await live(browser)
    await offline(browser)
    await edgeCases(browser)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
  console.log('PASS pitch ' + name)
}
main().catch(error => {
  console.error(error, errors)
  process.exitCode = 1
})

const { chromium, webkit } = require('playwright')
const assert = require('node:assert/strict')
const { navigate, season } = require('./browser.cjs')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const out = process.argv[2] || '../screenshots'
const url = 'http://127.0.0.1:' + (process.argv[3] || 8025) + '/'
const engine = process.argv[4] === 'webkit' ? webkit : chromium
const standalone = pathToFileURL(path.resolve('artifacts/defense.html')).href
const errors = [],
  shots = []
;(async () => {
  const browser = await engine.launch()
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ru-RU' })
  ctx.setDefaultTimeout(4500)
  ctx.on('page', (p) => {
    p.on('console', (m) => {
      if (['warning', 'error'].includes(m.type())) errors.push(m.text())
    })
    p.on('pageerror', (e) => errors.push(String(e)))
  })
  ctx.on('request', (r) => {
    if (
      !r.url().startsWith(url) &&
      !r.url().startsWith('data:') &&
      !r.url().startsWith('blob:') &&
      r.url() !== standalone
    )
      errors.push(r.url())
  })
  const page = await ctx.newPage()
  const idle = () => page.waitForSelector('body:not(.busy) main')
  const act = async (a, v) => {
    await page
      .locator('[data-act="' + a + '"]' + (v ? '[data-value="' + v + '"]' : ''))
      .first()
      .click()
    await idle()
  }
  const has = async (p, txt, scope = 'body') =>
    assert.ok(
      (await p.locator(scope).first().innerText()).replace(/\s/g, ' ').includes(txt),
      'missing ' + txt + ' in ' + scope,
    )
  async function shot(name, p = page) {
    await p.evaluate(() => document.fonts.ready)
    await p.waitForTimeout(210)
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      name + ' overflow',
    )
    await p.screenshot({ path: out + '/' + name + '.png', fullPage: true, animations: 'disabled' })
    shots.push(name)
  }
  try {
    await page.goto(url)
    await idle()
    await page.locator('aside [data-act=role]').click()
    await page.locator('dialog input[name=value][value=bank]').check()
    await page.locator('dialog [type=submit]').click()
    await idle()
    await navigate(page, 'home')
    assert.equal(await page.locator('.mark').count(), 7)
    await page.locator('.mark').nth(1).focus()
    await page.keyboard.press('Enter')
    await has(page, 'P001', 'dialog')
    await act('close')
    await act('insight', 'flow')
    await shot('34-flow')
    await act('series', 'net')
    await page.locator('.mark').last().hover()
    await has(page, '1 360 500', '.mark:last-child')
    await shot('35-net')
    await act('insight', 'decisions')
    await shot('36-decisions')
    await page.locator('button.ranking').filter({ hasText: 'Лимиты и остаток' }).click()
    await has(page, 'CATEGORY_LIMIT')
    await has(page, 'SINGLE_LIMIT')
    assert.equal(await page.locator('main tbody tr').count(), 2)
    await shot('37-limit-log')
    await act('insight', 'decisions')
    await page.locator('.ranking').first().click()
    await has(page, 'P003')
    await act('go', 'analytics')
    await page.locator('.map-title summary').click()
    await act('insight', 'decisions')
    await page.locator('.metric').filter({ hasText: 'Повтор' }).click()
    assert.equal(await page.locator('main tbody tr').count(), 1)
    await has(page, 'T003')
    await act('go', 'analytics')
    await page.locator('.map-title summary').click()
    await act('insight', 'prices')
    for (const [value, total] of [
      ['0', '1 558 500'],
      ['5', '1 636 425'],
      ['15', '1 792 275'],
      ['20', '1 870 200'],
      ['10', '1 714 350'],
    ]) {
      await act('increase', value)
      await has(page, total, '.summary')
    }
    await has(page, '14 350', '.summary')
    await has(page, '31 200', '.summary')
    await shot('38-prices')
    await page.locator('.sources summary').click()
    await has(page, 'МХК АТОМ', '.sources')
    await shot('39-sources')
    await page.locator('.twin').first().click()
    await has(page, 'Семена', 'dialog')
    await act('close')
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('40-mobile-prices')
    await act('insight', 'decisions')
    await shot('41-mobile-decisions')
    await act('insight', 'flow')
    await shot('42-mobile-flow')
    await page.setViewportSize({ width: 1366, height: 900 })
    await act('go', 'demo')
    await shot('43-demo')
    assert.equal(await page.locator('main [data-act="scenario"]').count(), 6)
    assert.doesNotMatch(await page.locator('main').innerText(), /Показ для жюри|Проверка расчётов/)
    const notebook = await ctx.newPage()
    await notebook.goto(url + 'export/notebook.html')
    await notebook.waitForSelector('h1')
    await has(notebook, '16 600')
    await notebook.locator('summary').first().click()
    await has(notebook, 'def compare')
    await shot('46-notebook', notebook)
    const notebookDownload = notebook.waitForEvent('download')
    await notebook.locator('a[download]').click()
    const saved = JSON.parse(fs.readFileSync(await (await notebookDownload).path(), 'utf8'))
    assert.equal(saved.nbformat, 4)
    assert.equal(saved.cells.filter((c) => c.cell_type === 'code').length, 4)
    await notebook.close()
    const deck = await ctx.newPage()
    await deck.goto(url + 'export/defense.html')
    await deck.waitForSelector('h1')
    await has(deck, '19 000')
    await deck.locator('#pause').click()
    await deck.waitForFunction(() => document.querySelector('#elapsed').textContent !== '0:00')
    await deck.locator('#pause').click()
    const paused = await deck.locator('#elapsed').textContent()
    await deck.waitForTimeout(1100)
    assert.equal(await deck.locator('#elapsed').textContent(), paused)
    await deck.locator('#pause').click()
    await deck.keyboard.press('ArrowRight')
    await deck.keyboard.press('ArrowLeft')
    for (let i = 1; i <= 9; i++) {
      await has(deck, i + ' / 9', '#phase')
      await deck.locator('#notes summary').click()
      assert.ok((await deck.locator('#notes p').innerText()).length > 90)
      await deck.locator('#notes summary').click()
      await shot('defense-' + i, deck)
      if (i === 3) {
        await deck.locator('.log summary').first().click()
        await has(deck, '280 000', '.log details[open] p')
      }
      if (i !== 9) await deck.locator('#next').click()
    }
    await has(deck, '144 000')
    await has(deck, '420 ч')
    await deck.locator('#share').fill('50')
    await has(deck, '-18 000')
    await shot('defense-risk', deck)
    await deck.locator('#next').click()
    await has(deck, 'Репетиция завершена')
    const download = deck.waitForEvent('download')
    await deck.locator('#saveTime').click()
    const timing = JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'))
    assert.equal(timing.sections.length, 9)
    assert.equal(
      timing.active_seconds,
      timing.sections.reduce((a, r) => a + r.active_seconds, 0),
    )
    await deck.locator('#reset').click()
    await has(deck, '0:00', '#elapsed')
    await deck.close()
    await season(page, 'refund')
    await act('finish')
    await act('go', 'analytics')
    await page.locator('.map-title summary').click()
    await act('insight', 'flow')
    await act('series', 'balance')
    assert.equal(await page.locator('.mark').count(), 11)
    await has(page, '1 541 900', 'main tbody tr')
    await shot('44-refund-flow')
    await navigate(page, 'runs')
    await act('new', 'draft')
    await act('go', 'analytics')
    await page.locator('.map-title summary').click()
    await act('insight', 'flow')
    await has(page, 'График появится')
    await shot('45-no-data')
    // WebKit's offline emulation blocks even file://. Intercept all HTTP(S) there.
    if (engine === webkit)
      await ctx.route(/^https?:/, (route) => {
        errors.push(route.request().url())
        return route.abort()
      })
    else await ctx.setOffline(true)
    const file = await ctx.newPage()
    await file.setViewportSize({ width: 390, height: 844 })
    await file.goto(standalone)
    await file.waitForSelector('h1')
    for (let i = 1; i <= 9; i++) {
      await has(file, i + ' / 9', '#phase')
      assert.ok(
        await file.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'mobile deck ' + i,
      )
      if (i === 7) await shot('defense-mobile', file)
      if (i !== 9) await file.locator('#next').click()
    }
    await has(file, '144 000')
    assert.deepEqual(errors, [])
    console.log(
      'PASS',
      shots.length,
      'screens. Charts, journal, five price scenarios, supplier totals, refund, timer JSON and offline file. No external requests or console errors.',
    )
  } catch (err) {
    console.error(err, shots.at(-1), errors)
    process.exitCode = 1
  } finally {
    await browser.close()
  }
})()

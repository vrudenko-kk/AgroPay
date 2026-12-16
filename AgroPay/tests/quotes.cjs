const assert = require('node:assert/strict')
const { navigate } = require('./browser.cjs')
const { chromium, webkit } = require('playwright')
const [out = 'quotes', port = '8113', engine = 'chromium'] = process.argv.slice(2)
const url = 'http://127.0.0.1:' + port + '/'

;(async () => {
  const browser = await (engine === 'webkit' ? webkit : chromium).launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    page.on('request', r => { if (!r.url().startsWith(url)) errors.push(r.url()) })
    const idle = () => page.waitForSelector('body:not(.busy) main')
    const act = async (action, value) => {
      await page.locator(`[data-act="${action}"]` + (value ? `[data-value="${value}"]` : '')).first().click()
      await idle()
    }
    const panel = page.locator('.quote-panel')
    const mode = page.locator('#quote-mode')
    const prices = async () => {
      await navigate(page, 'analytics')
      if (await page.locator('.map-title summary').isVisible())
        await page.locator('.map-title summary').click()
      await act('insight', 'prices')
    }
    const content = async () => (await panel.innerText()).replace(/\s/g, ' ')
    await page.goto(url)
    await idle()
    await prices()
    assert.match(await content(), /Нет подтверждённых/)
    // Exercise rejected and unverified input without touching the real CSV.
    const states = await page.evaluate(() => {
      const original = state.basket.quotes
      try {
        const rows = structuredClone(state.basket.example.rows)
        state.basket.quotes = { rows }
        const missing = quotePanel()
        rows.forEach(q => Object.assign(q, { start: '2000-01-01', end: '2099-06-01', checked: true, source: 'KP-X-' + q.line }))
        rows[0].vat = '10%'
        const mixed = quotePanel()
        rows[0].start = '2099-05-01'
        const future = quotePanel()
        return { missing, mixed, future }
      } finally {
        state.basket.quotes = original
      }
    })
    assert.match(states.missing, /Нет документа/)
    assert.doesNotMatch(states.missing, /Выгоднее/)
    assert.match(states.mixed, /разные ставки НДС/)
    assert.match(states.future, /Ещё не действует/)
    assert.match(states.future, /Проверено человеком/)
    await mode.selectOption('example')
    assert.ok(await mode.evaluate(el => el === document.activeElement))
    for (const value of ['Выгоднее Б', '340 000', '338 000', '+6 000', '19 000', '147 000', '84,50', '2 000'])
      assert.ok((await content()).includes(value), value)
    await panel.locator('summary').focus()
    await page.keyboard.press('Enter')
    assert.match(await content(), /84 ₽ × 4000 \+ 2 000 ₽ = 338 000 ₽/)
    await page.evaluate(() => document.fonts.ready)
    await panel.screenshot({ path: out + '/cost.png' })
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.ok(await panel.locator("td").evaluateAll(cells => cells.every(cell =>
      cell.scrollHeight <= cell.clientHeight + 1 && cell.scrollWidth <= cell.clientWidth + 1)))
    await panel.screenshot({ path: out + '/mobile.png' })
    await page.setViewportSize({ width: 1366, height: 900 })
    // Use expired offer input instead of changing the system clock.
    await mode.selectOption('quotes')
    await page.evaluate(() => { state.basket.example.rows[1].end = '2027-04-14' })
    await mode.selectOption('example')
    await panel.getByText(/Истекло/).first().waitFor()
    assert.match(await content(), /Подходит только А/)
    await panel.screenshot({ path: out + '/expired.png' })
    await navigate(page, 'runs')
    await act('new', 'draft')
    await prices()
    assert.equal(await mode.inputValue(), 'quotes')
    assert.deepEqual(errors, [])
    console.log('PASS', engine, 'quotes')
  } finally {
    await browser.close()
  }
})().catch(e => { console.error(e); process.exitCode = 1 })

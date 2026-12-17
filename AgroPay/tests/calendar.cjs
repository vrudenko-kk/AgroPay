// Use a disposable database. These checks create isolated runs and a payment.
const { chromium, webkit } = require('playwright')
const assert = require('node:assert/strict')
const { navigate, season } = require('./browser.cjs')
const fs = require('node:fs')
const out = process.argv[2] || '../screenshots'
const url = 'http://127.0.0.1:' + (process.argv[3] || 8025) + '/'
const engine = process.argv[4] === 'webkit' ? webkit : chromium
;(async () => {
  const browser = await engine.launch()
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1024 },
    locale: 'ru-RU',
    timezoneId: 'America/New_York',
  })
  page.setDefaultTimeout(4500)
  const issues = [],
    shots = []
  page.on('pageerror', (e) => issues.push(String(e)))
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) issues.push(m.text())
  })
  page.on('request', (r) => {
    if (!r.url().startsWith(url) && !r.url().startsWith('data:')) issues.push(r.url())
  })
  const idle = () => page.waitForSelector('body:not(.busy) main')
  const click = async (q) => {
    await page.locator(q).first().click()
    await idle()
  }
  const act = (a, v) => click('[data-act="' + a + '"]' + (v ? '[data-value="' + v + '"]' : ''))
  const map = () => navigate(page, 'analytics')
  const day = (d) => act('calDay', '2027-' + d)
  const has = async (selector, t) => {
    const actual = (await page.locator(selector).first().innerText()).replace(/\s+/g, ' ')
    assert.ok(actual.includes(t), selector + ' expected ' + t + ' in ' + actual)
  }
  const fit = async () =>
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'horizontal overflow',
    )
  const shot = async (n) => {
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(180)
    await fit()
    await page.screenshot({
      animations: 'disabled',
      path: out + '/' + n + '.png',
      fullPage: !(await page.locator('dialog[open]').count()),
    })
    shots.push(n)
  }
  const period = async (v) => {
    await click('.map-period summary')
    await act('calPeriod', v)
  }
  const role = async (v) => {
    await click('aside [data-act=role]')
    await page.locator(`dialog input[name=value][value="${v}"]`).check()
    await click('dialog button[type=submit]')
  }
  try {
    await page.goto(url + '?view=analytics')
    await idle()
    await has('h1', 'Карта расходов')
    await has('.cal-donut', '1 360 500')
    await has('.map-balance', '339 500')
    await has('.cal-structure', '6 оплат')
    // Only the reference scenario has a fixed month, weekday and number of weeks.
    await act('go', 'demo')
    await act('scenario', '6')
    await map()
    await has('.month-meta', '828 500')
    await has('.month-meta', '3 отказа')
    await has('.cal-reference', '10:00 МСК')
    await has('.cal-details', '19 000')
    await has('.map-period', '15 марта — 15 апреля 2027')
    await has('.cal-day[aria-pressed=true]', '68 000')
    await has('.cal-day[aria-current=date]', '166 000')
    await has('.cal-category', '648 000')
    assert.equal(await page.locator('.month-grid > .cal-day').count(), 35)
    assert.equal(await page.locator('.cal-category').count(), 4)
    const expected = [532000, 0, 408000, 254500, 166000]
    const bars = await page.locator('.week-stack').evaluateAll((els) =>
      els.map((el) => [
        el.textContent.replace(/\D/g, ''),
        Array.from(el.children)
          .filter((i) => i.tagName === 'I')
          .reduce((total, i) => total + i.getBoundingClientRect().height, 0) /
          el.getBoundingClientRect().height,
      ]),
    )
    assert.deepEqual(
      bars.map(([n]) => +n),
      expected,
    )
    bars.forEach(([, h], i) =>
      assert.ok(Math.abs(expected[i] / expected[0] - h) < 0.005, JSON.stringify(bars)),
    )
    await shot('00-calendar')
    await click('.cal-open')
    await has('dialog', 'CATEGORY_LIMIT')
    await has('dialog', 'T014')
    await shot('map-refusal')
    await act('close')
    await click('.org')
    await has('dialog', 'Условия')
    await act('close')
    await click('.map-title summary')
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.map-menu[open]').count(), 0)
    const file = page.waitForEvent('download')
    await click('.map-tools a')
    assert.ok(fs.readFileSync(await (await file).path(), 'utf8').includes('AgroPay'))
    for (const [width, height] of [
      [320, 640],
      [375, 812],
      [425, 896],
      [768, 1024],
      [982, 640],
      [1024, 768],
      [1280, 800],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await fit()
    }
    await shot('map-mobile')
    await day('04-15')
    await has('.paid-balance b', '339 500')
    await has('.paid-amount', '2 000 л × 83 ₽')
    await click('.paid-balance button')
    await has('dialog', 'P006')
    await act('close')
    await act('menu')
    await click('nav [data-value=home]')
    await act('menu')
    await map()
    await page.setViewportSize({ width: 1366, height: 900 })
    await shot('map-paid')
    await day('04-14')
    await has('.cal-details', 'заявок и возвратов нет')
    await click('.month-controls button:not(:disabled)')
    await has('.month-controls', 'Март 2027')
    await has('.month-meta', '532 000')
    await day('03-17')
    assert.equal(await page.locator('.cal-entry').count(), 2)
    await click('.cal-entry')
    await has('.cal-details', 'Без повторного списания')
    await shot('map-replay')
    await click('.cal-open')
    await has('dialog', 'IDEMPOTENT_REPLAY')
    await act('close')
    await page.locator('.cal-week').first().focus()
    await page.keyboard.press('Enter')
    await has('.cal-details', '15 марта')
    await period('month')
    await has('.cal-donut', '828 500')
    await has('.cal-structure', '4 оплаты')
    await act('calCategory', 'FERT')
    assert.equal(await page.locator('dialog tr[data-act=event]').count(), 2)
    await shot('map-category')
    await click('dialog tr[data-act=event]')
    await has('dialog', 'P003')
    await act('close')
    await period('week')
    await has('.cal-donut', '166 000')
    assert.equal(await page.locator('button.cal-day').count(), 7)
    await shot('map-week')
    await period('season')
    await click('.map-title summary')
    await act('insight', 'flow')
    await has('h1', 'Аналитика')
    await act('insight', 'map')
    await navigate(page, 'runs')
    await act('new', 'copy')
    await map()
    await act('pay')
    await page.locator('dialog [name=invoice]').selectOption('INV-T011')
    await click('dialog button[type=submit]')
    await has('dialog', 'Условия соблюдены')
    await act('confirm')
    await has('dialog', 'OK')
    await act('close')
    await has('.map-balance', '315 500')
    await has('.cal-donut', '1 384 500')
    const total = await page.evaluate(() => {
      const start = monthStart(localDay(s.time))
      return s.events.filter(e => e.kind === 'PAY' && e.result === 'ACCEPTED' && localDay(e.time) >= start)
        .reduce((acc, e) => acc + e.amount, 0) / 100
    })
    await has('.month-meta', total.toLocaleString('ru-RU').replace(/\s/g,' '))
    await has('.cal-reference', 'INV-T011')
    await has('.cal-day[aria-pressed=true]', '190 000')
    assert.equal(await page.locator('.cal-entry').count(), 2)
    await shot('map-after-payment')
    await page.reload()
    await idle()
    await has('.cal-donut', '1 384 500')
    await role('bank')
    await map()
    await has('.map-tools', 'Заморозить')
    await shot('map-bank')
    await role('supplier')
    assert.equal(await page.locator('.expense-map, [data-value=analytics]').count(), 0)
    await role('farmer')
    await act('go', 'demo')
    await act('scenario', '6')
    await act('step')
    await act('go', 'home')
    await has('main', 'Банк приостановил оплату')
    assert.equal(await page.evaluate(() => s.status), 'FROZEN')
    await shot('34-frozen')
    await map()
    assert.equal(await page.locator('[data-act=pay]').count(), 0)
    await act('go', 'demo')
    await season(page, 'refund')
    await act('finish')
    await map()
    await has('.cal-donut', '1 558 500')
    await has('.cal-refund', '16 600')
    await has('.cal-refund', '1 541 900')
    await has('.cal-details', 'Возвращено в аванс')
    await has('.cal-details', '158 100')
    await has('.month-controls', 'Май 2027')
    await has('.month-meta', '15 400')
    await shot('map-refund')
    await click('.cal-open')
    await has('dialog', 'OK_REFUND')
    await act('close')
    await page.locator('.cal-entry').last().click()
    await click('.cal-open')
    await has('dialog', 'REFUND_EXCEEDS_ORIGINAL')
    await act('close')
    await click('.week-actions button')
    await fit()
    await navigate(page, 'runs')
    await act('new', 'draft')
    await map()
    await has('.cal-structure', 'Нет оплат')
    await has('.map-tools', 'Настроить аванс')
    assert.equal(await page.locator('.week-stack i').count(), 0)
    await shot('map-draft')
    await role('farmer')
    await map()
    await has('.map-tools', 'Принять условия')
    assert.deepEqual(issues, [])
    console.log(
      'PASS',
      shots.length,
      'screens. Moscow dates, amounts and bar proportions, receipts, filters, real payment, role isolation, freeze, refund and draft.',
      shots.join(' '),
    )
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})

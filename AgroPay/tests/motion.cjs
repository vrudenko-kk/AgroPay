// Run against a separate QA server, like calendar.cjs.
const assert = require('node:assert/strict')
const { chromium, webkit } = require('playwright')
const url = 'http://127.0.0.1:' + (process.argv[3] || 8025) + '/'

;(async () => {
  const browser = await (process.argv[4] === 'webkit' ? webkit : chromium).launch()
  try {
    const page = await browser.newPage({ reducedMotion: 'no-preference' })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript(() => {
      window.starts = []
      document.addEventListener('animationstart', (e) => window.starts.push(e.animationName))
    })
    const played = (name) => page.waitForFunction((n) => window.starts.includes(n), name)
    const idle = () => page.waitForSelector('body:not(.busy) main')
    const choose = (action, value) => page.locator(`[data-act="${action}"][data-value="${value}"]`).first().click()

    // A slow API keeps the splash up even after the plant has filled.
    let release
    const pending = new Promise((resolve) => { release = resolve })
    await page.route('**/api/state', async (route) => {
      await pending
      await route.continue()
    }, { times: 1 })
    await page.goto(url)
    await played('fill-plant')
    await page.evaluate(() => Promise.all(document.querySelector('.plant-fill').getAnimations().map((a) => a.finished)))
    assert.ok(await page.isVisible('#splash'))
    release()
    await idle()
    await played('draw-sector')
    await page.waitForSelector('#splash', { state: 'detached' })
    await choose('calDay', '2027-04-15')
    assert.equal(await page.locator('.enter-page, .cal-donut.revealed').count(), 0)
    await page.locator('.map-period summary').click()
    await choose('calPeriod', 'week')
    assert.ok(await page.isVisible('.cal-donut.revealed'))

    await page.locator('.map-title summary').click()
    await choose('insight', 'flow')
    await played('draw-line')
    await choose('series', 'net')
    await played('show-point')
    await choose('insight', 'decisions')
    await played('extend-bar')
    await page.locator('nav [data-value=analytics]').click()
    await page.locator('nav [data-value=home]').click()
    await played('move-indicator')
    assert.equal(await page.locator('nav [aria-current=page]').getAttribute('data-value'), 'home')

    await page.setViewportSize({ width: 320, height: 690 })
    await page.reload()
    await idle()
    await page.locator('.map-title summary').click()
    await choose('insight', 'prices')
    assert.equal(await page.evaluate(() => scrollY), 0)
    await choose('increase', '10')
    await played('resize-bar')
    await choose('insight', 'map')
    await page.locator('.week-bars').scrollIntoViewIfNeeded()
    await played('draw-line')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.reload()
    await idle()
    await page.locator('.map-title summary').click()
    await choose('insight', 'flow')
    assert.deepEqual(await page.evaluate(() => window.starts), [])
    assert.equal(await page.locator('#splash, .revealed, .enter-tab').count(), 0)

    await page.route('**/api/state', (route) =>
      route.fulfill({ status: 500, json: { error: 'Тестовая ошибка' } }), { times: 1 })
    await page.reload()
    await page.waitForSelector('[data-act=retry]')
    assert.equal(await page.locator('#splash').count(), 0)
    await page.locator('[data-act=retry]').click()
    await idle()
    assert.deepEqual(errors, [])
    console.log('PASS splash, navigation, chart updates, mobile, reduced motion and retry')
  } finally {
    await browser.close()
  }
})().catch((err) => {
  console.error(err)
  process.exitCode = 1
})

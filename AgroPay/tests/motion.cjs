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

    // A slow API keeps the full landscape visible after the entrance animation.
    let release
    const pending = new Promise((resolve) => { release = resolve })
    await page.route('**/api/state', async (route) => {
      await pending
      await route.continue()
    }, { times: 1 })
    await page.goto(url)
    await played('reveal-track')
    const favicon = await page.locator('link[rel=icon]').getAttribute('href')
    assert.equal(favicon, '/static/favicon.svg')
    assert.equal(await page.locator('#splash .app-icon').getAttribute('src'), favicon)
    await page.locator('.splash-track span').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
    await page.locator('.splash-farm').evaluate((img) => img.decode())
    for (const [width, height] of [[320, 690], [844, 390], [1440, 960]]) {
      await page.setViewportSize({ width, height })
      const farm = await page.locator('.splash-farm').boundingBox()
      assert.ok(farm.x <= 1 && farm.x + farm.width >= width - 1)
      assert.ok(Math.abs(farm.y + farm.height - height) < 1)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    assert.ok(await page.isVisible('#splash'))
    release()
    await idle()
    await played('draw-sector')
    for (const area of ['.brand', 'header']) {
      assert.equal(await page.locator(area + ' .app-icon').getAttribute('src'), favicon)
    }
    await page.waitForSelector('#splash', { state: 'detached' })
    await page.locator('button.cal-day:not([aria-pressed=true])').first().click()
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

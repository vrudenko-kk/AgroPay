// Run on a disposable local database. Downloads are kept outside the checkout.
const { chromium, webkit } = require('playwright')
const assert = require('node:assert/strict')
const { navigate } = require('./browser.cjs')
const fs = require('node:fs')
const path = require('node:path')
const [folder, port = '8000', browserName = 'chromium'] = process.argv.slice(2)
const url = 'http://127.0.0.1:' + port + '/'
const types = {
  pdf: ['application/pdf', '%PDF'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'PK'],
  csv: ['text/csv', '\ufeff'],
}

async function run() {
  fs.mkdirSync(folder, { recursive: true })
  const browser = await ({ chromium, webkit })[browserName].launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, locale: 'ru-RU',
    timezoneId: 'America/New_York', reducedMotion: 'reduce', acceptDownloads: true })
  const errors = []
  page.on('pageerror', err => errors.push(String(err)))
  page.on('console', msg => { if (['warning','error'].includes(msg.type())) errors.push(msg.text()) })
  page.setDefaultTimeout(7000)
  const idle = () => page.locator('body:not(.busy) main').waitFor()
  const click = async sel => { await page.locator(sel).first().click(); await idle() }
  const menu = () => click('.report-menu summary')
  const snap = async name => {
    await page.evaluate(() => document.fonts.ready)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: path.join(folder,name + '.png'), animations: 'disabled' })
  }
  const downloads = async who => {
    for (const [ext,[mime,magic]] of Object.entries(types)) {
      await menu()
      if (ext === 'pdf') await snap('report-' + who)
      const href = '/export/report.' + ext
      const link = page.locator('a[href="' + href + '"]')
      const bounds = await link.boundingBox()
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width)
      const [download] = await Promise.all([page.waitForEvent('download'), link.click()])
      assert.ok(download.suggestedFilename().endsWith('-report.' + ext))
      const dest = path.join(folder, who + '.' + ext)
      await download.saveAs(dest)
      const data = fs.readFileSync(dest)
      assert.ok(data.length > 1000 && data.subarray(0,8).toString('utf-8').startsWith(magic), ext)
      const response = await page.request.get(url.slice(0,-1) + href)
      assert.ok(response.ok())
      assert.equal(response.headers()['content-type'].split(';')[0], mime)
      assert.match(response.headers()['content-disposition'], /^attachment;/)
      if (ext === 'csv') {
        const text = data.toString('utf8')
        assert.ok(text.includes('Сверка') && text.includes('INV-T011'))
        assert.equal(text.includes('Проводки;'), who === 'bank')
      }
    }
  }
  try {
    await page.goto(url)
    await idle()
    assert.equal(page.url(),url)
    assert.match(await page.title(),/AgroPay/)
    assert.ok((await page.locator('main').innerText()).includes('Цифровой кошелёк'))
    assert.equal(await page.locator('.clock,[data-act=clock],vite-error-overlay,nextjs-portal').count(),0)
    await click('[data-act=pay]')
    assert.equal(await page.locator('dialog input[type=datetime-local],dialog [name=date]').count(),0)
    await page.locator('dialog [name=invoice]').selectOption('INV-T011')
    const key = await page.locator('dialog [name=keyField]').inputValue()
    await snap('payment')
    await click('dialog button[type=submit]')
    await click('[data-act=editPay]')
    assert.equal(await page.locator('dialog [name=invoice]').inputValue(),'INV-T011')
    await click('dialog button[type=submit]')
    const before = Date.now()
    const [request] = await Promise.all([
      page.waitForRequest(req=>req.url() === url + 'api/action'),
      click('dialog [data-act=confirm]'),
    ])
    assert.equal(request.postDataJSON().date,undefined)
    assert.equal(request.postDataJSON().key,key)
    assert.equal(request.postDataJSON().fromInvoice,'yes')
    const paid = await page.evaluate(() => s.events.at(-1))
    assert.equal(paid.code,'OK')
    assert.ok(Date.parse(paid.time) >= before-1000 && Date.parse(paid.time) <= Date.now())
    await click('dialog [data-act=close]')
    await navigate(page, 'report')
    await menu()
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.report-menu[open]').count(),0)
    await downloads('farmer')
    await click('aside [data-act=role]')
    await page.locator('dialog input[value=bank]').check()
    await click('dialog button[type=submit]')
    await navigate(page, 'report')
    await page.setViewportSize({width:390,height:844})
    await downloads('bank')
    await page.setViewportSize({width:320,height:700})
    await menu()
    await snap('report-narrow')
    await click('h1')
    assert.equal(await page.locator('.report-menu[open]').count(),0)
    assert.deepEqual(errors,[])
    console.log('PASS',browserName,'system time, both roles, six downloads and three viewports')
  } finally {
    await browser.close()
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})

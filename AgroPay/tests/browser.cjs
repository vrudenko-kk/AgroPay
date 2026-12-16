// Run against a separate local QA database. Optional Playwright 1.62+.
const { chromium, webkit } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const out = process.argv[2] || '../screenshots'
const url = 'http://127.0.0.1:' + (process.argv[3] || 8025) + '/'
const errors = [],
  files = []
;(async () => {
  const browser = await (process.argv[4] === 'webkit' ? webkit : chromium).launch()
  const page = await browser.newPage({ viewport: { width: 1536, height: 1024 }, locale: 'ru-RU' })
  page.setDefaultTimeout(4000)
  page.on('console', (m) => {
    if (['warning', 'error'].includes(m.type())) errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('request', (r) => {
    if (!r.url().startsWith(url) && !r.url().startsWith('data:')) errors.push(r.url())
  })
  const at = (q) => page.locator(q).first()
  const idle = () => page.waitForSelector('body:not(.busy) main')
  async function click(q) {
    await at(q).click()
    await idle()
  }
  const act = (a, v) => click('[data-act="' + a + '"]' + (v ? '[data-value="' + v + '"]' : ''))
  const go = (v) => act('go', v)
  const submit = () => click('dialog button[type=submit]')
  const change = (n, v) => at('dialog [name="' + n + '"]').selectOption(v)
  const fill = (n, v) => at('dialog [name="' + n + '"]').fill(v)
  const close = () => act('close')
  const has = async (text, selector = 'body') =>
    assert.ok(
      (await at(selector).innerText()).replace(/\s/g, ' ').includes(text),
      'Missing ' + text + ' in ' + selector,
    )
  async function shot(name) {
    await idle()
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(190)
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      name + ' overflows',
    )
    assert.ok(!(await page.locator('#error .bad').count()), name + ' form error')
    await page.screenshot({
      animations: 'disabled',
      path: out + '/' + name + '.png',
      fullPage: !(await page.locator('dialog[open]').count()),
    })
    files.push(name)
  }
  async function role(v, seller) {
    await click('aside [data-act=role]')
    await page.locator(`dialog input[name=value][value="${v}"]`).check()
    if (seller) await change('seller', seller)
    await submit()
  }
  async function done(code) {
    await has(code, 'dialog')
    await close()
  }
  async function download(f, content) {
    if (f === 'report') {
      await click('.report-menu summary')
      f = 'report.html'
    }
    const trigger = page.waitForEvent('download')
    await click('a[href*="' + f + '"]')
    const file = await trigger
    assert.ok(fs.readFileSync(await file.path(), 'utf8').includes(content))
  }
  try {
    await page.goto(url)
    await idle()
    assert.ok(await page.isVisible('.brand .app-icon'))
    assert.equal(await page.locator('link[rel=icon]').getAttribute('href'), '/static/favicon.svg')
    if (['monitor', 'expense'].includes(process.argv[5])) {
      await require(process.argv[5] === 'monitor' ? './monitor.cjs' : './expenses.cjs')({
        page,
        act,
        go,
        at,
        click,
        submit,
        change,
        fill,
        close,
        has,
        shot,
        role,
        done,
        download,
        idle,
      })
      assert.deepEqual(errors, [])
      console.log(
        'PASS',
        files.length,
        process.argv[5] === 'monitor'
          ? 'screens. Inline category, monitor, deadlines and cross-role review.'
          : 'screens. Expense request, version approval, supply, payment, refund, export, closure, isolation.',
      )
      return
    }
    assert.equal(page.url(), url)
    assert.ok((await page.title()).includes('AgroPay'))
    await has('Карта расходов')
    await go('home')
    await has('Целевой аванс')
    await has('339 500')
    await shot('01-overview')
    await act('category', 'FERT')
    await shot('02-category')
    await close()
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('03-mobile')
    await act('pay')
    await shot('04-mobile-payment')
    await close()
    await page.setViewportSize({ width: 1366, height: 900 })
    await go('runs')
    await act('new', 'copy')
    await act('pay')
    await change('invoice', 'INV-T011')
    await shot('05-payment')
    await fill('amount', '24001')
    await submit()
    await has('AMOUNT_MISMATCH', 'dialog')
    await shot('06-validation')
    await act('confirm')
    await done('AMOUNT_MISMATCH')
    await has('339 500')
    await act('pay')
    await change('invoice', 'INV-T011')
    await submit()
    await has('Условия соблюдены', 'dialog')
    await shot('07-confirm')
    await act('confirm')
    await has('OK', 'dialog')
    await shot('08-receipt')
    await close()
    await page.reload()
    await idle()
    await has('315 500')
    await go('invoices')
    await shot('09-invoices')
    await act('invoice', 'INV-T009')
    await shot('10-lines')
    await close()
    await go('journal')
    await shot('11-journal')
    await at('.filters [name=code]').selectOption('AMOUNT_MISMATCH')
    await has('AMOUNT_MISMATCH', 'tbody')
    await at('.filters [name=result]').selectOption('ACCEPTED')
    await shot('12-empty')
    await act('reset')
    await download('journal', 'AMOUNT_MISMATCH')
    for (const [num, codes] of Object.entries({
      1: ['OK'],
      2: ['SUPPLIER_NOT_ALLOWED'],
      3: ['CATEGORY_LIMIT'],
      4: ['OK_EXPIRE', 'EXPIRED', 'OK_RETURN', 'OK_CLOSE'],
      5: ['OK_REVOKE', 'SUPPLIER_REVOKED'],
      6: ['OK_FREEZE', 'FROZEN', 'OK_UNFREEZE', 'OK'],
      7: ['OK_SNAPSHOT', 'OK_REFUND', 'REFUND_EXCEEDS_ORIGINAL', 'OK_EXPIRE', 'OK_RETURN', 'OK_CLOSE'],
    })) {
      await go('demo')
      await act('scenario', num)
      if (num === '5') {
        await has('05 · P001 → INV-P002', '.scenario-card[data-value="5"]')
        await has('Отзыв допуска · 0 из 2')
        await has('P001', 'main .summary')
      }
      for (const code of codes) {
        await act('step')
        assert.equal((await at('main .notice small').innerText()).trim(), code)
        await shot('scenario-' + num + '-' + code)
        if (num === '3') await has('19 000')
        if (num === '5') {
          assert.equal(await at('main .summary .stat b').innerText(), '1')
          await has('280 000', 'main .summary')
          await has('1 420 000', 'main .summary')
          await has('INV-P002', code === 'OK_REVOKE' ? 'main .notice' : 'main dl')
        }
      }
      console.log('scenario', num, codes)
      if (num === '4' || num === '7') {
        await download('comparison', num === '4' ? 'T020' : 'R002')
        await go('report')
        await has(num === '4' ? '141 500' : '158 100')
        if (num === '7') {
          await has('Корректировка · KUPD-R001')
          await has('−200 л · −16 600 ₽')
          await has('3 800 л')
        }
        await shot(num === '4' ? '13-main' : '14-refund')
      }
    }
    await go('demo')
    await act('scenario', '0')
    await act('finish')
    await has('Прогон завершён')
    await go('runs')
    await shot('15-runs')
    await act('new', 'draft')
    await act('configure')
    await fill('cap', '425000')
    await shot('16-bank-config')
    await submit()
    await done('OK_CONFIG')
    await role('farmer')
    await act('sign')
    await shot('17-conditions')
    await submit()
    await done('OK_SIGN')
    await role('bank')
    await act('issue')
    await submit()
    await done('OK_ISSUE')
    assert.equal(await page.locator('[data-act=clock]').count(), 0)
    await shot('18-automatic-start')
    await has('Активен')
    await shot('19-bank')
    await act('hold')
    await fill('note', 'Проверка документов')
    await submit()
    await done('OK_FREEZE')
    await shot('20-frozen')
    await act('hold')
    await fill('note', 'Проверка завершена')
    await submit()
    await done('OK_UNFREEZE')
    await go('registry')
    await shot('21-registry')
    await act('permit', 'D01')
    await fill('note', 'Изменение реквизитов')
    await submit()
    await done('OK_REVOKE')
    await role('farmer')
    await act('request')
    await fill('note', 'Пересмотр сметы')
    await submit()
    await done('OK_REQUEST')
    await role('bank')
    await go('tasks')
    await shot('22-tasks')
    await act('resolve')
    await fill('note', 'Проверено')
    await submit()
    await done('OK_RESOLVE')
    await go('terms')
    await shot('23-terms')
    await act('configure')
    await fill('cap', '430000')
    await submit()
    await done('OK_PROPOSE')
    await role('farmer')
    await act('sign')
    await submit()
    await done('OK_SIGN')
    await role('supplier', 'D04')
    await shot('24-supplier')
    await act('invoiceNew')
    await fill('invoice', 'TEST-FUEL')
    await fill('item', 'FUEL-01')
    await fill('qty', '100')
    await shot('25-new-invoice')
    await submit()
    await done('OK_DOCUMENT')
    await role('farmer')
    await go('invoices')
    await act('invoice', 'TEST-FUEL')
    await act('pay', 'TEST-FUEL')
    await submit()
    await act('confirm')
    await done('OK')
    await role('supplier', 'D04')
    await go('delivery')
    await act('shipment')
    await act('submitDoc')
    await shot('26-upd')
    await submit()
    await done('OK_DOCUMENT')
    await role('farmer')
    await go('delivery')
    await shot('27-delivery')
    await act('accept')
    await shot('28-accept')
    await submit()
    await done('MATCHED')
    await role('supplier', 'D04')
    await go('delivery')
    await act('shipment')
    await act('correct')
    await fill('qty', '20')
    await at('dialog [name=amount]').focus()
    await shot('29-correction')
    await submit()
    await done('CORRECTED')
    await act('shipment')
    await shot('30-shipment')
    await act('refund')
    await shot('31-return')
    await submit()
    await done('OK_REFUND')
    await role('bank')
    await go('report')
    await has('1 660')
    await download('report', 'TEST-FUEL')
    await shot('32-bank-report')
    await has('1 693 360')
    // Replay expiration on the fixture timeline. A live expiry is tested with an injected clock.
    await go('demo')
    await act('scenario', '4')
    await act('finish')
    await go('home')
    await has('Закрыт')
    await shot('33-closed')
    assert.deepEqual(errors, [])
    console.log('PASS', files.length, 'screens. No console or external network errors.')
  } catch (err) {
    console.error(err, errors, files.at(-1), (await page.locator('body').innerText()).slice(-500))
    await page.screenshot({
      path:
        out +
        '/../error-' +
        (process.argv[5] || 'general') +
        '-' +
        (process.argv[4] || 'chromium') +
        '.png',
    })
    process.exitCode = 1
  } finally {
    await browser.close()
  }
})()

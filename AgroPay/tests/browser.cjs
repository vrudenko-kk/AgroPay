// Run against a separate local QA database. Optional Playwright 1.62+.
const { chromium, webkit } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')

// Navigate through the visible role-specific group, then its in-page tabs.
async function navigate(page, key) {
  const farmer = await page.locator('nav [data-value=journal]').count()
  const groups = farmer
    ? { tasks: 'terms', analytics: 'journal', report: 'journal', runs: 'demo' }
    : { terms: 'tasks', journal: 'monitor', registry: 'monitor', report: 'analytics', runs: 'demo' }
  const root = groups[key] || key
  await page.locator(`nav [data-value="${root}"]`).click()
  if (root !== key)
    await page.locator(`main > .filter-tabs [data-act=go][data-value="${key}"]`).click()
  await page.locator(`body:not(.busy) main[data-page="${key}"]`).waitFor()
}

// Farmers see the human-readable decision. Check its exact code in the same event.
async function expectDecision(page, code) {
  const event = await page.evaluate(() => state.event)
  assert.equal(event.code, code)
  const message = (await page.locator('dialog[open]').innerText()).replace(/\s/g, ' ')
  const expected = event.text.replace(/\s/g, ' ')
  assert.ok(message.includes(expected), expected + ' missing in ' + message)
  if (event.kind === 'PAY') assert.equal(await page.locator('dialog .explanation span').innerText(), code)
}

// datetime-local normalizes zero seconds away. Playwright checks the exact string after fill.
async function localDateTime(page, hours) {
  const value = await page.evaluate(h => iso(Date.parse(s.time) + h * 3600000), hours)
  return value.replace(/(T\d{2}:\d{2}):00$/, '$1')
}

async function season(page, variant) {
  await navigate(page, 'runs')
  await page.locator('[data-act=seasonMenu]').click()
  await page.locator(`dialog [data-act=season][data-value="${variant}"]`).click()
  await page.locator('body:not(.busy) main[data-page=demo]').waitFor()
}

module.exports = { navigate, expectDecision, localDateTime, season }

async function run() {
  const out = process.argv[2] || '../screenshots'
  const url = 'http://127.0.0.1:' + (process.argv[3] || 8025) + '/'
  const errors = [],
    files = []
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
  const act = async (a, v) => {
    const scope = (await page.locator('dialog[open]').count()) ? 'dialog ' : ''
    const target = `[data-act="${a}"]` + (v ? `[data-value="${v}"]` : '')
    await click(scope + (a === 'invoice' && !scope ? 'tr' + target + ' td:first-child' : target))
  }
  const go = (v) => navigate(page, v)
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
    await expectDecision(page, code)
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
        offset: hours => localDateTime(page, hours),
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
    await has('Цифровой кошелёк', 'h1')
    assert.equal(await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor),
      'rgb(241, 244, 237)')
    await go('analytics')
    await has('Карта расходов', 'h1')
    await go('home')
    await has('Остаток по статьям')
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
    await has('Сумма не совпадает со строками счёта', 'dialog')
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
    await expectDecision(page, 'OK')
    await shot('08-receipt')
    await close()
    await page.reload()
    await idle()
    await has('315 500', '.wallet-card')
    await go('invoices')
    await shot('09-invoices')
    await act('invoice', 'INV-T009')
    await shot('10-lines')
    await close()
    await role('bank')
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
      6: ['OK_FREEZE', 'FROZEN'],
      refund: ['OK_SNAPSHOT', 'OK_REFUND', 'REFUND_EXCEEDS_ORIGINAL', 'OK_EXPIRE', 'OK_RETURN', 'OK_CLOSE'],
    })) {
      if (num === 'refund') await season(page, 'refund')
      else {
        await go('demo')
        assert.equal(await page.title(), 'AgroPay · Сценарии')
        assert.equal(await page.locator('.scenario-card').count(), 6)
        await act('scenario', num)
        assert.equal(await page.locator('.demo-result').count(), 0)
        await has('0 из ' + codes.length, 'main .section')
      }
      if (num === '5') {
        await has('Отзыв допуска после оплаты · 0 из 2')
        await has('P001', 'main .summary')
      }
      for (const code of codes) {
        await act('step')
        assert.equal((await at('.demo-result [role=status] small').innerText()).trim(), code)
        await shot('scenario-' + num + '-' + code)
        if (num === '3') await has('19 000')
        if (num === '5') {
          assert.equal(await at('main .summary .stat b').innerText(), '1')
          await has('280 000', 'main .summary')
          await has('1 420 000', 'main .summary')
          await has('INV-P002', code === 'OK_REVOKE' ? '.demo-next' : '.demo-result dl')
        }
      }
      assert.equal(await page.locator('[data-act=step], [data-act=finish]').count(), 0)
      if (num === '6') {
        await has('Кошелёк заморожен', '.demo-next')
        await has('339 500', '.demo-result')
      }
      console.log('scenario', num, codes)
      if (num === '4' || num === 'refund') {
        await download('comparison', num === '4' ? 'T020' : 'R002')
        await go('report')
        await has(num === '4' ? '141 500' : '158 100')
        if (num === 'refund') {
          await has('Корректировка · KUPD-R001')
          await has('−200 л · −16 600 ₽')
          await has('3 800 л')
        }
        await shot(num === '4' ? '13-main' : '14-refund')
      }
    }
    await season(page, 'main')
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
    await go('terms')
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
    await act('invoice', 'TEST-FUEL')
    await act('submitDoc')
    await shot('26-upd')
    await submit()
    await done('OK_DOCUMENT')
    await role('farmer')
    await go('invoices')
    await act('invoiceFilter', 'accept')
    await shot('27-delivery')
    await act('invoice', 'TEST-FUEL')
    await act('accept')
    await shot('28-accept')
    await submit()
    await done('MATCHED')
    await role('supplier', 'D04')
    await act('invoice', 'TEST-FUEL')
    await act('correct')
    await fill('qty', '20')
    await at('dialog [name=amount]').focus()
    await shot('29-correction')
    await submit()
    await done('CORRECTED')
    await act('invoice', 'TEST-FUEL')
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
}

if (require.main === module) run()

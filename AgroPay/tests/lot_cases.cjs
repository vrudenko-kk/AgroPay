// node tests/lot_cases.cjs /path/to/shots 8111 chromium|webkit
// Use a separate QA database. The two tabs share one simulated session.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium, webkit } = require('playwright')
const [out, port = '8111', engine = 'chromium'] = process.argv.slice(2)
assert(out && ['chromium', 'webkit'].includes(engine))
fs.mkdirSync(out, { recursive: true })
const url = 'http://127.0.0.1:' + port + '/'
const ref = 'sulphur:UPD-P006'
const item = `button.lot-item[data-value="${ref}"]`
const row = (k) => `tr[data-value="${k}"]`

async function run() {
  const browser = await { chromium, webkit }[engine].launch()
  const errors = []
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    locale: 'ru-RU',
    timezoneId: 'America/New_York',
  })
  context.setDefaultTimeout(5500)
  context.on('page', (tab) => tab.on('pageerror', (e) => errors.push(String(e))))
  context.on('request', (r) => {
    if (!r.url().startsWith(url) && !r.url().startsWith('data:')) errors.push(r.url())
  })
  const page = await context.newPage()
  const idle = (tab) => tab.waitForSelector('body:not(.busy) main')
  const click = async (selector, tab = page) => {
    await tab.locator(selector).first().click()
    await idle(tab)
  }
  const act = (a, v) => click(`[data-act="${a}"]` + (v ? `[data-value="${v}"]` : ''))
  const submit = (tab = page) => click('dialog button[type=submit]', tab)
  const edit = (name, value, tab = page) => tab.locator('dialog [name=' + name + ']').fill(value)
  const expectText = async (sel, value, tab = page) => {
    const actual = (await tab.locator(sel).first().innerText()).replace(/\s+/g, ' ')
    assert(actual.includes(value), value + ' not found in ' + actual.slice(0, 400))
  }
  const done = async () => {
    await expectText('dialog', 'OK_CHECK')
    await act('close')
  }
  const role = async (value) => {
    await click('aside [data-act=role]')
    await page.locator(`dialog input[name=value][value="${value}"]`).check()
    await submit()
    if (value !== 'supplier') await act('go', 'monitor')
  }
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(200)
    assert(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('dialog[open]')].every(
            (d) => d.scrollWidth <= d.clientWidth + 1,
          ),
      ),
      name + ' horizontal overflow',
    )
    await page.screenshot({ path: path.join(out, name + '.png') })
  }
  const form = async (tab = page) => {
    await click(item, tab)
    await click('dialog [data-act=newCheck]', tab)
  }
  const measure = async (note, tab = page) => {
    await form(tab)
    await edit('reading', '10', tab)
    await edit('note', note, tab)
    await edit('until', '2027-05-20T15:00', tab)
  }
  try {
    await page.goto(url)
    await idle(page)
    await act('go', 'demo')
    await act('controlDemo')
    await expectText('.lot-queue', '446 000 ₽')
    await expectText('.lot-item', 'Опоздание 30 мин.')
    await expectText(item, 'Через 22 ч.')
    await shot('01-queue')
    await act('showChecks', 'late')
    assert.equal(await page.locator('.control-table tbody tr').count(), 1)
    await click('[data-monitor-filter=mine]')
    await expectText(row(ref), '12 мг/кг')
    await page.locator(row(ref)).focus()
    await page.keyboard.press('Enter')
    await expectText('dialog', '12 мг/кг при норме ≤ 10 мг/кг')
    await expectText('dialog', 'Дизель-04')
    await expectText('dialog', '166 000 ₽')
    await shot('02-discrepancy')
    await act('close')
    await act('reset')
    const stale = await context.newPage()
    await stale.goto(url)
    await idle(stale)
    await click('nav [data-value=monitor]', stale)
    await measure('Предыдущая вкладка', stale)
    await measure('Протокол № 8')
    await shot('03-repeat')
    const requests = []
    const track = (req) => {
      if (req.url() === url + 'api/action') requests.push(req)
    }
    page.on('request', track)
    await page.locator('dialog button[type=submit]').dblclick()
    await idle(page)
    page.off('request', track)
    assert.equal(requests.length, 1)
    await done()
    await submit(stale)
    await expectText('dialog #error', 'уже изменён', stale)
    await stale.close()
    await click('[data-monitor-filter=pending]')
    await expectText(row(ref), 'На проверке у банка')
    await role('bank')
    await click('[data-monitor-filter=mine]')
    await expectText(row(ref), '10 мг/кг')
    await form()
    await page.locator('dialog [name=outcome]').selectOption('fail')
    await edit('note', '   ')
    await submit()
    await expectText('#error', 'Укажите причину возврата')
    await edit('note', 'Нужен номер партии в протоколе')
    await submit()
    await done()
    await role('farmer')
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('04-mobile')
    await click(item)
    await expectText('dialog', 'Нужен номер партии')
    await shot('05-return')
    await act('close')
    await measure('Протокол № 9 · LOT-UPD-P006')
    await submit()
    await done()
    await page.setViewportSize({ width: 1366, height: 768 })
    await role('bank')
    await form()
    await expectText('dialog', 'Протокол № 9')
    await edit('note', 'УПД и новый протокол сверены')
    await shot('06-review')
    await submit()
    await done()
    await expectText('.lot-queue', '280 000 ₽')
    assert.equal(await page.locator(item).count(), 0)
    await page.reload()
    await idle(page)
    await act('go', 'monitor')
    await page.locator('.filters [name=query]').fill('Протокол № 9')
    await click(row(ref))
    await expectText('dialog', 'Подтверждение принято')
    await expectText('dialog', 'паспорт качества № 6')
    await expectText('dialog', 'УПД и новый протокол сверены')
    await shot('07-decision')
    await act('close')
    await act('reset')
    await click(row('diesel:UPD-P006'))
    await click('[data-lot-request]')
    await edit('note', 'Представьте паспорт на LOT-UPD-P006')
    await edit('until', '2027-05-17T17:00')
    await shot('08-assign')
    await submit()
    await done()
    await expectText('.lot-queue', '446 000 ₽')
    await role('farmer')
    await expectText('.lot-queue', 'Дизельное топливо ЕВРО')
    await act('showChecks', 'queue')
    assert.equal(await page.locator('.control-table tbody tr').count(), 2)
    await act('reset')
    await act('clock')
    await edit('value', '2027-05-20T15:00')
    await submit()
    await expectText(row(ref), 'Просрочено')
    await click(row(ref))
    await expectText('dialog', 'Обновить документ')
    await shot('09-expired')
    await act('close')
    await role('supplier')
    assert.equal(
      await page.locator('.control-link, .lot-queue, nav [data-value=monitor]').count(),
      0,
    )
    assert.deepEqual(errors, [])
    console.log(
      'PASS',
      engine,
      '9 screens, stale revision, deadlines, return, approval, roles and restart',
    )
  } finally {
    await browser.close()
  }
}
run().catch((err) => {
  console.error(err)
  process.exitCode = 1
})

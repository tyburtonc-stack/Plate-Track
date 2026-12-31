// HMRC connection on the v2 MTD screen, with the worker stood in by Playwright routes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers');

const inc = (id, date, amount) => ({ id, date, company: 'BCA', incomeType: 'Delivery', amount: String(amount), jobRef: 'J' + id });
const exp = (id, date, category, amount) => ({ id, date, category, amount: String(amount), company: 'BCA', jobRef: '', receiptImage: '' });
const WORKER = 'https://platetrack-hmrc.tyburtonc.workers.dev';

function session() {
  return {
    pt_sess: JSON.stringify({
      access_token: 'at', refresh_token: 'rt', token_type: 'bearer',
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'u-dad', email: 'dad@example.com' },
    }),
  };
}

async function openMtd(opts = {}) {
  const app = await openApp({
    income: [inc(1, '2024-09-01', 60000), inc(2, '2027-04-10', 1000), inc(3, '2027-07-05', 500)],
    expenses: [exp('f', '2027-04-12', 'Fuel (Not Reimbursed)', 100)],
  }, Object.assign({ hash: 'v2/', now: '2027-10-25T12:00:00', storage: opts.storage || {} }, opts));
  if (opts.worker) await app.page.route(WORKER + '/**', opts.worker);
  await app.page.evaluate(() => openMTD('2027/28'));
  return app;
}

test('MTD: without HMRC, the Sent tick stays and Submit is hidden', async () => {
  const { page, errors, close } = await openMtd();
  await page.waitForSelector('#mtdHmrc');
  assert.match(await page.textContent('#mtdHmrc'), /Sign in to PlateTrack/);
  assert.equal(await page.locator('#mtdPage [data-submit]').count(), 0);
  assert.ok(await page.locator('#mtdPage [data-sent="2027/28-1"]').count());
  assert.deepEqual(errors, []);
  await close();
});

test('MTD: connected Submit shows the year-to-date figures and records HMRC\'s receipt', async () => {
  const calls = [];
  const worker = route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const body = req.postData() ? JSON.parse(req.postData()) : {};
    calls.push({ path, body, auth: req.headers().authorization });
    const json = (status, data) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/status') return json(200, {
      connected: true, nino: 'TC663795B', businessId: 'XAIS12345678901', env: 'sandbox',
      submissions: calls.some(c => c.path === '/submit') ? [{ kind: 'quarterly', tax_year: '2027-28', quarter: 1, hmrc_status: 204, correlation_id: 'corr-123', created_at: '2027-10-25T12:00:00Z' }] : [],
    });
    if (path === '/businesses') return json(200, { businesses: [{ typeOfBusiness: 'self-employment', businessId: 'XAIS12345678901', tradingName: 'Plate driving' }], businessId: 'XAIS12345678901' });
    if (path === '/obligations') return json(200, { obligations: [{ obligationDetails: [
      { periodStartDate: '2027-04-06', periodEndDate: '2027-07-05', dueDate: '2027-08-07', status: calls.some(c => c.path === '/submit') ? 'fulfilled' : 'open' },
      { periodStartDate: '2027-07-06', periodEndDate: '2027-10-05', dueDate: '2027-11-07', status: 'open' },
    ] }] });
    if (path === '/itsa-status') return json(200, { status: { itsaStatuses: [{ itsaStatusDetails: [{ status: 'MTD Mandated' }] }] } });
    if (path === '/submit') return json(200, { ok: true, receipt: { accepted: true, correlationId: 'corr-123', payload: body } });
    return json(404, { error: 'not found' });
  };

  const { page, errors, close } = await openMtd({ storage: session(), worker });
  await page.waitForFunction(() => /Connected to HMRC/.test(document.getElementById('mtdHmrc').textContent));
  assert.match(await page.textContent('#mtdHmrc'), /TC663795B/);
  assert.equal(await page.locator('#mtdPage [data-sent]').count(), 0, 'manual tick hidden when connected');
  await page.click('#mtdPage [data-submit="1"]');
  const box = await page.textContent('#mtdConfirm');
  assert.match(box, /Turnover \(year to date\)/);
  assert.match(box, /£1500\.00/);
  assert.match(box, /Car, van and travel \(year to date\)/);
  assert.match(box, /£100\.00/);
  await page.click('#mtdConfirm [data-ok="1"]');
  await page.waitForFunction(() => /Sent to HMRC/.test(document.querySelector('#mtdPage .mtd-q').textContent));
  const submit = calls.find(c => c.path === '/submit');
  assert.equal(submit.auth, 'Bearer at');
  assert.equal(submit.body.taxYear, '2027-28');
  assert.equal(submit.body.turnover, 1500);
  assert.equal(submit.body.carVanTravel, 100);
  assert.equal(submit.body.periodStartDate, '2027-04-06');
  assert.equal(submit.body.periodEndDate, '2027-07-05');
  assert.ok(submit.body.fraud.deviceId);
  assert.ok(submit.body.fraud.userAgent);
  assert.match(await page.textContent('#mtdHmrc'), /corr-123/);
  assert.equal(calls.some(c => JSON.stringify(c).includes('access_token')), false);
  assert.deepEqual(errors, []);
  await close();
});

test('MTD: year-end calculation and tax return confirmation are wired', async () => {
  const calls = [];
  const worker = route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const body = req.postData() ? JSON.parse(req.postData()) : {};
    calls.push({ path, body });
    const json = (status, data) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/status') return json(200, {
      connected: true, nino: 'TC663795B', businessId: 'XAIS12345678901', env: 'sandbox',
      submissions: calls.some(c => c.path === '/tax-return') ? [{ kind: 'tax-return', tax_year: '2027-28', hmrc_status: 204, correlation_id: 'ret-1' }] : [],
    });
    if (path === '/businesses') return json(200, { businesses: [{ typeOfBusiness: 'self-employment', businessId: 'XAIS12345678901' }], businessId: 'XAIS12345678901' });
    if (path === '/obligations') return json(200, { obligations: [] });
    if (path === '/itsa-status') return json(200, { status: { itsaStatuses: [] } });
    if (path === '/calculate') return json(200, { calculationId: 'f2fb30e5-4ab6-4a29-b3c1-c7264259ff1c' });
    if (path === '/calculation') return json(200, { calculation: { calculation: { taxCalculation: { totalIncomeTaxAndNicsDue: 321.09 } } } });
    if (path === '/tax-return') return json(200, { ok: true, receipt: { accepted: true, correlationId: 'ret-1' } });
    return json(404, { error: 'not found' });
  };
  const { page, errors, close } = await openMtd({ storage: session(), worker });
  await page.waitForFunction(() => /Prepare tax return/.test(document.getElementById('mtdYearEnd').textContent));
  await page.click('[data-hmrc="calc-final"]');
  await page.waitForFunction(() => /£321.09/.test(document.getElementById('mtdYearEnd').textContent), null, { timeout: 10000 });
  await page.click('[data-hmrc="tax-return"]');
  assert.match(await page.textContent('#mtdConfirm'), /Send the tax return to HMRC/);
  await page.click('#mtdConfirm [data-ok="1"]');
  await page.waitForFunction(() => /Tax return accepted/.test((document.getElementById('mtdYearEnd') || {}).textContent || ''), null, { timeout: 5000 });
  const sent = calls.find(c => c.path === '/tax-return');
  assert.ok(sent);
  assert.equal(sent.body.confirm, true);
  assert.equal(sent.body.calculationId, 'f2fb30e5-4ab6-4a29-b3c1-c7264259ff1c');
  assert.deepEqual(errors, []);
  await close();
});

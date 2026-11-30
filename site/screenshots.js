// Takes the app screenshots used on the website's tutorials (site/img/*.jpg) from the built v2 app.
// Run `npm run build` first, then `npm run site:screenshots`. Re-run whenever the app's screens change.
// The data shown is made up (SEED below); the clock is fixed so the dates and totals never change.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const DOCS = path.join(__dirname, '..', 'docs');
const OUT = path.join(__dirname, 'img');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const NOW = new Date('2026-11-27T18:00:00Z'); // Friday 27 November 2026, 6pm in London

const inc = (id, x) => Object.assign({ id, date: '2026-11-27', company: 'BCA', incomeType: 'Delivery', amount: '80', jobRef: '', startTime: '', endTime: '', miles: '', registration: '', startPostcode: '', endPostcode: '', description: '' }, x);
const exp = (id, x) => Object.assign({ id, date: '2026-11-27', category: 'Fuel (Not Reimbursed)', amount: '15', company: 'BCA', jobRef: '', receipt: '', description: '', receiptImage: '' }, x);

// A job most weekdays from May to mid-November, so averages and the tax estimate look like a real year.
function history() {
  const out = [], cos = ['BCA', 'Engineius', 'DriiveMe'], regs = ['FD19', 'KX70', 'LB21', 'MA68', 'YK22', 'WP71', 'SF20', 'NU23'];
  let n = 0;
  for (let d = new Date(Date.UTC(2026, 4, 5)); d < new Date(Date.UTC(2026, 10, 14)); d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.getUTCDay();
    if (day === 0 || day === 6 || n % 7 === 3 && day === 1) { n++; continue; }
    const amt = 85 + (n * 37) % 70, co = cos[n % 3];
    out.push(inc(1000 + n, { date: d.toISOString().slice(0, 10), company: co, amount: String(amt), jobRef: (co === 'BCA' ? 'BCA-7' : 'J-4') + String(1000 + n).slice(-4), registration: regs[n % 8] + 'ABC', miles: String(90 + (n * 53) % 180) }));
    n++;
  }
  return out;
}

const SEED = {
  income: [
    inc(101, { company: 'Engineius', amount: '142.50', jobRef: 'J-4821-KT93', registration: 'LC68ZZS', startPostcode: 'CV6 5SL', endPostcode: 'NR6 7AS', miles: '237', startTime: '07:15', endTime: '15:40' }),
    inc(102, { company: 'Engineius', incomeType: 'Waiting Time', amount: '18', jobRef: 'J-4821-KT93' }),
    inc(103, { date: '2026-11-26', amount: '95', jobRef: 'BCA-77310', registration: 'YM74LMY', startPostcode: 'LU1 2AB', endPostcode: 'M1 1AA', miles: '164', startTime: '08:00', endTime: '12:10' }),
    inc(104, { date: '2026-11-25', company: 'DriiveMe', amount: '60', jobRef: 'DY26BZS', registration: 'DY26BZS', startPostcode: 'B1 1AA', endPostcode: 'LS9 0PS', miles: '118', startTime: '09:30', endTime: '12:00' }),
    inc(105, { date: '2026-11-24', amount: '110', jobRef: 'BCA-77122', registration: 'KP23XOR', startPostcode: 'WR5 2PR', endPostcode: 'BS1 4DJ', miles: '71' }),
    inc(106, { date: '2026-11-21', company: 'Engineius', amount: '188', jobRef: 'J-4790-PL11', registration: 'GF21HNA', startPostcode: 'CB1 2JD', endPostcode: 'EX1 1AA', miles: '262' }),
    inc(107, { date: '2026-11-20', amount: '92', jobRef: 'BCA-76998', registration: 'SN70UDX', startPostcode: 'NN4 7PA', endPostcode: 'OX4 2HN', miles: '64' }),
    inc(108, { date: '2026-11-14', company: 'Engineius', amount: '135', jobRef: 'J-4702-AA02', registration: 'WN19PZE', miles: '201' }),
    inc(109, { date: '2026-11-07', amount: '240', jobRef: 'BCA-76500', registration: 'AB22CDE', miles: '310' }),
    ...history(),
  ],
  expenses: [
    exp('e1', { category: 'Travel (Reimbursed)', amount: '24.60', company: 'Engineius', jobRef: 'J-4821-KT93', description: 'Train · Coventry' }),
    exp('e2', { amount: '12.40', company: 'Engineius', jobRef: 'J-4821-KT93', description: 'Shell' }),
    exp('e3', { date: '2026-11-26', category: 'Tolls (Reimbursed)', amount: '8.40', jobRef: 'BCA-77310', description: 'M6 Toll' }),
    exp('e4', { date: '2026-11-26', category: 'Travel (Not Reimbursed)', amount: '6.80', jobRef: 'BCA-77310', description: 'Bus' }),
    exp('e5', { date: '2026-11-25', category: 'Parking (Not Reimbursed)', amount: '4.50', company: 'DriiveMe', jobRef: 'DY26BZS' }),
    exp('e6', { date: '2026-11-21', category: 'Hotel (Not Reimbursed)', amount: '62', company: 'Engineius', jobRef: 'J-4790-PL11', description: 'Travelodge Exeter' }),
    exp('e7', { date: '2026-10-30', category: 'Travel (Not Reimbursed)', amount: '240', company: 'DriiveMe', description: 'Trains, October', receiptImage: 'idb:demo2' }),
    exp('e8', { date: '2026-09-30', category: 'Travel (Not Reimbursed)', amount: '210', description: 'Trains, September', receiptImage: 'idb:demo3' }),
  ],
  jobOrder: [],
  jobs: {
    'J-4821-KT93': { status: 'active', legs: [
      { reg: 'LC68ZZS', fromAddr: 'Prologis Park, Coventry', fromPc: 'CV6 5SL', fromDate: '2026-11-27', fromTime: '07:15', toAddr: 'Stafford Services', toPc: 'ST18 0RB', toDate: '2026-11-27', toTime: '08:20', miles: '43' },
      { reg: 'DY26BZS', fromAddr: 'Stafford Services', fromPc: 'ST18 0RB', fromDate: '2026-11-27', fromTime: '08:45', toAddr: 'Catton Chase, Norwich', toPc: 'NR6 7AS', toDate: '2026-11-27', toTime: '15:40', miles: '194' },
    ] },
  },
  notes: [],
};

// What "Scan job" reads from two route screenshots (stands in for the AI, which needs an account).
const SCANNED = { amount: 156.0, job_ref: 'J-4830-RX20', company: 'Engineius', legs: [
  { task_number: 1, registration: 'KM72 VHT', from_address: 'Hams Hall, Coleshill', from_postcode: 'B46 1AL', from_date: '2026-11-28', from_time: '06:30', to_address: 'Cribbs Causeway, Bristol', to_postcode: 'BS10 7TT', to_date: '2026-11-28', to_time: '09:10', miles: 104 },
  { task_number: 2, registration: 'RV21 OXK', from_address: 'Cribbs Causeway, Bristol', from_postcode: 'BS10 7TS', from_date: '2026-11-28', from_time: '09:40', to_address: 'Castle Donington', to_postcode: 'DE74 2SA', to_date: '2026-11-28', to_time: '12:55', miles: 128 },
] };
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');

async function main() {
  if (!fs.existsSync(path.join(DOCS, 'v2', 'index.html'))) throw new Error('Run `npm run build` first');
  fs.mkdirSync(OUT, { recursive: true });
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]).replace(/^\/Plate-Track/, '');
    if (p === '' || p.endsWith('/')) p += 'index.html';
    const f = path.join(DOCS, p);
    if (!f.startsWith(DOCS) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/Plate-Track/v2/`;
  const browser = await chromium.launch({ args: ['--lang=en-GB'] }); // UK date and time formats in form fields
  const errors = [];

  async function open({ onboarded = true } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', timezoneId: 'Europe/London', locale: 'en-GB' });
    const page = await ctx.newPage();
    await page.clock.setFixedTime(NOW);
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    await page.route(/^https:\/\//, r => r.abort()); // no sign-in, sync or AI calls
    await page.addInitScript(({ db, onboarded }) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      if (onboarded) localStorage.setItem('pt_onboarded', '1');
      localStorage.setItem('pt9', db);
      localStorage.setItem('pt_name', 'Sam');
      localStorage.setItem('pt_theme', 'dark');
      localStorage.setItem('pt_color_theme', 'gold');
      localStorage.setItem('pt_pro', 'true');
      localStorage.setItem('pt_last_backup', String(Date.now()));
    }, { db: JSON.stringify(SEED), onboarded });
    await page.goto(base);
    await page.waitForFunction(() => typeof DB === 'object');
    // Keep the "sign in to sync" prompt (shown 1.5s after opening) out of the shots
    await page.evaluate(() => { window._showAuth = window.showAuthModal; window.showAuthModal = function () {}; });
    await page.waitForTimeout(1800);
    return { page, ctx };
  }
  const shot = async (page, name) => {
    await page.waitForTimeout(450); // let sheets finish sliding in
    await page.screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 78 });
    console.log('site/img/' + name + '.jpg');
  };
  const scrollTo = (page, sel, offset = 0) => page.evaluate(([s, o]) => {
    const el = document.querySelector(s); if (!el) throw new Error('No ' + s);
    let sc = el.parentElement;
    while (sc && sc !== document.body && !(sc.scrollHeight > sc.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const top = el.getBoundingClientRect().top - o;
    if (sc && sc !== document.body) sc.scrollTop += top - sc.getBoundingClientRect().top; else window.scrollBy(0, top);
  }, [sel, offset]);

  // First run
  {
    const { page, ctx } = await open({ onboarded: false });
    await shot(page, 'onboarding');
    await ctx.close();
  }

  const { page, ctx } = await open();

  await shot(page, 'overview');
  await page.click('#tab1');
  await shot(page, 'jobs');

  // New job: chooser, then a scanned route
  await page.click('#fabBtn');
  await shot(page, 'new-job');
  await page.click('#v2Chooser [data-act="close"]');
  await page.evaluate(scan => {
    window.aiFetch = () => Promise.resolve(new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(scan) }] })));
  }, SCANNED);
  await page.setInputFiles('#v2-job-library', [{ name: 'leg1.jpg', mimeType: 'image/jpeg', buffer: JPG }, { name: 'leg2.jpg', mimeType: 'image/jpeg', buffer: JPG }]);
  await page.waitForFunction(() => document.getElementById('f3').value === '156.00' || document.getElementById('f3').value === '156');
  await shot(page, 'scan-filled');
  await page.evaluate(() => doSave());
  await page.waitForSelector('#v2JobPage .v2-leg');
  await shot(page, 'scan-job-page');
  // Put the demo data back as it was
  await page.evaluate(db => { localStorage.setItem('pt9', db); location.reload(); }, JSON.stringify(SEED));
  await page.waitForFunction(() => typeof DB === 'object');
  await page.evaluate(() => { window._showAuth = window.showAuthModal; window.showAuthModal = function () {}; });
  await page.waitForTimeout(1200);

  // Typing a job in
  await page.click('#tab1');
  await page.click('#fabBtn');
  await page.click('#v2Chooser [data-act="manual"]');
  await page.fill('#f3', '95');
  await page.fill('#f4', 'BCA-77401');
  await shot(page, 'job-form');
  await page.evaluate(() => closeSheet());
  await page.waitForTimeout(400);

  // The job page
  await page.click('#pg1 .v2-job-card');
  await page.waitForSelector('#v2JobPage');
  await shot(page, 'job-page');
  await scrollTo(page, '#v2JobPage .v2-legs', 0);
  await shot(page, 'job-legs');
  await page.click('#v2JobPage .v2-leg >> nth=1');
  await shot(page, 'leg-edit');
  await page.click('#v2Chooser [data-act="close"]').catch(() => page.evaluate(() => document.getElementById('v2Chooser').remove()));
  await page.waitForSelector('#v2JobPage');
  await scrollTo(page, '#v2JobPage .jd-inc', 120);
  await shot(page, 'job-entries');

  await page.click('#v2JobPage [data-act="inc"]');
  await page.waitForTimeout(300);
  await page.evaluate(() => { const b = [...document.querySelectorAll('#overlay .type-chip, #overlay [data-type], #overlay button')].find(x => x.textContent.trim() === 'Waiting Time'); if (b) b.click(); });
  await page.fill('#f3', '12');
  await shot(page, 'add-pay');
  await page.evaluate(() => closeSheet());
  await page.waitForSelector('#v2JobPage');

  await page.click('#v2JobPage [data-act="exp"]');
  await page.click('#overlay .cat-chip[data-base="Travel"]');
  await page.fill('#f3', '18.20');
  await shot(page, 'expense-form');
  await page.evaluate(() => closeSheet());
  await page.waitForSelector('#v2JobPage');
  await page.evaluate(() => document.getElementById('v2JobPage').remove());

  // Jobs list tools
  await page.click('#pg1 .v2-nudge');
  await shot(page, 'receipt-nudge');
  await page.evaluate(() => document.getElementById('v2Chooser').remove());
  await page.fill('#pg1 input[type="search"], #pg1 .v2-search input, #pg1 input', 'zzs');
  await shot(page, 'search');
  await page.fill('#pg1 input[type="search"], #pg1 .v2-search input, #pg1 input', '');
  await page.waitForTimeout(300);
  const card = page.locator('#pg1 .v2-job-card').nth(1);
  const box = await card.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width - 20, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + box.width - 20 - i * 15, y);
  await page.mouse.up();
  await page.waitForSelector('#pg1 .v2-swipe.open');
  await shot(page, 'swipe-delete');
  await page.click('#tab0');
  await page.click('#tab1');

  // Expenses and Insights
  await page.click('#tab2');
  await shot(page, 'expenses');
  await page.click('#tab3');
  await shot(page, 'insights');
  await scrollTo(page, '#pg3 .mtd-entry', 20).catch(() => {});
  await page.evaluate(() => openMTD());
  await shot(page, 'mtd');
  await page.evaluate(() => { const o = document.querySelector('.mtd-page, #mtdPage'); if (o) o.remove(); else history.back(); });
  await page.click('#tab0');
  await page.click('#tab3');
  await page.evaluate(() => {
    const h = [...document.querySelectorAll('#pg3 *')].find(x => x.children.length === 0 && /^Total Gross Income$/.test(x.textContent));
    if (h) h.scrollIntoView({ block: 'start' });
  });
  await page.evaluate(() => window.scrollBy(0, -150));
  await shot(page, 'tax');
  await page.evaluate(() => {
    const h = [...document.querySelectorAll('#pg3 *')].find(x => x.children.length === 0 && /Export & reports/i.test(x.textContent));
    if (h) h.scrollIntoView({ block: 'start' });
  });
  await page.evaluate(() => window.scrollBy(0, -90));
  await shot(page, 'export');

  // Account (sync between phones)
  await page.evaluate(() => { window.scrollTo(0, 0); window._showAuth(); });
  await shot(page, 'sign-in');

  await ctx.close();
  await browser.close();
  server.close();
  if (errors.length) { console.error('Page errors:\n' + errors.join('\n')); process.exit(1); }
}

main().catch(e => { console.error(e); process.exit(1); });

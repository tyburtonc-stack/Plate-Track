// Tests for the website in site/, built into docs/site/ and served at /Plate-Track/site/.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { openPage, DOCS } = require('./helpers');

const PAGES = ['index.html', 'download.html', 'tutorials.html'];
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const PHONE = { width: 390, height: 844 };

test('site: every page loads with no errors, and every link, image and anchor on it exists', async () => {
  for (const name of PAGES) {
    const { page, errors, missing, base, close } = await openPage('site/' + name);
    assert.deepEqual(errors, [], name);
    assert.deepEqual(missing, [], name + ': nothing the page loaded is missing');
    const refs = await page.evaluate(() => [...document.querySelectorAll('a[href], img[src], link[href], script[src]')]
      .map(e => e.href || e.src));
    for (const ref of refs) {
      const u = new URL(ref);
      if (!u.href.startsWith(base)) continue; // other sites
      let p = decodeURIComponent(u.pathname).replace(/^\/Plate-Track\//, '');
      if (p === '' || p.endsWith('/')) p += 'index.html';
      assert.ok(fs.existsSync(path.join(DOCS, p)), `${name} links to ${u.pathname}, which isn't in docs/`);
      if (u.hash && p === 'site/' + name) {
        assert.equal(await page.locator(u.hash).count(), 1, `${name} links to ${u.hash}, which isn't on the page`);
      }
    }
    const broken = await page.evaluate(async () => {
      const imgs = [...document.querySelectorAll('img[src]')]; // the full-size viewer's img has no src until opened
      imgs.forEach(i => { i.loading = 'eager'; });
      await Promise.all(imgs.map(i => i.complete ? null : new Promise(r => { i.onload = i.onerror = r; })));
      return imgs.filter(i => !i.naturalWidth).map(i => i.getAttribute('src'));
    });
    assert.deepEqual(broken, [], name + ': images that did not load');
    await close();
  }
});

test('site: tutorial links from other pages all point at a tutorial that exists', async () => {
  const ids = fs.readFileSync(path.join(DOCS, 'site', 'tutorials.html'), 'utf8').match(/<section class="tut" id="[^"]+"/g).map(s => s.match(/id="([^"]+)"/)[1]);
  assert.equal(ids.length, 8);
  for (const name of ['index.html', 'download.html']) {
    const html = fs.readFileSync(path.join(DOCS, 'site', name), 'utf8');
    for (const [, id] of html.matchAll(/tutorials\.html#([\w-]+)/g)) assert.ok(ids.includes(id), `${name} links to tutorials.html#${id}`);
  }
});

test('site: the Download button opens the v2 app, and the screenshots referenced are all in site/img', async () => {
  const { page, close } = await openPage('site/download.html');
  assert.match(await page.getAttribute('#open-app', 'href'), /^\.\.\/v2\/$/);
  await page.click('#open-app');
  await page.waitForFunction(() => typeof DB === 'object');
  assert.match(page.url(), /\/Plate-Track\/v2\/$/);
  await close();
  const used = new Set();
  for (const name of PAGES) {
    for (const [, f] of fs.readFileSync(path.join(__dirname, '..', 'site', name), 'utf8').matchAll(/src="img\/([^"]+)"/g)) used.add(f);
  }
  const files = fs.readdirSync(path.join(__dirname, '..', 'site', 'img'));
  assert.deepEqual(files.filter(f => !used.has(f)), [], 'images in site/img that no page uses');
});

test('site: the download page opens the install steps for the visitor\'s device', async () => {
  for (const [ua, want] of [[IPHONE, 'ios'], [ANDROID, 'android'], [undefined, 'desktop']]) {
    const { page, errors, close } = await openPage('site/download.html', { userAgent: ua, viewport: ua ? PHONE : undefined });
    assert.equal(await page.getAttribute('[role="tab"][aria-selected="true"]', 'data-device'), want);
    assert.equal(await page.isVisible('#panel-' + want), true);
    assert.equal(await page.locator('.panel:visible').count(), 1);
    assert.match(await page.textContent('#tab-' + want), /Your device/);
    // Another tab can still be picked by hand
    const other = want === 'ios' ? 'android' : 'ios';
    await page.click('#tab-' + other);
    assert.equal(await page.isVisible('#panel-' + other), true);
    assert.equal(await page.isVisible('#panel-' + want), false);
    assert.deepEqual(errors, []);
    await close();
  }
  // A link to #android opens those steps whatever the device
  const { page, close } = await openPage('site/download.html#android', { userAgent: IPHONE, viewport: PHONE });
  assert.equal(await page.isVisible('#panel-android'), true);
  await close();
});

test('site: no page scrolls sideways on a phone; tutorial steps swipe inside their row', async () => {
  for (const name of PAGES) {
    const { page, close } = await openPage('site/' + name, { userAgent: IPHONE, viewport: PHONE });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, name);
    if (name === 'tutorials.html') {
      const row = await page.evaluate(() => { const r = document.querySelector('.steps'); return { sw: r.scrollWidth, cw: r.clientWidth, dots: r.parentElement.querySelectorAll('.dots i').length }; });
      assert.ok(row.sw > row.cw, 'steps scroll sideways');
      assert.equal(row.dots, 3, 'a dot per step');
      await page.click('.menu-btn');
      assert.equal(await page.isVisible('#nav-links a[href="download.html"]'), true, 'menu opens on a phone');
    }
    await close();
  }
});

test('site: tapping a tutorial screenshot shows it full size; Escape closes it', async () => {
  const { page, errors, close } = await openPage('site/tutorials.html');
  const img = page.locator('#job-page .step img').first();
  await img.scrollIntoViewIfNeeded();
  await img.click();
  assert.equal(await page.isVisible('.lightbox.open'), true);
  assert.match(await page.getAttribute('.lightbox img', 'src'), /img\/job-page\.jpg$/);
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('.lightbox.open'), false);
  assert.deepEqual(errors, []);
  await close();
});

test('service worker leaves the website to the network, so it never replaces the app page used offline', () => {
  const listeners = {};
  const cachePuts = [];
  const sandbox = {
    self: { addEventListener: (t, f) => { listeners[t] = f; }, location: { origin: 'https://example.test' }, skipWaiting() {}, clients: { claim() {} } },
    caches: { open: async () => ({ put: (k) => cachePuts.push(k), add: async () => {} }), match: async () => undefined, keys: async () => [] },
    fetch: async () => ({ clone: () => ({}) }),
    URL,
  };
  vm.runInNewContext(fs.readFileSync(path.join(DOCS, 'sw.js'), 'utf8'), sandbox);
  const handled = url => {
    let responded = false;
    listeners.fetch({ request: { method: 'GET', mode: 'navigate', url: 'https://example.test' + url }, respondWith: () => { responded = true; } });
    return responded;
  };
  assert.equal(handled('/Plate-Track/site/'), false);
  assert.equal(handled('/Plate-Track/site/tutorials.html'), false);
  assert.equal(handled('/Plate-Track/v2/'), true, 'the app itself still works offline');
  assert.equal(handled('/Plate-Track/'), true);
});

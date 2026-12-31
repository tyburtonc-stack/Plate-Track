// Runs the HMRC worker against local stand-ins for Supabase and HMRC.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import worker, { encryptToken, decryptToken, cumulativePayload } from './index.js';
import { buildFraudHeaders, timezoneHeader, isPublicIp, clientPort } from './fraud.js';

const TOKEN_KEY = 'a'.repeat(64);
const USER = { id: 'user-1', email: 'driver@example.com' };

let server, base;
const store = {
  connections: {},
  states: {},
  submissions: [],
};
let lastHmrc = null;
let tokenCalls = [];

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

before(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', async () => {
      const url = req.url;
      if (url === '/auth/v1/user') {
        const ok = req.headers.authorization === 'Bearer good-token';
        return json(res, ok ? 200 : 401, ok ? USER : { msg: 'bad jwt' });
      }
      if (url.startsWith('/rest/v1/hmrc_oauth_states')) {
        if (req.method === 'POST') {
          const row = JSON.parse(raw);
          store.states[row.state] = row;
          res.writeHead(201); return res.end();
        }
        if (req.method === 'GET') {
          const state = decodeURIComponent((url.match(/state=eq\.([^&]+)/) || [])[1] || '');
          return json(res, 200, store.states[state] ? [store.states[state]] : []);
        }
        if (req.method === 'DELETE') {
          const state = decodeURIComponent((url.match(/state=eq\.([^&]+)/) || [])[1] || '');
          delete store.states[state];
          res.writeHead(204); return res.end();
        }
      }
      if (url.startsWith('/rest/v1/hmrc_connections')) {
        if (req.method === 'POST') {
          const row = JSON.parse(raw);
          store.connections[row.user_id] = { ...(store.connections[row.user_id] || {}), ...row };
          res.writeHead(201); return res.end();
        }
        if (req.method === 'GET') {
          const id = decodeURIComponent((url.match(/user_id=eq\.([^&]+)/) || [])[1] || '');
          return json(res, 200, store.connections[id] ? [store.connections[id]] : []);
        }
        if (req.method === 'PATCH') {
          const id = decodeURIComponent((url.match(/user_id=eq\.([^&]+)/) || [])[1] || '');
          store.connections[id] = { ...(store.connections[id] || {}), ...JSON.parse(raw) };
          res.writeHead(204); return res.end();
        }
        if (req.method === 'DELETE') {
          const id = decodeURIComponent((url.match(/user_id=eq\.([^&]+)/) || [])[1] || '');
          delete store.connections[id];
          res.writeHead(204); return res.end();
        }
      }
      if (url.startsWith('/rest/v1/hmrc_submissions')) {
        if (req.method === 'POST') {
          store.submissions.push(JSON.parse(raw));
          res.writeHead(201); return res.end();
        }
        if (req.method === 'GET') return json(res, 200, store.submissions);
      }
      if (url === '/oauth/token') {
        const params = new URLSearchParams(raw);
        tokenCalls.push(Object.fromEntries(params));
        if (params.get('grant_type') === 'authorization_code') {
          if (params.get('code') !== 'good-code') return json(res, 400, { error: 'invalid_grant' });
          return json(res, 200, { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 14400, scope: 'read:self-assessment write:self-assessment' });
        }
        if (params.get('grant_type') === 'refresh_token') {
          return json(res, 200, { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 14400 });
        }
        if (params.get('grant_type') === 'client_credentials') {
          return json(res, 200, { access_token: 'app-token', expires_in: 14400 });
        }
        return json(res, 400, { error: 'unsupported' });
      }
      if (url.startsWith('/individuals/') || url.startsWith('/obligations/') || url.startsWith('/test/fraud-prevention-headers/')) {
        lastHmrc = { method: req.method, url, headers: req.headers, body: raw ? JSON.parse(raw) : null };
        res.setHeader('X-CorrelationId', 'corr-123');
        if (url.includes('/list')) {
          return json(res, 200, { listOfBusinesses: [{ typeOfBusiness: 'self-employment', businessId: 'XAIS12345678901', tradingName: 'Plate driving' }] });
        }
        if (url.includes('/income-and-expenditure')) {
          return json(res, 200, { obligations: [{ businessId: 'XAIS12345678901', obligationDetails: [
            { periodStartDate: '2027-04-06', periodEndDate: '2027-07-05', dueDate: '2027-08-07', status: 'fulfilled', receivedDate: '2027-07-20' },
            { periodStartDate: '2027-07-06', periodEndDate: '2027-10-05', dueDate: '2027-11-07', status: 'open' },
          ] }] });
        }
        if (url.includes('/crystallisation')) {
          return json(res, 200, { obligations: [{ periodStartDate: '2027-04-06', periodEndDate: '2028-04-05', dueDate: '2029-01-31', status: 'open' }] });
        }
        if (url.includes('/cumulative/') && req.method === 'PUT') {
          res.writeHead(204); return res.end();
        }
        if (url.includes('/cumulative/') && req.method === 'GET') {
          return json(res, 200, { periodDates: { periodStartDate: '2027-04-06', periodEndDate: '2027-07-05' }, periodIncome: { turnover: 1500 } });
        }
        if (url.includes('/trigger/')) return json(res, 202, { calculationId: 'f2fb30e5-4ab6-4a29-b3c1-c7264259ff1c' });
        if (url.includes('/final-declaration')) { res.writeHead(204); return res.end(); }
        if (url.includes('/self-assessment/') && req.method === 'GET' && !url.endsWith('/2027-28')) {
          return json(res, 200, { metadata: { calculationId: 'f2fb30e5-4ab6-4a29-b3c1-c7264259ff1c' }, calculation: { taxCalculation: { totalIncomeTaxAndNicsDue: 123.45, totalTaxAndNicsDue: 123.45 } } });
        }
        if (url.includes('/itsa-status/')) return json(res, 200, { itsaStatuses: [{ taxYear: '2027-28', itsaStatusDetails: [{ status: 'MTD Mandated' }] }] });
        if (url.includes('/fraud-prevention-headers/validate')) {
          return json(res, 200, { code: 'POTENTIALLY_INVALID_HEADERS', message: 'checked', specVersion: '3.3', warnings: [{ code: 'POTENTIALLY_INVALID_HEADER', headers: ['Gov-Client-Public-Port'], message: 'missing' }] });
        }
        if (req.method === 'PUT' && url.includes('/details/')) { res.writeHead(204); return res.end(); }
        return json(res, 404, { code: 'NOT_FOUND' });
      }
      res.writeHead(404); res.end();
    });
  });
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function env() {
  return {
    HMRC_ENV: 'sandbox',
    HMRC_API_BASE: base,
    HMRC_AUTHORIZE_URL: 'https://test-www.tax.service.gov.uk/oauth/authorize',
    HMRC_CLIENT_ID: 'client-id',
    HMRC_CLIENT_SECRET: 'client-secret',
    HMRC_REDIRECT_URI: 'https://platetrack-hmrc.example/oauth/callback',
    APP_RETURN_URL: 'https://tyburtonc-stack.github.io/Plate-Track/v2/',
    SUPABASE_URL: base,
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_SERVICE_KEY: 'service',
    TOKEN_KEY,
    ALLOWED_ORIGINS: 'https://tyburtonc-stack.github.io',
    VENDOR_PRODUCT_NAME: 'PlateTrack',
    VENDOR_VERSION: 'platetrack-hmrc=1.0.0',
    VENDOR_PUBLIC_IP: '203.0.113.6',
  };
}

const fraud = {
  deviceId: 'beec798b-b366-47fa-b1f8-92cede14a1ce',
  userAgent: 'Mozilla/5.0 Test',
  timezoneOffsetMinutes: 0,
  screens: [{ width: 390, height: 844, scalingFactor: 3, colourDepth: 24 }],
  window: { width: 390, height: 844 },
};

function call(path, opts = {}) {
  return worker.fetch(new Request('https://platetrack-hmrc.example' + path, {
    method: opts.method || 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: opts.origin ?? 'https://tyburtonc-stack.github.io',
      'CF-Connecting-IP': '198.51.100.10',
      'X-Client-TCP-Port': '54321',
      ...(opts.token ? { Authorization: 'Bearer ' + opts.token } : {}),
      ...(opts.headers || {}),
    },
    body: opts.method === 'GET' || opts.method === 'OPTIONS' ? undefined : JSON.stringify(opts.body ?? { fraud }),
  }), env());
}

async function connectUser() {
  store.connections[USER.id] = {
    user_id: USER.id,
    nino: 'TC663795B',
    business_id: 'XAIS12345678901',
    access_token_enc: await encryptToken(env(), 'access-1'),
    refresh_token_enc: await encryptToken(env(), 'refresh-1'),
    token_expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
    scope: 'read:self-assessment write:self-assessment',
    connected_at: new Date().toISOString(),
  };
}

test('tokens are encrypted and round-trip', async () => {
  const packed = await encryptToken(env(), 'secret-token');
  assert.notEqual(packed, 'secret-token');
  assert.equal(await decryptToken(env(), packed), 'secret-token');
});

test('cumulative payload uses itemised HMRC categories and two decimal places', () => {
  const built = cumulativePayload({
    periodStartDate: '2027-04-06', periodEndDate: '2027-07-05',
    turnover: 1500.1, carVanTravel: 100, other: 20.456,
  });
  assert.deepEqual(built.payload, {
    periodDates: { periodStartDate: '2027-04-06', periodEndDate: '2027-07-05' },
    periodIncome: { turnover: 1500.1, other: 0 },
    periodExpenses: { carVanTravelExpenses: 100, otherExpenses: 20.46 },
  });
  assert.match(cumulativePayload({ turnover: -1, carVanTravel: 0, other: 0, periodStartDate: '2027-04-06', periodEndDate: '2027-07-05' }).error, /zero or more/);
});

test('fraud headers use WEB_APP_VIA_SERVER and network values from the request', () => {
  const req = new Request('https://example/', { headers: { 'CF-Connecting-IP': '198.51.100.10', 'X-Client-TCP-Port': '54321' } });
  const h = buildFraudHeaders({ request: req, env: env(), user: USER, fraud, now: new Date('2026-12-31T22:00:00.000Z') });
  assert.equal(h['Gov-Client-Connection-Method'], 'WEB_APP_VIA_SERVER');
  assert.equal(h['Gov-Client-Public-IP'], '198.51.100.10');
  assert.equal(h['Gov-Client-Public-Port'], '54321');
  assert.equal(h['Gov-Client-Public-IP-Timestamp'], '2026-12-31T22:00:00.000Z');
  assert.equal(h['Gov-Client-Timezone'], 'UTC+00:00');
  assert.match(h['Gov-Client-User-IDs'], /platetrack=user-1/);
  assert.equal(h['Gov-Vendor-Product-Name'], 'PlateTrack');
  assert.equal(h['Gov-Vendor-Forwarded'], 'by=203.0.113.6&for=198.51.100.10');
  assert.equal(h['Gov-Client-Multi-Factor'], undefined);
  assert.equal(timezoneHeader(60), 'UTC+01:00');
  assert.equal(isPublicIp('10.0.0.1'), false);
  assert.equal(clientPort(new Headers({ 'X-Client-TCP-Port': '443' })), '');
});

test('rejects callers who are not signed in, and other websites', async () => {
  assert.equal((await call('/status')).status, 401);
  assert.equal((await call('/status', { token: 'forged' })).status, 401);
  assert.equal((await call('/status', { token: 'good-token', origin: 'https://evil.example' })).status, 403);
});

test('OAuth start returns an HMRC authorize URL with PKCE and no client secret', async () => {
  const res = await call('/oauth/start', { token: 'good-token' });
  assert.equal(res.status, 200);
  const { url } = await res.json();
  assert.match(url, /^https:\/\/test-www\.tax\.service\.gov\.uk\/oauth\/authorize\?/);
  assert.match(url, /response_type=code/);
  assert.match(url, /code_challenge_method=S256/);
  assert.doesNotMatch(url, /client-secret/);
  assert.equal(Object.keys(store.states).length, 1);
});

test('OAuth callback stores encrypted tokens and never puts them in the redirect', async () => {
  const start = await (await call('/oauth/start', { token: 'good-token' })).json();
  const state = new URL(start.url).searchParams.get('state');
  const res = await worker.fetch(new Request('https://platetrack-hmrc.example/oauth/callback?code=good-code&state=' + state), env());
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('Location'), 'https://tyburtonc-stack.github.io/Plate-Track/v2/?hmrc=connected');
  const conn = store.connections[USER.id];
  assert.ok(conn.access_token_enc);
  assert.notEqual(conn.access_token_enc, 'access-1');
  assert.equal(await decryptToken(env(), conn.access_token_enc), 'access-1');
  const status = await (await call('/status', { token: 'good-token' })).json();
  assert.equal(status.connected, true);
  assert.equal(status.access_token, undefined);
  assert.equal(JSON.stringify(status).includes('access-1'), false);
});

test('saving a NINO, listing businesses and obligations talks to HMRC with fraud headers', async () => {
  await connectUser();
  store.connections[USER.id].nino = null;
  store.connections[USER.id].business_id = null;
  let res = await call('/nino', { token: 'good-token', body: { nino: 'tc 663795 b', fraud } });
  assert.equal(res.status, 200);
  res = await call('/businesses', { token: 'good-token', body: { fraud, govTestScenario: 'STATEFUL' } });
  assert.equal(res.status, 200);
  const biz = await res.json();
  assert.equal(biz.businessId, 'XAIS12345678901');
  assert.equal(lastHmrc.headers['gov-client-connection-method'], 'WEB_APP_VIA_SERVER');
  assert.equal(lastHmrc.headers['gov-test-scenario'], 'STATEFUL');
  assert.equal(lastHmrc.headers.accept, 'application/vnd.hmrc.2.0+json');
  res = await call('/obligations', { token: 'good-token', body: { fraud, fromDate: '2027-04-06', toDate: '2028-04-05' } });
  const ob = await res.json();
  assert.equal(ob.obligations[0].obligationDetails[0].status, 'fulfilled');
  assert.equal(lastHmrc.headers.accept, 'application/vnd.hmrc.3.0+json');
});

test('submitting a quarterly update sends the cumulative figures and stores a receipt', async () => {
  await connectUser();
  store.submissions = [];
  const res = await call('/submit', { token: 'good-token', body: {
    fraud, taxYear: '2027-28', quarter: 1,
    periodStartDate: '2027-04-06', periodEndDate: '2027-07-05',
    turnover: 1500, carVanTravel: 100, other: 20,
  } });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.receipt.correlationId, 'corr-123');
  assert.equal(lastHmrc.method, 'PUT');
  assert.match(lastHmrc.url, /\/cumulative\/2027-28$/);
  assert.equal(lastHmrc.headers.accept, 'application/vnd.hmrc.5.0+json');
  assert.deepEqual(lastHmrc.body.periodIncome, { turnover: 1500, other: 0 });
  assert.equal(store.submissions[0].kind, 'quarterly');
  assert.equal(store.submissions[0].hmrc_status, 204);
});

test('year-end calculation and tax return are wired through', async () => {
  await connectUser();
  let res = await call('/calculate', { token: 'good-token', body: { fraud, taxYear: '2027-28', calculationType: 'intent-to-finalise' } });
  assert.equal(res.status, 200);
  const calc = await res.json();
  assert.equal(calc.calculationId, 'f2fb30e5-4ab6-4a29-b3c1-c7264259ff1c');
  res = await call('/calculation', { token: 'good-token', body: { fraud, taxYear: '2027-28', calculationId: calc.calculationId } });
  assert.equal((await res.json()).calculation.calculation.taxCalculation.totalIncomeTaxAndNicsDue, 123.45);
  res = await call('/tax-return', { token: 'good-token', body: { fraud, taxYear: '2027-28', calculationId: calc.calculationId } });
  assert.equal(res.status, 400);
  res = await call('/tax-return', { token: 'good-token', body: { fraud, taxYear: '2027-28', calculationId: calc.calculationId, confirm: true } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).receipt.accepted, true);
});

test('expired access tokens are refreshed before the HMRC call', async () => {
  await connectUser();
  store.connections[USER.id].token_expires_at = new Date(Date.now() - 1000).toISOString();
  tokenCalls = [];
  const res = await call('/businesses', { token: 'good-token', body: { fraud } });
  assert.equal(res.status, 200);
  assert.equal(tokenCalls.some(c => c.grant_type === 'refresh_token'), true);
  assert.equal(await decryptToken(env(), store.connections[USER.id].access_token_enc), 'access-2');
});

test('fraud header validation uses an application token and returns HMRC feedback', async () => {
  const res = await call('/fraud-headers/validate', { token: 'good-token', body: { fraud } });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.validation.code, 'POTENTIALLY_INVALID_HEADERS');
  assert.equal(out.sent['Gov-Client-Connection-Method'], 'WEB_APP_VIA_SERVER');
  assert.equal(lastHmrc.headers.authorization, 'Bearer app-token');
});

test('disconnect removes the stored connection', async () => {
  await connectUser();
  const res = await call('/disconnect', { token: 'good-token' });
  assert.equal(res.status, 200);
  assert.equal(store.connections[USER.id], undefined);
});

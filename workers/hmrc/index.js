// PlateTrack HMRC Making Tax Digital worker.
// Handles user-restricted OAuth, stores tokens encrypted in Supabase, and proxies MTD ITSA calls.
// The client secret and tokens never go to the browser.

import { buildFraudHeaders } from './fraud.js';

const SCOPES = 'read:self-assessment write:self-assessment';
const NINO = /^[A-CEGHJ-PR-TW-Z]{2}[0-9]{6}[A-D]$/i;
const BUSINESS_ID = /^X[A-Z0-9]IS[0-9]{11}$/i;
const TAX_YEAR = /^20[0-9]{2}-[0-9]{2}$/;
const CALC_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATE_TTL_MS = 10 * 60 * 1000;

const API = {
  businesses: 'application/vnd.hmrc.2.0+json',
  obligations: 'application/vnd.hmrc.3.0+json',
  se: 'application/vnd.hmrc.5.0+json',
  calc: 'application/vnd.hmrc.9.0+json',
  details: 'application/vnd.hmrc.2.0+json',
  fph: 'application/vnd.hmrc.1.0+json',
};

function hmrcHosts(env) {
  if ((env.HMRC_ENV || 'sandbox') === 'production') {
    return { api: 'https://api.service.hmrc.gov.uk', authorize: 'https://www.tax.service.gov.uk/oauth/authorize' };
  }
  return { api: env.HMRC_API_BASE || 'https://test-api.service.hmrc.gov.uk', authorize: env.HMRC_AUTHORIZE_URL || 'https://test-www.tax.service.gov.uk/oauth/authorize' };
}

function corsHeaders(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  return {
    'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : (allowed[0] || ''),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function reply(data, status, origin, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(origin, env), 'Content-Type': 'application/json' },
  });
}

const fail = (status, message, origin, env, extra) => reply({ error: message, ...(extra || {}) }, status, origin, env);

function htmlPage(title, body) {
  return new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;line-height:1.5;color:#1a1a2e}</style>
</head><body><h1>${title}</h1><p>${body}</p></body></html>`, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

async function signedInUser(request, env) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const res = await fetch(env.SUPABASE_URL + '/auth/v1/user', {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: auth },
  });
  if (!res.ok) return null;
  const user = await res.json();
  return user && user.id ? user : null;
}

function b64(bytes) {
  let s = '';
  bytes.forEach(b => { s += String.fromCharCode(b); });
  return btoa(s);
}
function fromB64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function b64url(bytes) {
  return b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function tokenKey(env) {
  const hex = env.TOKEN_KEY || '';
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('TOKEN_KEY must be 64 hex characters');
  const raw = new Uint8Array(32);
  for (let i = 0; i < 32; i++) raw[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptToken(env, plaintext) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await tokenKey(env), new TextEncoder().encode(plaintext));
  return b64(iv) + '.' + b64(new Uint8Array(ct));
}

export async function decryptToken(env, packed) {
  const [ivB64, ctB64] = String(packed || '').split('.');
  if (!ivB64 || !ctB64) throw new Error('bad token');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(ivB64) }, await tokenKey(env), fromB64(ctB64));
  return new TextDecoder().decode(pt);
}

async function sb(env, method, path, body, extraHeaders) {
  const headers = {
    apikey: env.SUPABASE_SERVICE_KEY,
    Authorization: 'Bearer ' + env.SUPABASE_SERVICE_KEY,
    'Content-Type': 'application/json',
    Prefer: method === 'POST' ? 'resolution=merge-duplicates,return=representation' : 'return=representation',
    ...(extraHeaders || {}),
  };
  const res = await fetch(env.SUPABASE_URL + '/rest/v1' + path, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error('storage ' + res.status);
    err.status = res.status;
    err.detail = text;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}

function storageMissing(err) {
  return err && (err.status === 404 || /relation .* does not exist|Could not find the table/i.test(err.detail || ''));
}

async function loadConnection(env, userId) {
  const rows = await sb(env, 'GET', '/hmrc_connections?user_id=eq.' + encodeURIComponent(userId) + '&select=*');
  return rows && rows[0] ? rows[0] : null;
}

async function saveConnection(env, row) {
  await sb(env, 'POST', '/hmrc_connections', row, { Prefer: 'resolution=merge-duplicates,return=minimal' });
}

async function patchConnection(env, userId, patch) {
  await sb(env, 'PATCH', '/hmrc_connections?user_id=eq.' + encodeURIComponent(userId), { ...patch, updated_at: new Date().toISOString() });
}

async function deleteConnection(env, userId) {
  await sb(env, 'DELETE', '/hmrc_connections?user_id=eq.' + encodeURIComponent(userId));
}

function randomString(bytes) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function pkce() {
  const verifier = randomString(48);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: b64url(new Uint8Array(digest)) };
}

async function hmrcToken(env, body) {
  const hosts = hmrcHosts(env);
  const params = new URLSearchParams({
    client_id: env.HMRC_CLIENT_ID,
    client_secret: env.HMRC_CLIENT_SECRET,
    ...body,
  });
  const res = await fetch(hosts.api + '/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function freshAccessToken(env, conn) {
  const expires = Date.parse(conn.token_expires_at);
  if (expires - Date.now() > 60 * 1000) return decryptToken(env, conn.access_token_enc);
  const refresh = await decryptToken(env, conn.refresh_token_enc);
  const tok = await hmrcToken(env, { grant_type: 'refresh_token', refresh_token: refresh });
  if (!tok.ok || !tok.data.access_token) {
    const err = new Error('reconnect');
    err.code = 'reconnect';
    throw err;
  }
  await patchConnection(env, conn.user_id, {
    access_token_enc: await encryptToken(env, tok.data.access_token),
    refresh_token_enc: await encryptToken(env, tok.data.refresh_token || refresh),
    token_expires_at: new Date(Date.now() + (Number(tok.data.expires_in) || 14400) * 1000).toISOString(),
    scope: tok.data.scope || conn.scope,
  });
  return tok.data.access_token;
}

function money2(n) {
  const v = Math.round(Number(n) * 100) / 100;
  if (!Number.isFinite(v) || v < 0) return null;
  return v;
}

export function cumulativePayload(body) {
  const turnover = money2(body.turnover);
  const car = money2(body.carVanTravel);
  const other = money2(body.other);
  if (turnover == null || car == null || other == null) return { error: 'Figures must be zero or more, with at most two decimal places.' };
  if (!body.periodStartDate || !body.periodEndDate) return { error: 'Period dates are required.' };
  if (body.periodEndDate < body.periodStartDate) return { error: 'The period end date is before the start date.' };
  return {
    payload: {
      periodDates: { periodStartDate: body.periodStartDate, periodEndDate: body.periodEndDate },
      periodIncome: { turnover, other: 0 },
      periodExpenses: { carVanTravelExpenses: car, otherExpenses: other },
    },
  };
}

function hmrcErrorMessage(status, data) {
  if (data && data.message) return data.message;
  if (data && data.error_description) return data.error_description;
  if (status === 401) return 'HMRC sign-in has expired. Connect to HMRC again.';
  if (status === 403) return 'HMRC refused this request. Check that this National Insurance number belongs to the signed-in HMRC account.';
  return 'HMRC returned an error (' + status + ').';
}

async function hmrcCall(env, conn, request, user, fraud, { method, path, accept, body, testScenario, appToken }) {
  const hosts = hmrcHosts(env);
  const token = appToken || await freshAccessToken(env, conn);
  const headers = {
    Accept: accept,
    Authorization: 'Bearer ' + token,
    ...buildFraudHeaders({ request, env, user, fraud, now: new Date() }),
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (testScenario && (env.HMRC_ENV || 'sandbox') !== 'production') headers['Gov-Test-Scenario'] = String(testScenario);
  const res = await fetch(hosts.api + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch { data = { raw: text }; } }
  return {
    ok: res.ok,
    status: res.status,
    data,
    correlationId: res.headers.get('X-CorrelationId') || res.headers.get('x-correlationid') || '',
  };
}

async function recordSubmission(env, row) {
  try { await sb(env, 'POST', '/hmrc_submissions', row, { Prefer: 'return=minimal' }); }
  catch (e) { console.warn('could not store submission', e.message); }
}

function needNino(conn, origin, env) {
  if (!conn) return fail(409, 'Connect to HMRC first.', origin, env);
  if (!conn.nino) return fail(409, 'Enter your National Insurance number first.', origin, env);
  if (!NINO.test(conn.nino)) return fail(400, 'The stored National Insurance number is not valid.', origin, env);
  return null;
}

function taxYearOk(ty) { return TAX_YEAR.test(ty || ''); }

async function handleOAuthStart(env, user, origin) {
  if (!env.HMRC_CLIENT_ID || !env.HMRC_CLIENT_SECRET) return fail(503, 'HMRC is not configured on the server yet.', origin, env);
  const { verifier, challenge } = await pkce();
  const state = randomString(24);
  await sb(env, 'POST', '/hmrc_oauth_states', {
    state, user_id: user.id, code_verifier: verifier, created_at: new Date().toISOString(),
  }, { Prefer: 'return=minimal' });
  const hosts = hmrcHosts(env);
  const url = hosts.authorize
    + '?response_type=code'
    + '&client_id=' + encodeURIComponent(env.HMRC_CLIENT_ID)
    + '&scope=' + encodeURIComponent(SCOPES)
    + '&state=' + encodeURIComponent(state)
    + '&redirect_uri=' + encodeURIComponent(env.HMRC_REDIRECT_URI)
    + '&code_challenge=' + encodeURIComponent(challenge)
    + '&code_challenge_method=S256';
  return reply({ url }, 200, origin, env);
}

async function handleOAuthCallback(env, url) {
  const back = env.APP_RETURN_URL || 'https://tyburtonc-stack.github.io/Plate-Track/v2/';
  const err = url.searchParams.get('error');
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  if (err) {
    return Response.redirect(back + (back.includes('?') ? '&' : '?') + 'hmrc=denied', 302);
  }
  if (!state || !code) return htmlPage('HMRC sign-in', 'This sign-in link is incomplete. Go back to PlateTrack and try Connect again.');
  let rows;
  try {
    rows = await sb(env, 'GET', '/hmrc_oauth_states?state=eq.' + encodeURIComponent(state) + '&select=*');
  } catch (e) {
    return htmlPage('HMRC sign-in', 'The server could not finish signing in. Check that supabase/hmrc.sql has been run.');
  }
  const row = rows && rows[0];
  if (!row) return htmlPage('HMRC sign-in', 'This sign-in has expired or was already used. Go back to PlateTrack and try Connect again.');
  await sb(env, 'DELETE', '/hmrc_oauth_states?state=eq.' + encodeURIComponent(state));
  if (Date.now() - Date.parse(row.created_at) > STATE_TTL_MS) {
    return htmlPage('HMRC sign-in', 'This sign-in took too long. Go back to PlateTrack and try Connect again.');
  }
  const tok = await hmrcToken(env, {
    grant_type: 'authorization_code',
    redirect_uri: env.HMRC_REDIRECT_URI,
    code,
    code_verifier: row.code_verifier,
  });
  if (!tok.ok || !tok.data.access_token) {
    return htmlPage('HMRC sign-in', 'HMRC did not issue a token. Go back to PlateTrack and try Connect again.');
  }
  await saveConnection(env, {
    user_id: row.user_id,
    nino: null,
    business_id: null,
    access_token_enc: await encryptToken(env, tok.data.access_token),
    refresh_token_enc: await encryptToken(env, tok.data.refresh_token),
    token_expires_at: new Date(Date.now() + (Number(tok.data.expires_in) || 14400) * 1000).toISOString(),
    scope: tok.data.scope || SCOPES,
    connected_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  return Response.redirect(back + (back.includes('?') ? '&' : '?') + 'hmrc=connected', 302);
}

async function withConn(env, user, origin, fn) {
  let conn;
  try { conn = await loadConnection(env, user.id); }
  catch (e) {
    if (storageMissing(e)) return fail(503, 'HMRC storage is not set up. Run supabase/hmrc.sql.', origin, env);
    throw e;
  }
  try { return await fn(conn); }
  catch (e) {
    if (e && e.code === 'reconnect') return fail(401, 'HMRC sign-in has expired. Connect to HMRC again.', origin, env);
    throw e;
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin, env) });

    if (request.method === 'GET' && (path === '/' || path === '/health')) {
      return reply({ ok: true, service: 'platetrack-hmrc', env: env.HMRC_ENV || 'sandbox' }, 200, origin || (env.ALLOWED_ORIGINS || '').split(',')[0], env);
    }

    if (request.method === 'GET' && path === '/oauth/callback') {
      try { return await handleOAuthCallback(env, url); }
      catch (e) {
        console.error(e);
        return htmlPage('HMRC sign-in', 'Something went wrong finishing HMRC sign-in. Go back to PlateTrack and try again.');
      }
    }

    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim());
    if (request.method !== 'POST') return fail(405, 'Method not allowed', origin, env);
    if (!allowed.includes(origin)) return fail(403, 'Requests must come from the PlateTrack app.', origin, env);

    const user = await signedInUser(request, env);
    if (!user) return fail(401, 'Please sign in to PlateTrack first.', origin, env);

    let body = {};
    const raw = await request.text();
    if (raw) {
      try { body = JSON.parse(raw); } catch { return fail(400, 'Invalid JSON.', origin, env); }
    }
    const fraud = body.fraud;
    const testScenario = body.govTestScenario;

    try {
      if (path === '/oauth/start') return await handleOAuthStart(env, user, origin);

      if (path === '/status') {
        return await withConn(env, user, origin, async conn => {
          if (!conn) return reply({ connected: false }, 200, origin, env);
          let submissions = [];
          try {
            submissions = await sb(env, 'GET', '/hmrc_submissions?user_id=eq.' + encodeURIComponent(user.id) + '&select=tax_year,quarter,kind,hmrc_status,correlation_id,calculation_id,created_at,payload,response&order=created_at.desc&limit=40') || [];
          } catch (_) {}
          return reply({
            connected: true,
            nino: conn.nino || '',
            businessId: conn.business_id || '',
            connectedAt: conn.connected_at,
            env: env.HMRC_ENV || 'sandbox',
            submissions,
          }, 200, origin, env);
        });
      }

      if (path === '/disconnect') {
        return await withConn(env, user, origin, async () => {
          await deleteConnection(env, user.id);
          return reply({ connected: false }, 200, origin, env);
        });
      }

      if (path === '/nino') {
        const nino = String(body.nino || '').replace(/\s+/g, '').toUpperCase();
        if (!NINO.test(nino)) return fail(400, 'Enter a National Insurance number like TC663795B.', origin, env);
        return await withConn(env, user, origin, async conn => {
          if (!conn) return fail(409, 'Connect to HMRC first.', origin, env);
          await patchConnection(env, user.id, { nino, business_id: null });
          return reply({ nino }, 200, origin, env);
        });
      }

      if (path === '/businesses') {
        return await withConn(env, user, origin, async conn => {
          const stop = needNino(conn, origin, env); if (stop) return stop;
          const r = await hmrcCall(env, conn, request, user, fraud, {
            method: 'GET',
            path: '/individuals/business/details/' + conn.nino + '/list',
            accept: API.businesses,
            testScenario,
          });
          if (!r.ok) return fail(r.status, hmrcErrorMessage(r.status, r.data), origin, env, { hmrc: r.data, correlationId: r.correlationId });
          const list = (r.data && r.data.listOfBusinesses) || [];
          const se = list.find(b => b.typeOfBusiness === 'self-employment');
          if (se && se.businessId && conn.business_id !== se.businessId) {
            await patchConnection(env, user.id, { business_id: se.businessId });
          }
          return reply({ businesses: list, businessId: (se && se.businessId) || conn.business_id || '', correlationId: r.correlationId }, 200, origin, env);
        });
      }

      if (path === '/period-type') {
        const taxYear = body.taxYear;
        const quarterlyPeriodType = body.quarterlyPeriodType;
        if (!taxYearOk(taxYear)) return fail(400, 'Tax year must look like 2027-28.', origin, env);
        if (quarterlyPeriodType !== 'standard' && quarterlyPeriodType !== 'calendar') return fail(400, 'Period type must be standard or calendar.', origin, env);
        return await withConn(env, user, origin, async conn => {
          const stop = needNino(conn, origin, env); if (stop) return stop;
          if (!conn.business_id || !BUSINESS_ID.test(conn.business_id)) return fail(409, 'Load your HMRC business details first.', origin, env);
          const r = await hmrcCall(env, conn, request, user, fraud, {
            method: 'PUT',
            path: '/individuals/business/details/' + conn.nino + '/' + conn.business_id + '/' + taxYear,
            accept: API.businesses,
            body: { quarterlyPeriodType },
            testScenario,
          });
          if (!r.ok) return fail(r.status, hmrcErrorMessage(r.status, r.data), origin, env, { hmrc: r.data, correlationId: r.correlationId });
          return reply({ ok: true, correlationId: r.correlationId }, 200, origin, env);
        });
      }

      if (path === '/obligations') {
        return await withConn(env, user, origin, async conn => {
          const stop = needNino(conn, origin, env); if (stop) return stop;
          const q = new URLSearchParams();
          if (conn.business_id) { q.set('typeOfBusiness', 'self-employment'); q.set('businessId', conn.business_id); }
          if (body.fromDate) q.set('fromDate', body.fromDate);
          if (body.toDate) q.set('toDate', body.toDate);
          const r = await hmrcCall(env, conn, request, user, fraud, {
            method: 'GET',
            path: '/obligations/details/' + conn.nino + '/income-and-expenditure' + (q.toString() ? '?' + q.toString() : ''),
            accept: API.obligations,
            testScenario,
          });
          if (!r.ok) return fail(r.status, hmrcErrorMessage(r.status, r.data), origin, env, { hmrc: r.data, correlationId: r.correlationId });
          return reply({ obligations: (r.data && r.data.obligations) || [], correlationId: r.correlationId }, 200, origin, env);
        });
      }

      if (path === '/tax-return-obligations') {
        return await withConn(env, user, origin, async conn => {
          const stop = needNino(conn, origin, env); if (stop) return stop;
          const r = await hmrcCall(env, conn, request, user, fraud, {
            method: 'GET',
            path: '/obligations/details/' + conn.nino + '/crystallisation',
            accept: API.obligations,
            testScenario,
          });
          if (!r.ok) return fail(r.status, hmrcErrorMessage(r.status, r.data), origin, env, { hmrc: r.data, correlationId: r.correlationId });
          return reply({ obligations: (r.data && r.data.obligations) || [], correlationId: r.correlationId }, 200, origin, env);
        });
      }

      if (path === '/itsa-status') {
        const taxYear = body.taxYear;
        if (!taxYearOk(taxYear)) return fail(400, 'Tax year must look like 2027-28.', origin, env);
        return await withConn(env, user, origin, async conn => {
          const stop = needNino(conn, origin, env); if (stop) return stop;
          const r = await hmrcCall(env, conn, request, user, fraud, {
            method: 'GET',
            path: '/individuals/person/itsa-status/' + conn.nino + '/' + taxYear,
            accept: API.details,
            testScenario,
          });
          if (!r.ok) return fail(r.status, hmrcErrorMessage(r.status, r.data), origin, env, { hmrc: r.data, correlationId: r.correlationId });
          return reply({ status: r.data, correlationId: r.correlationId }, 200, origin, env);
        });
      }

      if (path === '/submit') {
        const taxYear = body.taxYear;
        if (!taxYearOk(taxYear)) return fail(400, 'Tax year must look like 2027-28.', origin, env);
        if (taxYear < '2025-26') return fail(400, 'Cumulative updates are for tax year 2025-26 onwards. This product targets 2027-28.', origin, env);
        const built = cumulativePayload(body);
        if (built.error) return fail(400, built.error, origin, env);
        return await withConn(env, user, origin, async conn => {
          const stop = needNino(conn, origin, env); if (stop) return stop;
          if (!conn.business_id || !BUSINESS_ID.test(conn.business_id)) return fail(409, 'Load your HMRC business details first.', origin, env);
          const r = await hmrcCall(env, conn, request, user, fraud, {
            method: 'PUT',
            path: '/individuals/business/self-employment/' + conn.nino + '/' + conn.business_id + '/cumulative/' + taxYear,
            accept: API.se,
            body: built.payload,
            testScenario,
          });
          await recordSubmission(env, {
            user_id: user.id, tax_year: taxYear, quarter: body.quarter || null, kind: 'quarterly',
            payload: built.payload, hmrc_status: r.status, correlation_id: r.correlationId, response: r.data,
          });
          if (!r.ok) return fail(r.status, hmrcErrorMessage(r.status, r.data), origin, env, { hmrc: r.data, correlationId: r.correlationId });
          return reply({
            ok: true,
            receipt: {
              accepted: true,
              status: r.status,
              correlationId: r.correlationId,
              submittedAt: new Date().toISOString(),
              payload: built.payload,
            },
          }, 200, origin, env);
        });
      }

      if (path === '/cumulative') {
        const taxYear = body.taxYear;
        if (!taxYearOk(taxYear)) return fail(400, 'Tax year must look like 2027-28.', origin, env);
        return await withConn(env, user, origin, async conn => {
          const stop = needNino(conn, origin, env); if (stop) return stop;
          if (!conn.business_id) return fail(409, 'Load your HMRC business details first.', origin, env);
          const r = await hmrcCall(env, conn, request, user, fraud, {
            method: 'GET',
            path: '/individuals/business/self-employment/' + conn.nino + '/' + conn.business_id + '/cumulative/' + taxYear,
            accept: API.se,
            testScenario,
          });
          if (!r.ok) return fail(r.status, hmrcErrorMessage(r.status, r.data), origin, env, { hmrc: r.data, correlationId: r.correlationId });
          return reply({ summary: r.data, correlationId: r.correlationId }, 200, origin, env);
        });
      }

      if (path === '/calculate') {
        const taxYear = body.taxYear;
        const calculationType = body.calculationType || 'in-year';
        if (!taxYearOk(taxYear)) return fail(400, 'Tax year must look like 2027-28.', origin, env);
        if (!['in-year', 'intent-to-finalise', 'intent-to-amend'].includes(calculationType)) {
          return fail(400, 'Unknown calculation type.', origin, env);
        }
        return await withConn(env, user, origin, async conn => {
          const stop = needNino(conn, origin, env); if (stop) return stop;
          const r = await hmrcCall(env, conn, request, user, fraud, {
            method: 'POST',
            path: '/individuals/calculations/' + conn.nino + '/self-assessment/' + taxYear + '/trigger/' + calculationType,
            accept: API.calc,
            testScenario,
          });
          await recordSubmission(env, {
            user_id: user.id, tax_year: taxYear, kind: 'calculation',
            hmrc_status: r.status, correlation_id: r.correlationId,
            calculation_id: r.data && r.data.calculationId, response: r.data,
          });
          if (!r.ok) return fail(r.status, hmrcErrorMessage(r.status, r.data), origin, env, { hmrc: r.data, correlationId: r.correlationId });
          return reply({ calculationId: r.data && r.data.calculationId, correlationId: r.correlationId }, 200, origin, env);
        });
      }

      if (path === '/calculation') {
        const taxYear = body.taxYear;
        const calculationId = body.calculationId;
        if (!taxYearOk(taxYear)) return fail(400, 'Tax year must look like 2027-28.', origin, env);
        if (!CALC_ID.test(calculationId || '')) return fail(400, 'Calculation ID is missing.', origin, env);
        return await withConn(env, user, origin, async conn => {
          const stop = needNino(conn, origin, env); if (stop) return stop;
          const r = await hmrcCall(env, conn, request, user, fraud, {
            method: 'GET',
            path: '/individuals/calculations/' + conn.nino + '/self-assessment/' + taxYear + '/' + calculationId,
            accept: API.calc,
            testScenario,
          });
          if (!r.ok) return fail(r.status, hmrcErrorMessage(r.status, r.data), origin, env, { hmrc: r.data, correlationId: r.correlationId });
          return reply({ calculation: r.data, correlationId: r.correlationId }, 200, origin, env);
        });
      }

      if (path === '/tax-return') {
        const taxYear = body.taxYear;
        const calculationId = body.calculationId;
        if (!taxYearOk(taxYear)) return fail(400, 'Tax year must look like 2027-28.', origin, env);
        if (!CALC_ID.test(calculationId || '')) return fail(400, 'Calculation ID is missing.', origin, env);
        if (body.confirm !== true) return fail(400, 'Confirm the tax return before sending it.', origin, env);
        return await withConn(env, user, origin, async conn => {
          const stop = needNino(conn, origin, env); if (stop) return stop;
          const r = await hmrcCall(env, conn, request, user, fraud, {
            method: 'POST',
            path: '/individuals/calculations/' + conn.nino + '/self-assessment/' + taxYear + '/' + calculationId + '/final-declaration',
            accept: API.calc,
            testScenario,
          });
          await recordSubmission(env, {
            user_id: user.id, tax_year: taxYear, kind: 'tax-return',
            hmrc_status: r.status, correlation_id: r.correlationId, calculation_id: calculationId, response: r.data,
          });
          if (!r.ok) return fail(r.status, hmrcErrorMessage(r.status, r.data), origin, env, { hmrc: r.data, correlationId: r.correlationId });
          return reply({
            ok: true,
            receipt: { accepted: true, status: r.status, correlationId: r.correlationId, submittedAt: new Date().toISOString(), calculationId },
          }, 200, origin, env);
        });
      }

      if (path === '/fraud-headers/validate') {
        if ((env.HMRC_ENV || 'sandbox') === 'production') return fail(400, 'The fraud header test API is sandbox only.', origin, env);
        const tok = await hmrcToken(env, { grant_type: 'client_credentials' });
        if (!tok.ok) return fail(502, 'Could not get a sandbox token to validate fraud headers.', origin, env);
        const dummyConn = { user_id: user.id };
        const r = await hmrcCall(env, dummyConn, request, user, fraud, {
          method: 'GET',
          path: '/test/fraud-prevention-headers/validate',
          accept: API.fph,
          appToken: tok.data.access_token,
        });
        return reply({ validation: r.data, correlationId: r.correlationId, sent: buildFraudHeaders({ request, env, user, fraud, now: new Date() }) }, r.ok ? 200 : r.status, origin, env);
      }

      return fail(404, 'Not found', origin, env);
    } catch (e) {
      console.error(e);
      if (storageMissing(e)) return fail(503, 'HMRC storage is not set up. Run supabase/hmrc.sql.', origin, env);
      return fail(500, 'Something went wrong, please try again.', origin, env);
    }
  },
};

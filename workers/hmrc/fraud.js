// Fraud prevention headers for connection method WEB_APP_VIA_SERVER.
// Spec: https://developer.service.hmrc.gov.uk/guides/fraud-prevention/connection-method/web-app-via-server/
// Missing values are omitted. HMRC says not to send placeholders such as "null" or "undefined".

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function pct(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

export function kv(pairs) {
  return pairs
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => pct(k) + '=' + pct(v))
    .join('&');
}

export function utcStamp(date) {
  const d = date instanceof Date ? date : new Date(date);
  const iso = d.toISOString(); // already UTC with milliseconds
  return iso;
}

export function timezoneHeader(offsetMinutes) {
  // Browser getTimezoneOffset is minutes behind UTC; we store the negated value (minutes ahead of UTC).
  const n = Number(offsetMinutes);
  if (!Number.isFinite(n)) return '';
  const sign = n >= 0 ? '+' : '-';
  const abs = Math.abs(Math.trunc(n));
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return 'UTC' + sign + hh + ':' + mm;
}

export function isPublicIp(ip) {
  if (!ip || typeof ip !== 'string') return false;
  const v = ip.trim();
  if (v.includes(':')) {
    // IPv6: reject loopback, link-local, unique-local and unspecified.
    const lower = v.toLowerCase();
    if (lower === '::1' || lower === '::') return false;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return false;
    return /^[0-9a-f:]+$/i.test(v);
  }
  const p = v.split('.').map(Number);
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  if (p[0] === 10 || p[0] === 127 || p[0] === 0) return false;
  if (p[0] === 192 && p[1] === 168) return false;
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return false;
  if (p[0] === 169 && p[1] === 254) return false;
  if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return false; // CGNAT
  return true;
}

export function clientPort(headers) {
  const raw = headers.get('CF-Connecting-Port') || headers.get('X-Client-TCP-Port') || '';
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return '';
  if (n === 80 || n === 443) return '';
  return String(n);
}

export function clientIp(request) {
  const ip = (request.headers.get('CF-Connecting-IP') || request.headers.get('True-Client-IP') || '').trim();
  return isPublicIp(ip) ? ip : '';
}

function screensHeader(screens) {
  if (!Array.isArray(screens) || !screens.length) return '';
  return screens.map(s => kv([
    ['width', positiveInt(s.width)],
    ['height', positiveInt(s.height)],
    ['scaling-factor', s.scalingFactor],
    ['colour-depth', positiveInt(s.colourDepth)],
  ])).filter(Boolean).join(',');
}

function positiveInt(n) {
  const v = Math.round(Number(n));
  return Number.isInteger(v) && v > 0 ? String(v) : '';
}

function windowHeader(win) {
  if (!win) return '';
  const w = positiveInt(win.width), h = positiveInt(win.height);
  if (!w || !h) return '';
  return kv([['width', w], ['height', h]]);
}

// Build the Gov-* headers for one HMRC call.
// `fraud` is the browser-collected payload. Network values come from the incoming request, never from the browser.
export function buildFraudHeaders({ request, env, user, fraud, now }) {
  const f = fraud && typeof fraud === 'object' ? fraud : {};
  const headers = {};
  const set = (name, value) => { if (value) headers[name] = String(value); };

  set('Gov-Client-Connection-Method', 'WEB_APP_VIA_SERVER');
  if (f.userAgent) set('Gov-Client-Browser-JS-User-Agent', f.userAgent);
  if (f.deviceId && UUID.test(f.deviceId)) set('Gov-Client-Device-ID', f.deviceId);

  const ip = clientIp(request);
  const stamp = utcStamp(now || new Date());
  if (ip) {
    set('Gov-Client-Public-IP', ip);
    set('Gov-Client-Public-IP-Timestamp', stamp);
  }
  const port = clientPort(request.headers);
  if (port) set('Gov-Client-Public-Port', port);

  set('Gov-Client-Screens', screensHeader(f.screens));
  set('Gov-Client-Timezone', timezoneHeader(f.timezoneOffsetMinutes));
  set('Gov-Client-Window-Size', windowHeader(f.window));

  const ids = [];
  if (user && user.id) ids.push(['platetrack', user.id]);
  if (user && user.email) ids.push(['email', user.email]);
  if (ids.length) set('Gov-Client-User-IDs', kv(ids));

  // PlateTrack signs in with email and password only, so there is no MFA factor to report.
  // Gov-Client-Multi-Factor is omitted rather than filled with a placeholder.

  const product = env.VENDOR_PRODUCT_NAME || 'PlateTrack';
  set('Gov-Vendor-Product-Name', pct(product));
  set('Gov-Vendor-Version', env.VENDOR_VERSION || kv([['platetrack-hmrc', '1.0.0']]));

  const vendorIp = (env.VENDOR_PUBLIC_IP || '').trim();
  if (isPublicIp(vendorIp)) {
    set('Gov-Vendor-Public-IP', vendorIp);
    if (ip) set('Gov-Vendor-Forwarded', kv([['by', vendorIp], ['for', ip]]));
  }

  // No licence keys on the originating device: omit Gov-Vendor-License-IDs.
  return headers;
}

export const REQUIRED_WEB_APP_VIA_SERVER = [
  'Gov-Client-Connection-Method',
  'Gov-Client-Browser-JS-User-Agent',
  'Gov-Client-Device-ID',
  'Gov-Client-Multi-Factor',
  'Gov-Client-Public-IP',
  'Gov-Client-Public-IP-Timestamp',
  'Gov-Client-Public-Port',
  'Gov-Client-Screens',
  'Gov-Client-Timezone',
  'Gov-Client-User-IDs',
  'Gov-Client-Window-Size',
  'Gov-Vendor-Forwarded',
  'Gov-Vendor-License-IDs',
  'Gov-Vendor-Product-Name',
  'Gov-Vendor-Public-IP',
  'Gov-Vendor-Version',
];

const ALLOWED_ORIGINS = new Set([
  'https://www.healtharchive.kr',
  'https://healtharchive.kr',
  'https://m.healtharchive.kr',
  'https://healtharchive2026-kr.github.io',
  'https://ingredient-research-lab.healtharchive2026.workers.dev',
]);
const BIOLAB_ORIGIN = 'https://ingredient-research-lab.healtharchive2026.workers.dev';

function corsHeaders(origin) {
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : 'https://www.healtharchive.kr';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin',
  };
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      'Content-Type': 'application/json',
      'X-Robots-Tag': 'noindex, nofollow',
      ...corsHeaders(origin),
    },
  });
}

function visitorDayKey() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}${values.month}${values.day}`;
}

function secondsUntilSeoulMidnight() {
  const now = new Date();
  const seoulDate = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Seoul' }));
  const midnight = new Date(seoulDate);
  midnight.setHours(24, 0, 0, 0);
  return Math.max(60, Math.floor((midnight.getTime() - seoulDate.getTime()) / 1000));
}

async function handleVisitorCount(request, env, origin) {
  if (!['GET', 'POST'].includes(request.method)) return null;

  const day = visitorDayKey();
  const dailyKey = `daily-${day}`;
  const alreadyCounted = readCookie(request, 'ha_visitor_day') === day;
  const now = Math.floor(Date.now() / 1000);

  if (request.method === 'POST' && !alreadyCounted) {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO visitor_counts (counter_key, count, updated_at) VALUES ('total', 1, ?)
         ON CONFLICT(counter_key) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at`
      ).bind(now),
      env.DB.prepare(
        `INSERT INTO visitor_counts (counter_key, count, updated_at) VALUES (?, 1, ?)
         ON CONFLICT(counter_key) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at`
      ).bind(dailyKey, now),
    ]);
  }

  const { results } = await env.DB.prepare(
    `SELECT counter_key, count FROM visitor_counts WHERE counter_key IN ('total', ?)`
  ).bind(dailyKey).all();
  const counts = Object.fromEntries(results.map(row => [row.counter_key, Number(row.count || 0)]));
  const response = json({ total: counts.total || 0, today: counts[dailyKey] || 0 }, 200, origin);
  if (request.method === 'POST' && !alreadyCounted) {
    response.headers.append(
      'Set-Cookie',
      `ha_visitor_day=${day}; Path=/; Max-Age=${secondsUntilSeoulMidnight()}; HttpOnly; Secure; SameSite=Lax`
    );
  }
  return response;
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const MAX_LEN = 200;
const RETENTION_SECONDS = 30 * 24 * 60 * 60;
const AUTH_MAX_AGE = 365 * 24 * 60 * 60;
const ACCESS_REQUEST_RETENTION = 365 * 24 * 60 * 60;
const ACCESS_REQUEST_DAILY_LIMIT = 10;
const USAGE_EVENT_RETENTION = 90 * 24 * 60 * 60;
const ASSISTANT_SEARCH_LIMIT = 5;
const ASSISTANT_WINDOW_SECONDS = 24 * 60 * 60;
const AUTH_COOKIE = 'ha_protected_session';
const PROTECTED_DATA_KEYS = new Set(['radar-log', 'demand-trends', 'overseas-regulatory', 'funding-opportunities']);
const PUBLIC_DATA_KEYS = new Set(['demand-trends', 'overseas-regulatory']);
// 비로그인 미리보기: 5건 중 1건만 공개, 나머지는 회원 전용
const PREVIEW_DATA_KEYS = new Set(['funding-opportunities']);
const PREVIEW_EVERY = 5;
const ADMIN_PROTECTED_DATA_KEYS = new Set();
const ACCESS_LOGIN_PATH = '/auth/access/exchange';
const USAGE_EVENTS = new Set(['tab_view', 'protected_login', 'assistant_search']);
const ADMIN_EMAIL = 'healtharchive2026@gmail.com';
const GUIDELINE_ARCHIVE_FILES = [
  ['기능성 평가 가이드 - 간 건강 v2.pdf', 2568362, 2357333262],
  ['기능성 평가 가이드 - 갱년기 남성건강.pdf', 12012750, 3785457962],
  ['기능성 평가 가이드 - 갱년기 여성건강.pdf', 21723073, 1456940140],
  ['기능성 평가 가이드 - 구취.pdf', 66066800, 714700601],
  ['기능성 평가 가이드 - 근력 및 근기능.pdf', 101200369, 414664453],
  ['기능성 평가 가이드 - 기관·기관지 건강 (기침·가래).pdf', 3295648, 1424048671],
  ['기능성 평가 가이드 - 긴장완화.pdf', 13869051, 2955180683],
  ['기능성 평가 가이드 - 눈 건강.pdf', 1279774, 3379225871],
  ['기능성 평가 가이드 - 면역과민반응.pdf', 1899908, 624138098],
  ['기능성 평가 가이드 - 면역기능.pdf', 1908084, 3768454135],
  ['기능성 평가 가이드 - 모발 건강.pdf', 1068470, 1038610731],
  ['기능성 평가 가이드 - 배뇨 건강.pdf', 9130776, 2339827823],
  ['기능성 평가 가이드 - 뼈·관절 건강.pdf', 1326108, 915820252],
  ['기능성 평가 가이드 - 요로 건강.pdf', 552788, 3057408747],
  ['기능성 평가 가이드 - 운동수행능력.pdf', 101974085, 2986960757],
  ['기능성 평가 가이드 - 다리 불편감(부기) 관련.pdf', 3144685, 3677674184],
  ['기능성 평가 가이드 - 월경전 불편감 개선.pdf', 53183596, 3111344146],
  ['기능성 평가 가이드 - 위 건강.pdf', 2180381, 3314322941],
  ['기능성 평가 가이드 - 인지기능·기억력 개선.pdf', 907706, 2044877161],
  ['기능성 평가 가이드 - 잇몸 건강.pdf', 13315780, 4255851343],
  ['기능성 평가 가이드 - 콩팥에서 요독물질 관련.pdf', 63286527, 2764869019],
  ['기능성 평가 가이드 - 장 건강 v2.pdf', 2528416, 1061415555],
  ['기능성 평가 가이드 - 전립선 건강.pdf', 13274107, 738883927],
  ['기능성 평가 가이드 - 청력 유지.pdf', 104337327, 2641284147],
  ['기능성 평가 가이드 - 수면건강.pdf', 13053810, 2591723719],
  ['기능성 평가 가이드 - 체지방 감소.pdf', 1505532, 761865778],
  ['기능성 평가 가이드 - 치아 건강.pdf', 1318311, 2165237456],
  ['기능성 평가 가이드 - 칼슘 흡수 촉진.pdf', 980662, 3939099346],
  ['기능성 평가 가이드 - 피로 개선.pdf', 11806402, 4093366213],
  ['기능성 평가 가이드 - 피부 건강.pdf', 1656568, 2522938536],
  ['기능성 평가 가이드 - 항산화.pdf', 695964, 2664886208],
  ['기능성 평가 가이드 - 혈당 조절.pdf', 1712017, 1856137708],
  ['기능성 평가 가이드 - 혈압 조절.pdf', 1376923, 1880411667],
  ['기능성 평가 가이드 - 혈중 중성지방 개선.pdf', 1585916, 2380804776],
  ['기능성 평가 가이드 - 혈중 콜레스테롤 개선.pdf', 1065723, 2914362677],
  ['기능성 평가 가이드 - 혈행 개선.pdf', 1863598, 3870094118],
];

function bytesToBase64Url(bytes) {
  let binary = '';
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function hmac(secret, value) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return bytesToBase64Url(new Uint8Array(signature));
}

async function secureEqual(left, right) {
  const encoder = new TextEncoder();
  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(String(left))),
    crypto.subtle.digest('SHA-256', encoder.encode(String(right))),
  ]);
  const a = new Uint8Array(leftHash);
  const b = new Uint8Array(rightHash);
  let mismatch = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    mismatch |= (a[i] || 0) ^ (b[i] || 0);
  }
  return mismatch === 0;
}

function readCookie(request, name) {
  const cookie = request.headers.get('Cookie') || '';
  const prefix = `${name}=`;
  const part = cookie.split(';').map(value => value.trim()).find(value => value.startsWith(prefix));
  return part ? part.slice(prefix.length) : '';
}

async function createSession(secret, userKey) {
  const expires = Math.floor(Date.now() / 1000) + AUTH_MAX_AGE;
  const payload = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({
    exp: expires,
    nonce: randomToken(),
    uid: userKey || '',
  })));
  return `${payload}.${await hmac(secret, payload)}`;
}

async function readSession(request, secret) {
  if (!secret) return null;
  const token = readCookie(request, AUTH_COOKIE);
  const parts = token.split('.');
  if (parts.length === 2) {
    if (!(await secureEqual(parts[1], await hmac(secret, parts[0])))) return null;
    try {
      const payload = decodeJwtPart(parts[0]);
      if (!Number.isFinite(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return null;
      return { expires: payload.exp, userKey: String(payload.uid || '') };
    } catch (error) {
      return null;
    }
  }
  // 기존 세션은 만료 시점까지 인증만 유지하며 사용 분석에는 연결하지 않는다.
  if (parts.length === 3) {
    const payload = `${parts[0]}.${parts[1]}`;
    const expires = Number(parts[0]);
    if (!Number.isFinite(expires) || expires <= Math.floor(Date.now() / 1000)) return null;
    return (await secureEqual(parts[2], await hmac(secret, payload))) ? { expires, userKey: '' } : null;
  }
  return null;
}

async function isAdminSession(request, env) {
  const session = await readSession(request, env.AUTH_SECRET);
  if (!session?.userKey) return false;
  const adminKey = await hmac(env.AUTH_SECRET, `user:${ADMIN_EMAIL}`);
  return secureEqual(session.userKey, adminKey);
}

async function readAuthorizedSession(request, env) {
  const session = await readSession(request, env.AUTH_SECRET);
  if (!session?.userKey) return null;
  const adminKey = await hmac(env.AUTH_SECRET, `user:${ADMIN_EMAIL}`);
  if (await secureEqual(session.userKey, adminKey)) return { ...session, admin: true };
  const control = await env.DB.prepare(
    'SELECT status FROM access_controls WHERE user_key = ?'
  ).bind(session.userKey).first();
  if (control) return control.status === 'approved' ? { ...session, admin: false } : null;
  const latest = await env.DB.prepare(
    'SELECT status FROM access_requests WHERE user_key = ? ORDER BY created_at DESC, id DESC LIMIT 1'
  ).bind(session.userKey).first();
  return latest?.status === 'approved' ? { ...session, admin: false } : null;
}

function base64UrlToBytes(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function decodeJwtPart(value) {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value)));
}

function accessTeamDomain(env) {
  return String(env.CF_ACCESS_TEAM_DOMAIN || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
}

async function verifyAccessIdentity(request, env) {
  const token = request.headers.get('Cf-Access-Jwt-Assertion') || '';
  const teamDomain = accessTeamDomain(env);
  const expectedAud = String(env.CF_ACCESS_AUD || '').trim();
  if (!token || !teamDomain || !expectedAud) throw new Error('Cloudflare Access 설정이 완료되지 않았습니다.');

  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('유효하지 않은 Access 토큰입니다.');
  const header = decodeJwtPart(parts[0]);
  const payload = decodeJwtPart(parts[1]);
  if (header.alg !== 'RS256' || !header.kid) throw new Error('지원하지 않는 Access 토큰입니다.');

  const certResponse = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`, {
    cf: { cacheTtl: 3600, cacheEverything: true },
  });
  if (!certResponse.ok) throw new Error('Access 인증서를 확인하지 못했습니다.');
  const certs = await certResponse.json();
  const jwk = (certs.keys || []).find(key => key.kid === header.kid);
  if (!jwk) throw new Error('Access 서명 키를 찾지 못했습니다.');

  const publicKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const validSignature = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    base64UrlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  if (!validSignature) throw new Error('Access 토큰 서명이 올바르지 않습니다.');

  const now = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  const expectedIssuer = `https://${teamDomain}`;
  if (!audiences.includes(expectedAud)) throw new Error('Access 애플리케이션이 일치하지 않습니다.');
  if (String(payload.iss || '').replace(/\/$/, '') !== expectedIssuer) throw new Error('Access 발급자가 일치하지 않습니다.');
  if (!Number.isFinite(payload.exp) || payload.exp <= now) throw new Error('Access 인증 시간이 만료되었습니다.');
  if (payload.nbf && payload.nbf > now + 60) throw new Error('Access 토큰이 아직 유효하지 않습니다.');

  const email = String(payload.email || '').trim().toLowerCase();
  if (!email) throw new Error('인증 이메일을 확인하지 못했습니다.');
  return { email };
}

function safeAuthReturn(url) {
  const fallback = 'https://www.healtharchive.kr/';
  const requested = url.searchParams.get('return') || fallback;
  try {
    const target = new URL(requested);
    return ALLOWED_ORIGINS.has(target.origin) ? target.toString() : fallback;
  } catch (error) {
    return fallback;
  }
}

function accessStatusReturn(url, status) {
  const target = new URL(safeAuthReturn(url));
  const allowed = new Set(['pending', 'rejected', 'revoked', 'not_requested']);
  target.searchParams.set('access_status', allowed.has(status) ? status : 'not_requested');
  return target.toString();
}

async function handleAccessExchange(request, env, url) {
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  if (!env.AUTH_SECRET) return new Response('인증 서비스가 준비되지 않았습니다.', { status: 503 });
  try {
    const identity = await verifyAccessIdentity(request, env);
    const returnTarget = new URL(safeAuthReturn(url));
    if (returnTarget.origin === BIOLAB_ORIGIN) {
      if (identity.email !== ADMIN_EMAIL || !env.LAB_AUTH_SECRET) {
        throw new Error('바이오랩 관리자 계정이 아닙니다.');
      }
      const ticketPayload = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({
        email: identity.email,
        exp: Math.floor(Date.now() / 1000) + 600,
        nonce: randomToken(),
      })));
      const ticket = `${ticketPayload}.${await hmac(env.LAB_AUTH_SECRET, ticketPayload)}`;
      const callback = new URL('/auth/callback', BIOLAB_ORIGIN);
      callback.searchParams.set('ticket', ticket);
      return Response.redirect(callback.toString(), 302);
    }
    const userKey = await hmac(env.AUTH_SECRET, `user:${identity.email}`);
    if (identity.email !== ADMIN_EMAIL) {
      const control = await env.DB.prepare(
        'SELECT status FROM access_controls WHERE user_key = ?'
      ).bind(userKey).first();
      const latest = control || await env.DB.prepare(
        'SELECT status FROM access_requests WHERE user_key = ? ORDER BY created_at DESC, id DESC LIMIT 1'
      ).bind(userKey).first();
      if (latest?.status !== 'approved') {
        const headers = new Headers({
          'Location': accessStatusReturn(url, latest?.status || 'not_requested'),
          'Cache-Control': 'no-store',
        });
        return new Response(null, { status: 302, headers });
      }
    }
    const token = await createSession(env.AUTH_SECRET, userKey);
    const headers = new Headers({
      'Location': safeAuthReturn(url),
      'Cache-Control': 'no-store',
      'Set-Cookie': `${AUTH_COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${AUTH_MAX_AGE}`,
    });
    return new Response(null, { status: 302, headers });
  } catch (error) {
    return new Response(error.message || '인증에 실패했습니다.', {
      status: 403,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
}

function authJson(data, status, origin, cookie) {
  const headers = new Headers({
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    ...corsHeaders(origin),
  });
  if (cookie) headers.set('Set-Cookie', cookie);
  return new Response(JSON.stringify(data), { status, headers });
}

async function handleAuth(request, env, url, origin) {
  if (url.pathname === '/auth/access/start' && request.method === 'GET') {
    const exchange = new URL(ACCESS_LOGIN_PATH, url.origin);
    exchange.searchParams.set('return', safeAuthReturn(url));
    return Response.redirect(exchange.toString(), 302);
  }

  if (url.pathname === ACCESS_LOGIN_PATH) {
    return handleAccessExchange(request, env, url);
  }

  if (!env.AUTH_SECRET) {
    return authJson({ error: '인증 서비스가 준비되지 않았습니다.' }, 503, origin);
  }

  if (url.pathname === '/auth/status' && request.method === 'GET') {
    const session = await readAuthorizedSession(request, env);
    return authJson({ authenticated: Boolean(session), admin: session?.admin === true }, 200, origin);
  }

  if (url.pathname === '/auth/logout' && request.method === 'POST') {
    return authJson(
      { ok: true },
      200,
      origin,
      `${AUTH_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`
    );
  }

  if (url.pathname === '/auth/login') {
    return authJson({ error: '공용 비밀번호 로그인은 지원하지 않습니다.' }, 410, origin);
  }
  return null;
}

function cleanFormValue(value, maxLength) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 160;
}

async function notifyAccessRequest(env, requestData) {
  if (!env.ACCESS_NOTIFY) return false;
  const text = [
    'HealthArchive 접근 신청',
    '',
    `회사명: ${requestData.company}`,
    `부서명: ${requestData.department}`,
    `인증 이메일: ${requestData.email}`,
    `이용 목적: ${requestData.purpose}`,
    `사용성 분석 동의: ${requestData.analyticsConsent ? '동의' : '미동의'}`,
    `신청 시각: ${new Date(requestData.createdAt * 1000).toISOString()}`,
    '',
    '처리 상태: 자동 승인 완료',
    '관리 방법: HealthArchive 로그인 > 가입관리',
  ].join('\n');
  try {
    await env.ACCESS_NOTIFY.send({
      from: 'no-reply@healtharchive.kr',
      to: 'healtharchive2026@gmail.com',
      replyTo: requestData.email,
      subject: `[HealthArchive] 신규 가입 자동 승인 - ${requestData.company}`,
      text,
    });
    return true;
  } catch (error) {
    console.error('access request email failed', error);
    return false;
  }
}

// GitHub Actions 실패 알림: 업데이트 토큰으로 인증된 요청만 관리자 메일로 보낸다.
async function handleAdminNotify(request, env, origin) {
  if (request.method !== 'POST') return null;
  const authorization = request.headers.get('Authorization') || '';
  const expected = env.PROTECTED_UPDATE_TOKEN ? `Bearer ${env.PROTECTED_UPDATE_TOKEN}` : '';
  if (!expected || !(await secureEqual(authorization, expected))) {
    return authJson({ error: 'Unauthorized' }, 401, origin);
  }
  if (!env.ACCESS_NOTIFY) return authJson({ error: '메일 발송이 설정되지 않았습니다.' }, 503, origin);
  let body;
  try {
    body = await request.json();
  } catch (error) {
    return authJson({ error: '잘못된 요청입니다.' }, 400, origin);
  }
  const subject = cleanFormValue(body.subject, 160) || '자동 작업 알림';
  const text = String(body.text || '').slice(0, 4000);
  try {
    await env.ACCESS_NOTIFY.send({
      from: 'no-reply@healtharchive.kr',
      to: 'healtharchive2026@gmail.com',
      subject: `[HealthArchive] ${subject}`,
      text,
    });
    return authJson({ ok: true }, 200, origin);
  } catch (error) {
    console.error('admin notify failed', error);
    return authJson({ error: '메일 발송에 실패했습니다.' }, 502, origin);
  }
}

async function handleAccessRequest(request, env, origin) {
  if (request.method !== 'POST') return null;
  if (!env.AUTH_SECRET) return json({ error: '신청 서비스가 준비되지 않았습니다.' }, 503, origin);
  let body;
  try {
    body = await request.json();
  } catch (error) {
    return json({ error: '잘못된 요청입니다.' }, 400, origin);
  }

  const company = cleanFormValue(body.company, 80);
  const department = cleanFormValue(body.department, 80);
  const purpose = cleanFormValue(body.purpose, 500);
  const email = cleanFormValue(body.email, 160).toLowerCase();
  const privacyConsent = body.privacyConsent === true;
  const analyticsConsent = body.analyticsConsent === true;
  if (!company || !department || !purpose || !validEmail(email)) {
    return json({ error: '회사명, 부서명, 이용 목적과 인증 이메일을 정확히 입력해 주세요.' }, 400, origin);
  }
  if (!privacyConsent) return json({ error: '개인정보 수집·이용 동의가 필요합니다.' }, 400, origin);
  if (!analyticsConsent) return json({ error: '로그인 서비스 이용을 위해 메뉴 이용 기록 동의가 필요합니다.' }, 400, origin);

  const now = Math.floor(Date.now() / 1000);
  const address = request.headers.get('CF-Connecting-IP') || 'unknown';
  const clientKey = await hmac(env.AUTH_SECRET, `request:${address}`);
  const userKey = await hmac(env.AUTH_SECRET, `user:${email}`);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM access_requests WHERE created_at < ?').bind(now - ACCESS_REQUEST_RETENTION),
    env.DB.prepare('DELETE FROM usage_events WHERE created_at < ?').bind(now - USAGE_EVENT_RETENTION),
  ]);
  const recentClient = await env.DB.prepare(
    'SELECT COUNT(*) AS count FROM access_requests WHERE client_key = ? AND created_at >= ?'
  ).bind(clientKey, now - 86400).first();
  if (Number(recentClient?.count || 0) >= ACCESS_REQUEST_DAILY_LIMIT) {
    return json({ error: '접근 신청은 하루 최대 10회까지 가능합니다. 다음 날 다시 시도해 주세요.' }, 429, origin);
  }
  const control = await env.DB.prepare(
    'SELECT status FROM access_controls WHERE user_key = ?'
  ).bind(userKey).first();
  const latestRequest = await env.DB.prepare(
    `SELECT id, status FROM access_requests
     WHERE user_key = ? ORDER BY created_at DESC, id DESC LIMIT 1`
  ).bind(userKey).first();
  const currentStatus = control?.status || latestRequest?.status || '';
  if (currentStatus === 'approved') {
    return json({ ok: true, duplicate: true, approved: true }, 200, origin);
  }
  if (currentStatus === 'revoked') {
    return json({ error: '관리자가 접근 권한을 회수한 계정입니다. 관리자에게 권한 복구를 요청해 주세요.', revoked: true }, 403, origin);
  }

  const approvedCount = await env.DB.prepare(
    `SELECT COUNT(*) AS count FROM access_controls WHERE status = 'approved'`
  ).first();
  if (Number(approvedCount?.count || 0) >= 50) {
    return json({ error: '초기 서비스 가입 정원 50명이 마감되었습니다.' }, 409, origin);
  }

  const result = await env.DB.prepare(
    `INSERT INTO access_requests
      (company, department, purpose, email, user_key, client_key, analytics_consent,
       status, created_at, reviewed_at, review_note)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, '자동 승인')`
  ).bind(company, department, purpose, email, userKey, clientKey, analyticsConsent ? 1 : 0, now, now).run();
  await env.DB.prepare(
    `INSERT INTO access_controls (user_key, status, updated_at)
     VALUES (?, 'approved', ?)
     ON CONFLICT(user_key) DO UPDATE SET status = 'approved', updated_at = excluded.updated_at`
  ).bind(userKey, now).run();
  const notified = await notifyAccessRequest(env, {
    company, department, purpose, email, analyticsConsent, createdAt: now,
  });
  return json({ ok: true, approved: true, id: result.meta.last_row_id, notified }, 201, origin);
}

async function handleUsageEvent(request, env, origin) {
  if (request.method !== 'POST') return null;
  const now = Math.floor(Date.now() / 1000);
  const session = await readAuthorizedSession(request, env);
  // 비로그인 이용도 기능 사용 통계에 포함하되, 원시 IP는 저장하지 않는다.
  // 일일 회전값을 섞어 장기적인 방문자 추적을 제한한다.
  const address = request.headers.get('CF-Connecting-IP') || 'unknown';
  const userKey = session?.userKey
    || await hmac(env.AUTH_SECRET, `anonymous:${Math.floor(now / 86400)}:${address}`);
  let body;
  try {
    body = await request.json();
  } catch (error) {
    return json({ error: '잘못된 요청입니다.' }, 400, origin);
  }
  const eventName = cleanFormValue(body.event, 40);
  const target = cleanFormValue(body.target, 80);
  if (!USAGE_EVENTS.has(eventName) || !target) return json({ error: '허용되지 않은 이벤트입니다.' }, 400, origin);
  if (session?.userKey) {
    const consent = await env.DB.prepare(
      `SELECT analytics_consent FROM access_requests
       WHERE user_key = ? ORDER BY created_at DESC, id DESC LIMIT 1`
    ).bind(session.userKey).first();
    if (Number(consent?.analytics_consent || 0) !== 1) {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
  }
  const recent = await env.DB.prepare(
    `SELECT id FROM usage_events
     WHERE user_key = ? AND event_name = ? AND target = ? AND created_at >= ?
     LIMIT 1`
  ).bind(userKey, eventName, target, now - 10).first();
  if (recent) return new Response(null, { status: 204, headers: corsHeaders(origin) });
  await env.DB.prepare(
    'INSERT INTO usage_events (user_key, event_name, target, created_at) VALUES (?, ?, ?, ?)'
  ).bind(userKey, eventName, target, now).run();
  return new Response(null, { status: 204, headers: corsHeaders(origin) });
}

async function assistantQuota(env, session, now) {
  if (session.admin) {
    return {
      allowed: true,
      unlimited: true,
      limit: null,
      used: 0,
      remaining: null,
      resetAt: null,
    };
  }
  const since = now - ASSISTANT_WINDOW_SECONDS;
  const result = await env.DB.prepare(
    `SELECT COUNT(*) AS used, MIN(created_at) AS first_used_at
     FROM usage_events
     WHERE user_key = ? AND event_name = 'assistant_search'
       AND target = 'simon' AND created_at >= ?`
  ).bind(session.userKey, since).first();
  const used = Number(result?.used || 0);
  const firstUsedAt = Number(result?.first_used_at || 0);
  return {
    allowed: used < ASSISTANT_SEARCH_LIMIT,
    unlimited: false,
    limit: ASSISTANT_SEARCH_LIMIT,
    used,
    remaining: Math.max(0, ASSISTANT_SEARCH_LIMIT - used),
    resetAt: firstUsedAt ? firstUsedAt + ASSISTANT_WINDOW_SECONDS : null,
  };
}

async function handleAssistantQuota(request, env, url, origin) {
  const isStatus = url.pathname === '/assistant/quota' && request.method === 'GET';
  const isConsume = url.pathname === '/assistant/quota/consume' && request.method === 'POST';
  if (!isStatus && !isConsume) return null;

  const session = await readAuthorizedSession(request, env);
  if (!session) return authJson({ error: '인증이 필요합니다.' }, 401, origin);
  if (!session.admin) return authJson({ error: '관리자 전용 AI 기능입니다.' }, 403, origin);

  const now = Math.floor(Date.now() / 1000);
  const quota = await assistantQuota(env, session, now);
  if (!isConsume || quota.unlimited) {
    return authJson(quota, 200, origin);
  }
  if (!quota.allowed) {
    return authJson({
      ...quota,
      error: '최근 24시간 검색 한도에 도달했습니다.',
    }, 429, origin);
  }

  const inserted = await env.DB.prepare(
    `INSERT INTO usage_events (user_key, event_name, target, created_at)
     SELECT ?, 'assistant_search', 'simon', ?
     WHERE (
       SELECT COUNT(*) FROM usage_events
       WHERE user_key = ? AND event_name = 'assistant_search'
         AND target = 'simon' AND created_at >= ?
     ) < ?`
  ).bind(
    session.userKey,
    now,
    session.userKey,
    now - ASSISTANT_WINDOW_SECONDS,
    ASSISTANT_SEARCH_LIMIT,
  ).run();
  const current = await assistantQuota(env, session, now);
  if (Number(inserted?.meta?.changes || 0) !== 1) {
    return authJson({
      ...current,
      allowed: false,
      error: '최근 24시간 검색 한도에 도달했습니다.',
    }, 429, origin);
  }
  return authJson({ ...current, allowed: true }, 200, origin);
}

async function requireAdmin(request, env, origin) {
  if (!(await isAdminSession(request, env))) {
    return authJson({ error: '관리자 권한이 필요합니다.' }, 403, origin);
  }
  return null;
}

async function handleAdminAccessRequests(request, env, url, origin) {
  if (!url.pathname.startsWith('/admin/access-requests')) return null;
  const denied = await requireAdmin(request, env, origin);
  if (denied) return denied;

  if (url.pathname === '/admin/access-requests' && request.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT id, company, department, purpose, email, analytics_consent, status,
              created_at, reviewed_at, review_note,
              CASE WHEN id = (
                SELECT latest.id FROM access_requests AS latest
                WHERE latest.user_key = access_requests.user_key
                ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1
              ) THEN 1 ELSE 0 END AS is_latest
       FROM access_requests
       ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC
       LIMIT 200`
    ).all();
    return authJson({ requests: results || [] }, 200, origin);
  }

  const deleteMatch = url.pathname.match(/^\/admin\/access-requests\/(\d+)$/);
  if (deleteMatch && request.method === 'DELETE') {
    const id = Number(deleteMatch[1]);
    const row = await env.DB.prepare(
      `SELECT request.id, request.user_key, request.status,
              CASE WHEN request.id = (
                SELECT latest.id FROM access_requests AS latest
                WHERE latest.user_key = request.user_key
                ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1
              ) THEN 1 ELSE 0 END AS is_latest,
              control.status AS access_status
       FROM access_requests AS request
       LEFT JOIN access_controls AS control ON control.user_key = request.user_key
       WHERE request.id = ?`
    ).bind(id).first();
    if (!row) return authJson({ error: '삭제할 신청 기록을 찾을 수 없습니다.' }, 404, origin);
    if (Number(row.is_latest) === 1 && row.access_status === 'approved') {
      return authJson({ error: '현재 이용 중인 계정입니다. 권한을 먼저 회수해 주세요.' }, 409, origin);
    }
    await env.DB.prepare('DELETE FROM access_requests WHERE id = ?').bind(id).run();
    return authJson({ ok: true, deleted: id }, 200, origin);
  }

  const match = url.pathname.match(/^\/admin\/access-requests\/(\d+)\/(approve|reject|revoke)$/);
  if (!match || request.method !== 'POST') return null;
  const id = Number(match[1]);
  const action = match[2];
  const row = await env.DB.prepare(
    'SELECT id, email, status FROM access_requests WHERE id = ?'
  ).bind(id).first();
  if (!row) return authJson({ error: '접근 신청을 찾을 수 없습니다.' }, 404, origin);

  try {
    const status = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'revoked';
    const note = action === 'approve' ? '관리자 승인' : action === 'reject' ? '관리자 거절' : '관리자 권한 회수';
    const reviewedAt = Math.floor(Date.now() / 1000);
    await env.DB.batch([
      env.DB.prepare(
        'UPDATE access_requests SET status = ?, reviewed_at = ?, review_note = ? WHERE id = ?'
      ).bind(status, reviewedAt, note, id),
      env.DB.prepare(
        `INSERT INTO access_controls (user_key, status, updated_at)
         SELECT user_key, ?, ? FROM access_requests WHERE id = ?
         ON CONFLICT(user_key) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`
      ).bind(status, reviewedAt, id),
    ]);
    return authJson({ ok: true, status }, 200, origin);
  } catch (error) {
    console.error('access approval failed', error);
    return authJson({ error: error.message || '승인 처리에 실패했습니다.' }, 502, origin);
  }
}

async function handleAccessSummary(request, env, url, origin) {
  if (url.pathname !== '/access-summary' || request.method !== 'GET') return null;
  const result = await env.DB.prepare(
    `SELECT COUNT(*) AS approved FROM access_controls WHERE status = 'approved'`
  ).first();
  return json({ approved: Number(result?.approved || 0), capacity: 50 }, 200, origin);
}

async function handleAdminUsageSummary(request, env, url, origin) {
  if (url.pathname !== '/admin/usage-summary' || request.method !== 'GET') return null;
  const denied = await requireAdmin(request, env, origin);
  if (denied) return denied;

  const requestedDays = Number(url.searchParams.get('days') || 30);
  const days = Math.min(90, Math.max(7, Number.isFinite(requestedDays) ? Math.floor(requestedDays) : 30));
  const now = Math.floor(Date.now() / 1000);
  const since = now - (days * 24 * 60 * 60);
  const sevenDaysAgo = now - (7 * 24 * 60 * 60);
  const thirtyDaysAgo = now - (30 * 24 * 60 * 60);

  const [overview, active, approved, targets, daily] = await Promise.all([
    env.DB.prepare(
      `SELECT COUNT(*) AS events, COUNT(DISTINCT user_key) AS active_users
       FROM usage_events WHERE created_at >= ?`
    ).bind(since).first(),
    env.DB.prepare(
      `SELECT
         COUNT(DISTINCT CASE WHEN created_at >= ? THEN user_key END) AS active_7d,
         COUNT(DISTINCT CASE WHEN created_at >= ? THEN user_key END) AS active_30d
       FROM usage_events`
    ).bind(sevenDaysAgo, thirtyDaysAgo).first(),
    env.DB.prepare(
      `SELECT COUNT(*) AS approved_users FROM access_controls WHERE status = 'approved'`
    ).first(),
    env.DB.prepare(
      `SELECT target, event_name, COUNT(*) AS events, COUNT(DISTINCT user_key) AS users
       FROM usage_events WHERE created_at >= ?
       GROUP BY target, event_name
       ORDER BY events DESC, target ASC
       LIMIT 100`
    ).bind(since).all(),
    env.DB.prepare(
      `SELECT date(created_at, 'unixepoch', '+9 hours') AS day,
              COUNT(*) AS events, COUNT(DISTINCT user_key) AS users
       FROM usage_events WHERE created_at >= ?
       GROUP BY day ORDER BY day ASC`
    ).bind(since).all(),
  ]);

  return authJson({
    days,
    generated_at: now,
    overview: {
      events: Number(overview?.events || 0),
      active_users: Number(overview?.active_users || 0),
      active_7d: Number(active?.active_7d || 0),
      active_30d: Number(active?.active_30d || 0),
      approved_users: Number(approved?.approved_users || 0),
    },
    targets: targets.results || [],
    daily: daily.results || [],
    privacy: {
      pseudonymous: true,
      search_terms_collected: false,
      raw_inputs_collected: false,
      retention_days: 90,
    },
  }, 200, origin);
}

async function handleProtectedData(request, env, url, origin) {
  const match = url.pathname.match(/^\/protected\/data\/([a-z-]+)$/);
  if (!match || request.method !== 'GET') return null;
  const key = match[1];
  if (!PROTECTED_DATA_KEYS.has(key)) return authJson({ error: 'Not found' }, 404, origin);
  const session = await readAuthorizedSession(request, env);
  if (!PUBLIC_DATA_KEYS.has(key) && !PREVIEW_DATA_KEYS.has(key) && !session) {
    return authJson({ error: '인증이 필요합니다.' }, 401, origin);
  }
  if (ADMIN_PROTECTED_DATA_KEYS.has(key) && !session?.admin) {
    return authJson({ error: '이 자료를 볼 권한이 없습니다.' }, 403, origin);
  }
  const object = await env.PROTECTED_DATA.get(`protected/${key}.json`);
  if (!object) return authJson({ error: '보호 자료를 찾을 수 없습니다.' }, 404, origin);
  if (!session && PREVIEW_DATA_KEYS.has(key)) {
    const data = await object.json();
    const all = Array.isArray(data.items) ? data.items : [];
    const items = all.filter((_, index) => index % PREVIEW_EVERY === 0);
    return new Response(JSON.stringify({ ...data, items, preview: { shown: items.length, total: all.length } }), {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', ...corsHeaders(origin) },
    });
  }
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      ...corsHeaders(origin),
    },
  });
}

// 기능성 요약자료 근거 논문: 승인된 회원만 열람. 비로그인은 사이트로 돌려보내 로그인 창을 띄운다.
async function handleProtectedPaper(request, env, url) {
  const match = url.pathname.match(/^\/protected\/papers\/(\d{4}-\d{1,3})\/([a-z0-9-]{1,40}\.pdf)$/);
  if (!match || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
  const session = await readAuthorizedSession(request, env);
  if (!session) {
    return new Response(null, {
      status: 302,
      headers: { 'Location': 'https://www.healtharchive.kr/?paper_login=1#ingredients', 'Cache-Control': 'no-store' },
    });
  }
  const key = `${match[1]}/${match[2]}`;
  const object = request.method === 'HEAD' ? await env.PAPERS.head(key) : await env.PAPERS.get(key);
  if (!object) return new Response('Not found', { status: 404 });
  return new Response(request.method === 'HEAD' ? null : object.body, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Length': String(object.size),
      'Content-Disposition': `inline; filename="${match[1]}-${match[2]}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

// Evidence agent upload route. Reuse the existing protected-update token so
// GitHub Actions can write to the private papers binding without a second R2 key.
async function handleProtectedPaperUpload(request, env, url, origin) {
  const match = url.pathname.match(/^\/admin\/protected\/papers\/(\d{4}-\d{1,3})\/([a-z0-9-]{1,40}\.pdf)$/);
  if (!match) return null;
  if (request.method !== 'PUT') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'PUT' } });
  }
  const authorization = request.headers.get('Authorization') || '';
  const expected = env.PROTECTED_UPDATE_TOKEN ? `Bearer ${env.PROTECTED_UPDATE_TOKEN}` : '';
  if (!expected || !(await secureEqual(authorization, expected))) {
    return authJson({ error: 'Unauthorized' }, 401, origin);
  }

  const payload = await request.arrayBuffer();
  if (payload.byteLength < 5 || payload.byteLength > 30 * 1024 * 1024) {
    return authJson({ error: 'PDF 용량이 허용 범위를 벗어났습니다.' }, 413, origin);
  }
  if (new TextDecoder('ascii').decode(payload.slice(0, 5)) !== '%PDF-') {
    return authJson({ error: '유효한 PDF 파일이 아닙니다.' }, 400, origin);
  }

  const key = `${match[1]}/${match[2]}`;
  await env.PAPERS.put(key, payload, {
    httpMetadata: {
      contentType: 'application/pdf',
      contentDisposition: `inline; filename="${match[1]}-${match[2]}"`,
      cacheControl: 'private, no-store',
    },
  });
  return authJson({ ok: true, key, size: payload.byteLength }, 200, origin);
}

async function handleGuidelineDownload(request, env, url, origin) {
  if (url.pathname !== '/public/guideline-download' || request.method !== 'GET') return null;
  const filename = String(url.searchParams.get('file') || '').trim();
  if (
    !filename
    || filename.length > 180
    || !filename.toLowerCase().endsWith('.pdf')
    || filename.includes('/')
    || filename.includes('\\')
    || filename.includes('..')
  ) {
    return new Response('Invalid file', { status: 400 });
  }
  const object = await env.PRIVATE_DATA.get(`laws/guidelines/${filename}`);
  if (!object) return new Response('Not found', { status: 404 });
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Length': String(object.size),
      'Content-Disposition': `attachment; filename="guideline.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders(origin),
    },
  });
}

async function handleMarketReport(request, env, url, origin) {
  const match = url.pathname.match(/^\/market-reports\/(202[1-5])\.pdf$/);
  if (!match || (request.method !== 'GET' && request.method !== 'HEAD')) return null;

  const year = match[1];
  const key = `market-reports/${year}.pdf`;
  const object = request.method === 'HEAD'
    ? await env.PRIVATE_DATA.head(key)
    : await env.PRIVATE_DATA.get(key);
  if (!object) return new Response('Not found', { status: 404 });

  const headers = new Headers({
    'Content-Type': 'application/pdf',
    'Content-Length': String(object.size),
    'Content-Disposition': `inline; filename="MFDS_production_${year}.pdf"`,
    'Cache-Control': 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
    ...corsHeaders(origin),
  });
  if (object.httpEtag) headers.set('ETag', object.httpEtag);
  return new Response(request.method === 'HEAD' ? null : object.body, { headers });
}

function zipDosTime(date) {
  const value = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = Math.max(1980, value.getUTCFullYear());
  return {
    date: ((year - 1980) << 9) | ((value.getUTCMonth() + 1) << 5) | value.getUTCDate(),
    time: (value.getUTCHours() << 11) | (value.getUTCMinutes() << 5) | Math.floor(value.getUTCSeconds() / 2),
  };
}

function createZipLocalHeader(entry, nameBytes, stamp) {
  const output = new Uint8Array(30 + nameBytes.length);
  const view = new DataView(output.buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 0x0800, true);
  view.setUint16(8, 0, true);
  view.setUint16(10, stamp.time, true);
  view.setUint16(12, stamp.date, true);
  view.setUint32(14, entry.crc32, true);
  view.setUint32(18, entry.size, true);
  view.setUint32(22, entry.size, true);
  view.setUint16(26, nameBytes.length, true);
  view.setUint16(28, 0, true);
  output.set(nameBytes, 30);
  return output;
}

function createZipCentralHeader(entry, nameBytes, stamp, offset) {
  const output = new Uint8Array(46 + nameBytes.length);
  const view = new DataView(output.buffer);
  view.setUint32(0, 0x02014b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 20, true);
  view.setUint16(8, 0x0800, true);
  view.setUint16(10, 0, true);
  view.setUint16(12, stamp.time, true);
  view.setUint16(14, stamp.date, true);
  view.setUint32(16, entry.crc32, true);
  view.setUint32(20, entry.size, true);
  view.setUint32(24, entry.size, true);
  view.setUint16(28, nameBytes.length, true);
  view.setUint16(30, 0, true);
  view.setUint16(32, 0, true);
  view.setUint16(34, 0, true);
  view.setUint16(36, 0, true);
  view.setUint32(38, 0, true);
  view.setUint32(42, offset, true);
  output.set(nameBytes, 46);
  return output;
}

function createZipEnd(entryCount, centralSize, centralOffset) {
  const output = new Uint8Array(22);
  const view = new DataView(output.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(4, 0, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, entryCount, true);
  view.setUint16(10, entryCount, true);
  view.setUint32(12, centralSize, true);
  view.setUint32(16, centralOffset, true);
  view.setUint16(20, 0, true);
  return output;
}

async function handleGuidelineBundle(request, env, url) {
  if (url.pathname !== '/public/guideline-bundle' || request.method !== 'GET') return null;
  const ids = [...new Set(String(url.searchParams.get('ids') || '').split(',').filter(Boolean).map(Number))];
  if (!ids.length || ids.length > GUIDELINE_ARCHIVE_FILES.length || ids.some(id => !Number.isInteger(id) || id < 0 || id >= GUIDELINE_ARCHIVE_FILES.length)) {
    return new Response('Invalid selection', { status: 400 });
  }
  const entries = ids.map(id => {
    const [name, size, crc32] = GUIDELINE_ARCHIVE_FILES[id];
    return { name, size, crc32 };
  });
  const objects = await Promise.all(entries.map(entry => env.PRIVATE_DATA.head(`laws/guidelines/${entry.name}`)));
  if (objects.some((object, index) => !object || object.size !== entries[index].size)) {
    return new Response('Guideline file metadata changed', { status: 409 });
  }

  const encoder = new TextEncoder();
  const stamp = zipDosTime(new Date());
  let localOffset = 0;
  const prepared = entries.map(entry => {
    const nameBytes = encoder.encode(entry.name);
    const localHeader = createZipLocalHeader(entry, nameBytes, stamp);
    const centralHeader = createZipCentralHeader(entry, nameBytes, stamp, localOffset);
    localOffset += localHeader.length + entry.size;
    return { entry, localHeader, centralHeader };
  });
  const centralOffset = localOffset;
  const centralSize = prepared.reduce((sum, item) => sum + item.centralHeader.length, 0);
  const endHeader = createZipEnd(prepared.length, centralSize, centralOffset);
  const contentLength = centralOffset + centralSize + endHeader.length;
  let entryIndex = 0;
  let centralIndex = 0;
  let currentReader = null;
  let localHeaderWritten = false;
  let endWritten = false;
  const body = new ReadableStream({
    async pull(controller) {
      try {
        while (entryIndex < prepared.length) {
          const item = prepared[entryIndex];
          if (!localHeaderWritten) {
            controller.enqueue(item.localHeader);
            localHeaderWritten = true;
            return;
          }
          if (!currentReader) {
            const object = await env.PRIVATE_DATA.get(`laws/guidelines/${item.entry.name}`);
            currentReader = object.body.getReader();
          }
          const { done, value } = await currentReader.read();
          if (!done) {
            controller.enqueue(value);
            return;
          }
          currentReader = null;
          localHeaderWritten = false;
          entryIndex += 1;
        }
        if (centralIndex < prepared.length) {
          controller.enqueue(prepared[centralIndex].centralHeader);
          centralIndex += 1;
          return;
        }
        if (!endWritten) {
          controller.enqueue(endHeader);
          endWritten = true;
          return;
        }
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
    cancel() {
      if (currentReader) return currentReader.cancel();
      return undefined;
    },
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Length': String(contentLength),
      'Content-Disposition': `attachment; filename="HealthArchive_guidelines_${prepared.length}.zip"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function handleProtectedUpdate(request, env, url, origin) {
  const match = url.pathname.match(/^\/admin\/protected\/([a-z-]+)$/);
  if (!match || !['GET', 'PUT'].includes(request.method)) return null;
  const key = match[1];
  if (!PROTECTED_DATA_KEYS.has(key)) return authJson({ error: 'Not found' }, 404, origin);
  const authorization = request.headers.get('Authorization') || '';
  const expected = env.PROTECTED_UPDATE_TOKEN ? `Bearer ${env.PROTECTED_UPDATE_TOKEN}` : '';
  if (!expected || !(await secureEqual(authorization, expected))) {
    return authJson({ error: 'Unauthorized' }, 401, origin);
  }
  if (request.method === 'GET') {
    const object = await env.PROTECTED_DATA.get(`protected/${key}.json`);
    if (!object) return authJson({ error: 'Not found' }, 404, origin);
    return new Response(object.body, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
  const payload = await request.text();
  try {
    JSON.parse(payload);
  } catch (error) {
    return authJson({ error: '유효한 JSON이 아닙니다.' }, 400, origin);
  }
  if (payload.length > 8 * 1024 * 1024) return authJson({ error: '자료가 너무 큽니다.' }, 413, origin);
  await env.PROTECTED_DATA.put(`protected/${key}.json`, payload, {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  });
  return authJson({ ok: true }, 200, origin);
}

async function handleMinutesPdfUpload(request, env, url, origin) {
  const match = url.pathname.match(/^\/admin\/protected\/minutes-pdf\/([^/]+)$/);
  if (!match) return null;
  if (request.method !== 'PUT') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'PUT' } });
  }
  const authorization = request.headers.get('Authorization') || '';
  const expected = env.PROTECTED_UPDATE_TOKEN ? `Bearer ${env.PROTECTED_UPDATE_TOKEN}` : '';
  if (!expected || !(await secureEqual(authorization, expected))) {
    return authJson({ error: 'Unauthorized' }, 401, origin);
  }

  let filename = '';
  try {
    filename = decodeURIComponent(match[1]);
  } catch (error) {
    return authJson({ error: '잘못된 파일명입니다.' }, 400, origin);
  }
  if (!/^제\d+차\.pdf$/.test(filename)) {
    return authJson({ error: '허용되지 않은 파일명입니다.' }, 400, origin);
  }

  const payload = await request.arrayBuffer();
  if (payload.byteLength < 5 || payload.byteLength > 25 * 1024 * 1024) {
    return authJson({ error: 'PDF 용량이 허용 범위를 벗어났습니다.' }, 413, origin);
  }
  const signature = new TextDecoder('ascii').decode(payload.slice(0, 5));
  if (signature !== '%PDF-') {
    return authJson({ error: '유효한 PDF 파일이 아닙니다.' }, 400, origin);
  }

  await env.PRIVATE_DATA.put(`minutes-pdfs/${filename}`, payload, {
    httpMetadata: {
      contentType: 'application/pdf',
      contentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
      cacheControl: 'public, max-age=86400',
    },
  });
  return authJson({ ok: true, filename, size: payload.byteLength }, 200, origin);
}

async function serveMobileSite(request, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', {
      status: 405,
      headers: { Allow: 'GET, HEAD' },
    });
  }

  const target = new URL(url.toString());
  target.protocol = 'https:';
  target.hostname = 'www.healtharchive.kr';
  if (target.pathname === '/' || target.pathname === '/index.html') {
    target.pathname = '/mobile-lite.html';
  }

  const upstream = await fetch(new Request(target.toString(), request));
  const headers = new Headers(upstream.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';

    if (url.hostname === 'm.healtharchive.kr') {
      return serveMobileSite(request, url);
    }

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
      const response = json({ service: 'HealthArchive API', status: 'ok' }, 200, origin);
      response.headers.set('Cache-Control', 'no-store');
      return response;
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders(origin) });
    }

    const guidelineDownloadResponse = await handleGuidelineDownload(request, env, url, origin);
    if (guidelineDownloadResponse) return guidelineDownloadResponse;

    const marketReportResponse = await handleMarketReport(request, env, url, origin);
    if (marketReportResponse) return marketReportResponse;

    if (url.pathname.startsWith('/auth/')) {
      const authResponse = await handleAuth(request, env, url, origin);
      if (authResponse) return authResponse;
    }

    if (url.pathname === '/admin/notify') {
      const notifyResponse = await handleAdminNotify(request, env, origin);
      if (notifyResponse) return notifyResponse;
    }

    if (url.pathname === '/access-requests') {
      const accessRequestResponse = await handleAccessRequest(request, env, origin);
      if (accessRequestResponse) return accessRequestResponse;
    }

    if (url.pathname === '/access-summary') {
      const accessSummaryResponse = await handleAccessSummary(request, env, url, origin);
      if (accessSummaryResponse) return accessSummaryResponse;
    }

    if (url.pathname === '/usage-events') {
      const usageResponse = await handleUsageEvent(request, env, origin);
      if (usageResponse) return usageResponse;
    }

    if (url.pathname === '/visitors') {
      const visitorResponse = await handleVisitorCount(request, env, origin);
      if (visitorResponse) return visitorResponse;
    }

    if (url.pathname.startsWith('/assistant/quota')) {
      const assistantQuotaResponse = await handleAssistantQuota(request, env, url, origin);
      if (assistantQuotaResponse) return assistantQuotaResponse;
    }

    if (url.pathname.startsWith('/admin/access-requests')) {
      const adminAccessResponse = await handleAdminAccessRequests(request, env, url, origin);
      if (adminAccessResponse) return adminAccessResponse;
    }

    if (url.pathname === '/admin/usage-summary') {
      const adminUsageResponse = await handleAdminUsageSummary(request, env, url, origin);
      if (adminUsageResponse) return adminUsageResponse;
    }

    if (url.pathname.startsWith('/admin/protected/papers/')) {
      const paperUploadResponse = await handleProtectedPaperUpload(request, env, url, origin);
      if (paperUploadResponse) return paperUploadResponse;
    }
    if (url.pathname.startsWith('/protected/papers/')) {
      const paperResponse = await handleProtectedPaper(request, env, url);
      if (paperResponse) return paperResponse;
    }
    if (url.pathname.startsWith('/protected/data/')) {
      const protectedResponse = await handleProtectedData(request, env, url, origin);
      if (protectedResponse) return protectedResponse;
    }

    if (url.pathname.startsWith('/admin/protected/minutes-pdf/')) {
      const minutesPdfResponse = await handleMinutesPdfUpload(request, env, url, origin);
      if (minutesPdfResponse) return minutesPdfResponse;
    }

    if (url.pathname.startsWith('/admin/protected/')) {
      const updateResponse = await handleProtectedUpdate(request, env, url, origin);
      if (updateResponse) return updateResponse;
    }

    const cutoff = Math.floor(Date.now() / 1000) - RETENTION_SECONDS;
    await env.DB.prepare('DELETE FROM posts WHERE created_at < ?').bind(cutoff).run();

    if (url.pathname === '/posts' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT id, text, created_at FROM posts ORDER BY created_at DESC LIMIT 200'
      ).all();
      return json(results, 200, origin);
    }

    if (url.pathname === '/posts' && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch (e) {
        return json({ error: '잘못된 요청입니다.' }, 400, origin);
      }
      const text = String(body.text || '').trim();
      if (!text) return json({ error: '내용을 입력해주세요.' }, 400, origin);
      if (text.length > MAX_LEN) return json({ error: `최대 ${MAX_LEN}자까지 입력 가능합니다.` }, 400, origin);

      const token = randomToken();
      const now = Math.floor(Date.now() / 1000);
      const { meta } = await env.DB.prepare(
        'INSERT INTO posts (text, delete_token, created_at) VALUES (?, ?, ?)'
      ).bind(text, token, now).run();

      return json({ id: meta.last_row_id, deleteToken: token }, 200, origin);
    }

    const deleteMatch = url.pathname.match(/^\/posts\/(\d+)$/);
    if (deleteMatch && request.method === 'DELETE') {
      const id = Number(deleteMatch[1]);
      let body;
      try {
        body = await request.json();
      } catch (e) {
        return json({ error: '잘못된 요청입니다.' }, 400, origin);
      }
      const token = String(body.token || '');
      const isAdmin = env.ADMIN_PASSCODE && token === env.ADMIN_PASSCODE;

      const row = await env.DB.prepare('SELECT delete_token FROM posts WHERE id = ?').bind(id).first();
      if (!row) return json({ error: '게시물을 찾을 수 없습니다.' }, 404, origin);

      if (!isAdmin && token !== row.delete_token) {
        return json({ error: '삭제 권한이 없습니다.' }, 403, origin);
      }

      await env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(id).run();
      return json({ ok: true }, 200, origin);
    }

    return json({ error: 'Not found' }, 404, origin);
  },
};

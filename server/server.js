'use strict';

// 테니스장 예약 서버
// - 입주민 확인(POST /api/verify)을 서버에서 처리하고 세션 토큰을 발급
// - 예약 데이터(코트, 날짜, 시간)를 SQLite에 저장해 여러 사용자가 공유
// - 동/호는 저장하거나 기록하지 않음
// - 외부 패키지 없이 Node.js 22.5+ 내장 node:sqlite 사용

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.resolve(__dirname, '..');
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');

const ALLOWED_COMPLEXES = ['독립문극동아파트']; // 공백 제거 후 비교
const COURTS = [1, 2, 3, 4];
const FIRST_HOUR = 6;   // 예약 시작 가능 시각 (06:00)
const LAST_HOUR = 21;   // 마지막 시작 시각 (21:00-22:00)
const SESSION_MS = 12 * 60 * 60 * 1000;
const VERIFY_WINDOW_MS = 10 * 60 * 1000;
const VERIFY_MAX_PER_WINDOW = 20;
const MAX_BODY_BYTES = 10 * 1024;

// ---------- DB ----------
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    court INTEGER NOT NULL,
    date TEXT NOT NULL,
    time TEXT NOT NULL,
    owner_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (court, date, time)
  );
`);

const q = {
  insertSession: db.prepare('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)'),
  findSession: db.prepare('SELECT expires_at FROM sessions WHERE token_hash = ?'),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
  purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
  listBookings: db.prepare(
    'SELECT id, court, date, time, owner_hash FROM bookings WHERE date >= ? ORDER BY date, time, court'
  ),
  insertBooking: db.prepare(
    'INSERT INTO bookings (court, date, time, owner_hash, created_at) VALUES (?, ?, ?, ?, ?)'
  ),
  deleteOwnBooking: db.prepare('DELETE FROM bookings WHERE id = ? AND owner_hash = ?'),
};

// ---------- 유틸 ----------
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const normalize = (s) => String(s).replace(/\s+/g, '');
const isDigits = (s) => /^\d{1,4}$/.test(s);

function localToday() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (e) {
        reject(Object.assign(new Error('bad json'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// 로그인(세션) 확인: 성공 시 소유자 해시를 돌려줌
function authenticate(req) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+([A-Za-z0-9_-]{20,})$/);
  if (!match) return null;
  const hash = sha256(match[1]);
  const row = q.findSession.get(hash);
  if (!row || row.expires_at <= Date.now()) return null;
  return hash;
}

// 간단한 IP별 요청 제한 (입주민 확인 무차별 시도 방지)
const verifyHits = new Map();
function isRateLimited(ip) {
  const now = Date.now();
  const recent = (verifyHits.get(ip) || []).filter((t) => now - t < VERIFY_WINDOW_MS);
  recent.push(now);
  verifyHits.set(ip, recent);
  return recent.length > VERIFY_MAX_PER_WINDOW;
}

// ---------- API ----------
async function handleApi(req, res, pathname) {
  // 입주민 확인
  if (req.method === 'POST' && pathname === '/api/verify') {
    if (isRateLimited(req.socket.remoteAddress)) {
      return sendJson(res, 429, { error: '잠시 후 다시 시도해 주세요.' });
    }
    const body = await readJson(req);
    const complex = normalize(body.complex || '');
    const dong = String(body.dong || '').trim();
    const ho = String(body.ho || '').trim();

    if (!complex || !dong || !ho) {
      return sendJson(res, 400, { error: '단지명, 동, 호를 모두 입력해 주세요.' });
    }
    if (!isDigits(dong) || !isDigits(ho)) {
      return sendJson(res, 400, { error: '동과 호는 숫자로 입력해 주세요.' });
    }
    if (!ALLOWED_COMPLEXES.includes(complex)) {
      return sendJson(res, 403, { error: '이 단지의 입주민만 이용할 수 있습니다.' });
    }

    // 동/호는 여기서 버리고 저장하지 않음. 토큰만 발급.
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + SESSION_MS;
    q.purgeSessions.run(Date.now());
    q.insertSession.run(sha256(token), expiresAt);
    return sendJson(res, 200, { token, expiresAt });
  }

  // 로그아웃
  if (req.method === 'POST' && pathname === '/api/logout') {
    const owner = authenticate(req);
    if (owner) q.deleteSession.run(owner);
    return sendJson(res, 200, { ok: true });
  }

  // 이하 인증 필요
  const owner = authenticate(req);
  if (!owner) {
    return sendJson(res, 401, { error: '입주민 확인이 필요합니다.' });
  }

  // 예약 목록 (오늘 이후)
  if (req.method === 'GET' && pathname === '/api/bookings') {
    const rows = q.listBookings.all(localToday());
    const bookings = rows.map((r) => ({
      id: r.id,
      court: r.court,
      date: r.date,
      time: r.time,
      mine: r.owner_hash === owner,
    }));
    return sendJson(res, 200, { bookings });
  }

  // 예약 생성
  if (req.method === 'POST' && pathname === '/api/bookings') {
    const body = await readJson(req);
    const court = Number(body.court);
    const date = String(body.date || '');
    const time = String(body.time || '');

    if (!COURTS.includes(court)) {
      return sendJson(res, 400, { error: '코트를 다시 선택해 주세요.' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < localToday()) {
      return sendJson(res, 400, { error: '오늘 이후 날짜를 선택해 주세요.' });
    }
    const hourMatch = time.match(/^(\d{2}):00$/);
    const hour = hourMatch ? Number(hourMatch[1]) : -1;
    if (hour < FIRST_HOUR || hour > LAST_HOUR) {
      return sendJson(res, 400, { error: '예약 가능한 시간을 선택해 주세요.' });
    }

    try {
      const result = q.insertBooking.run(court, date, time, owner, Date.now());
      return sendJson(res, 201, { id: Number(result.lastInsertRowid) });
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) {
        return sendJson(res, 409, { error: '이미 예약된 시간입니다.' });
      }
      throw e;
    }
  }

  // 예약 취소 (본인 예약만)
  const cancel = pathname.match(/^\/api\/bookings\/(\d+)$/);
  if (req.method === 'DELETE' && cancel) {
    const result = q.deleteOwnBooking.run(Number(cancel[1]), owner);
    if (result.changes === 0) {
      return sendJson(res, 404, { error: '취소할 수 없는 예약입니다.' });
    }
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { error: 'Not found' });
}

// ---------- 정적 파일 (resident-check, tennis-booking 폴더만 제공) ----------
const STATIC_DIRS = ['/resident-check/', '/tennis-booking/'];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

function serveStatic(res, pathname) {
  let p = pathname === '/' ? '/resident-check/index.html' : pathname;
  if (pathname.endsWith('/')) p = pathname + 'index.html';

  const allowed = STATIC_DIRS.some((dir) => p.startsWith(dir));
  const ext = path.extname(p);
  const filePath = path.join(ROOT, p);

  if (!allowed || !MIME[ext] || !filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[ext] });
    res.end(data);
  });
}

// ---------- 서버 ----------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);

    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, pathname);
    }
    if (req.method !== 'GET') {
      res.writeHead(405);
      return res.end();
    }
    return serveStatic(res, pathname);
  } catch (err) {
    if (err.status) {
      return sendJson(res, err.status, { error: err.status === 413 ? '요청이 너무 큽니다.' : '잘못된 요청입니다.' });
    }
    console.error('server error:', err.message); // 개인정보가 담기지 않도록 메시지만 기록
    return sendJson(res, 500, { error: '서버 오류가 발생했습니다.' });
  }
});

server.listen(PORT, () => {
  console.log(`테니스장 예약 서버 실행 중: http://localhost:${PORT}`);
});

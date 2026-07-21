#!/usr/bin/env node
/*
 * 내리숲 AI 질문 연구소 — 서버 프록시 (방식 A)
 * ---------------------------------------------------------------
 * 키를 브라우저로 절대 보내지 않는 안전한 배포 방식입니다.
 *   - GEMINI_API_KEY 는 .env 에 두고 "서버 사이드에만" 보관됩니다.
 *   - 브라우저는 같은 출처의 /api/gemini 만 호출하고, 서버가 키를 붙여
 *     Google Gemini 로 대신 요청합니다. 키는 네트워크 응답/소스 어디에도
 *     노출되지 않습니다.
 *
 * 원본 HTML 파일은 절대 수정하지 않습니다. 서빙 시점에 메모리에서
 * 아래 두 줄만 재작성합니다 (라이선스·크레딧·integrityGuard 등은 불변):
 *   1) callGemini 의 호출 URL  →  "/api/gemini" (키 없음, 같은 출처)
 *   2) 클라이언트 키 변수      →  더미 센티넬 "proxy"
 *      (실제 키가 아니라, 기존 오프라인-폴백 분기만 통과시키는 표식.
 *       URL 에 실리지 않으므로 Google 로 전송되지 않습니다.)
 *
 * 사용법:
 *   cp .env.example .env      # GEMINI_API_KEY 입력 (서버에만 보관)
 *   node proxy.js             # http://localhost:8000
 *   PORT=3000 node proxy.js   # 포트 변경
 *
 * .env 에 키가 없으면 /api/gemini 가 실패를 반환하고, 앱은 자동으로
 * 규칙 기반 오프라인 폴백으로 동작합니다.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SOURCE_FILE = process.env.SOURCE_FILE || 'AI질문연구소ver3_보급용_.html';
const SOURCE_PATH = path.join(ROOT, SOURCE_FILE);
const PORT = parseInt(process.env.PORT || '8000', 10);
const MAX_BODY = 256 * 1024; // 요청 본문 상한(256KB)
const GEMINI_HOST = 'https://generativelanguage.googleapis.com';

/* ---- .env 파서 (외부 의존성 없음) ---- */
function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  const env = {};
  if (!fs.existsSync(envPath)) return env;
  for (let line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    env[key] = val;
  }
  return env;
}

const ENV = loadEnv();
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || ENV.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || ENV.GEMINI_MODEL || 'gemini-2.5-flash-lite';

/* ---- 원본 HTML 을 읽어 프록시용으로 재작성 (원본 파일은 변경 안 함) ---- */
function renderHtml() {
  const html = fs.readFileSync(SOURCE_PATH, 'utf8');

  const urlRe = /const url = `https:\/\/generativelanguage\.googleapis\.com[^`]*`;/;
  const keyRe = /const GEMINI_API_KEY = "[^"]*";/;
  if (!urlRe.test(html)) throw new Error('원본에서 callGemini 호출 URL 을 찾지 못했습니다.');
  if (!keyRe.test(html)) throw new Error('원본에서 GEMINI_API_KEY 선언을 찾지 못했습니다.');

  return html
    .replace(urlRe, 'const url = "/api/gemini";')
    .replace(keyRe, 'const GEMINI_API_KEY = "proxy";');
}

/* ---- 요청 본문 수집 ---- */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('본문이 너무 큽니다.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/* ---- /api/gemini : 서버가 키를 붙여 Gemini 로 대신 호출 ---- */
async function handleGemini(req, res) {
  if (!GEMINI_API_KEY) {
    res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'server_api_key_missing' }));
    return;
  }
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'invalid_request_body' }));
    return;
  }
  // 클라이언트가 보낸 값 중 안전한 필드만 전달 (모델은 서버가 결정)
  const forward = {
    contents: payload.contents,
    systemInstruction: payload.systemInstruction,
  };
  if (payload.generationConfig) forward.generationConfig = payload.generationConfig;

  const url = `${GEMINI_HOST}/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
  try {
    const upstream = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(forward),
    });
    const text = await upstream.text();
    // Gemini 응답 JSON 을 그대로 통과 (키는 응답에 포함되지 않음)
    res.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(text);
  } catch (e) {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'upstream_failed' }));
  }
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

  if (req.method === 'POST' && urlPath === '/api/gemini') {
    handleGemini(req, res);
    return;
  }
  if (req.method === 'GET' && (urlPath === '/' || urlPath === '/index.html' || urlPath === '/' + SOURCE_FILE)) {
    try {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(renderHtml());
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('서버 오류: ' + e.message);
    }
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

server.listen(PORT, () => {
  console.log('🌲 내리숲 AI 질문 연구소 (방식 A: 서버 프록시)');
  console.log(`   → http://localhost:${PORT}`);
  console.log(`   → API 키: ${GEMINI_API_KEY ? '서버에 보관됨 (브라우저 미노출)' : '없음 (.env 미설정 → 오프라인 폴백)'}`);
  console.log(`   → 모델: ${GEMINI_MODEL}`);
  console.log('   키는 서버 사이드에만 있으며, 브라우저는 /api/gemini 만 호출합니다.');
});

#!/usr/bin/env node
/*
 * 내리숲 AI 질문 연구소 — 서브 시점 API 키 주입 서버 (방식 B)
 * ---------------------------------------------------------------
 * 원본 HTML 파일은 절대 수정하지 않습니다. 이 스크립트가 서빙(또는 build)
 * 시점에 .env 의 GEMINI_API_KEY 값을 "메모리에서" 주입합니다.
 *   - 키는 소스코드/깃/디스크에 남지 않습니다 (dev 서버 모드).
 *   - .env 에 키가 없으면 빈 문자열이 주입되어 자동으로 오프라인 폴백 동작.
 *
 * ⚠️ 방식 B의 한계: 브라우저로 전달된 결과물에는 키가 포함되므로
 *   (개발자도구 Network/소스 보기로 확인 가능) 반드시 무료 등급 키만,
 *   학급 내부 용도로만 사용하세요. 공개 인터넷 배포에는 서버 프록시(방식 A)가
 *   필요합니다.
 *
 * 사용법:
 *   node serve.js            # http://localhost:8000 로 개발 서버 실행(키 메모리 주입)
 *   node serve.js build      # dist/index.html 로 키가 주입된 정적 파일 생성
 *   PORT=3000 node serve.js  # 포트 변경
 *
 * 라이선스 주석·크레딧·integrityGuard 등 원본 코드는 이 스크립트가
 * 건드리지 않습니다. 오직 `const GEMINI_API_KEY = "...";` 한 줄만 치환합니다.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SOURCE_FILE = process.env.SOURCE_FILE || 'AI질문연구소ver3_보급용_.html';
const SOURCE_PATH = path.join(ROOT, SOURCE_FILE);
const PORT = parseInt(process.env.PORT || '8000', 10);

/* ---- .env 파서 (외부 의존성 없음) ---- */
function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  const env = {};
  if (!fs.existsSync(envPath)) return env;
  const text = fs.readFileSync(envPath, 'utf8');
  for (let line of text.split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    // 양쪽 따옴표 제거
    if ((val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
  return env;
}

/* ---- JS 문자열 컨텍스트 안전 이스케이프 ---- */
function jsEscape(s) {
  return String(s)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/</g, '\\x3C'); // </script> 조기 종료 방지
}

/* ---- 원본 HTML 을 읽어 키만 주입 (원본 파일은 변경하지 않음) ---- */
function renderHtml() {
  const env = loadEnv();
  const key = process.env.GEMINI_API_KEY || env.GEMINI_API_KEY || '';
  const html = fs.readFileSync(SOURCE_PATH, 'utf8');

  const re = /const GEMINI_API_KEY = "[^"]*";/;
  if (!re.test(html)) {
    throw new Error('원본에서 GEMINI_API_KEY 선언을 찾지 못했습니다. SOURCE_FILE 을 확인하세요.');
  }
  const injected = html.replace(re, `const GEMINI_API_KEY = "${jsEscape(key)}";`);
  return { injected, hasKey: !!key };
}

/* ---- build 모드: dist/index.html 생성 (정적 호스팅용) ---- */
if (process.argv[2] === 'build') {
  const { injected, hasKey } = renderHtml();
  const distDir = path.join(ROOT, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), injected, 'utf8');
  console.log(`✅ dist/index.html 생성 완료 (키 주입: ${hasKey ? '있음' : '없음 → 오프라인 폴백'})`);
  console.log('⚠️  dist/ 결과물에는 키가 포함됩니다. .gitignore 에 의해 커밋되지 않습니다.');
  process.exit(0);
}

/* ---- dev 서버 모드: 요청마다 메모리에서 주입 (키가 디스크에 안 남음) ---- */
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/' || urlPath === '/index.html' || urlPath === '/' + SOURCE_FILE) {
    try {
      const { injected } = renderHtml();
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      res.end(injected);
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
  const { hasKey } = renderHtml();
  console.log(`🌲 내리숲 AI 질문 연구소 (방식 B: 서브 시점 주입)`);
  console.log(`   → http://localhost:${PORT}`);
  console.log(`   → API 키: ${hasKey ? '주입됨 (실시간 AI 분석 가능)' : '없음 (.env 미설정 → 오프라인 폴백)'}`);
  console.log(`   원본 파일은 수정되지 않으며, 키는 메모리에서만 주입됩니다.`);
});

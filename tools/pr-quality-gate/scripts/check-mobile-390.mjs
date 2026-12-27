#!/usr/bin/env node
// 390px 手機版基礎驗收：無橫向捲動、CSP 0 違規。無瀏覽器環境時跳過。
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve, extname, normalize } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { loadContext, Report } from './lib.mjs';

const { root, args, config } = loadContext();
const cfg = config.mobile;
const rep = new Report('390px 手機版基礎驗收');

async function loadPlaywright() {
  const req = createRequire(pathToFileURL(join(root, 'package.json')));
  for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
    try { return await import(name); } catch {}
    try { const p = req.resolve(name); return await import(pathToFileURL(p).href); } catch {}
  }
  return null;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' };

function serve(dir) {
  const server = createServer((rq, rs) => {
    let path = decodeURIComponent(new URL(rq.url, 'http://x').pathname);
    let file = normalize(join(dir, path));
    if (!file.startsWith(dir)) { rs.writeHead(403); rs.end(); return; }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) { rs.writeHead(404); rs.end('not found'); return; }
    rs.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
    rs.end(readFileSync(file));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

const pw = await loadPlaywright();
if (!pw || !pw.chromium) { rep.skip('此環境未安裝 Playwright，略過手機版驗收'); rep.finish(); }

let browser;
try {
  browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
} catch (e) {
  try { browser = await pw.chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] }); }
  catch { rep.skip(`無法啟動 Chromium（${String(e.message).split('\n')[0]}），略過手機版驗收`); rep.finish(); }
}

let server = null;
let baseUrl = typeof args.url === 'string' ? args.url : process.env.QG_MOBILE_URL;
if (!baseUrl) {
  const dir = resolve(root, cfg.publicDir || '.');
  if (!existsSync(join(dir, 'index.html'))) {
    await browser.close();
    rep.skip(`${dir} 沒有 index.html，略過手機版驗收（可在設定 mobile.publicDir 指定）`);
    rep.finish();
  }
  server = await serve(dir);
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}

const width = cfg.width || 390;
for (const pagePath of cfg.pages || ['/']) {
  const context = await browser.newContext({ viewport: { width, height: cfg.height || 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const violations = [];
  await page.addInitScript(() => {
    window.__qgCsp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__qgCsp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) violations.push(m.text().slice(0, 200)); });
  const url = baseUrl.replace(/\/$/, '') + (pagePath.startsWith('/') ? pagePath : '/' + pagePath);
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    await page.waitForTimeout(800);
  } catch (e) {
    rep.add('error', `${pagePath} 無法載入：${String(e.message).split('\n')[0]}`);
    await context.close();
    continue;
  }
  const info = await page.evaluate(() => ({
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0),
    csp: window.__qgCsp || [],
  }));
  violations.push(...info.csp);
  if (info.scrollWidth > width) rep.add('error', `${pagePath} 在 ${width}px 出現橫向捲動（內容寬 ${info.scrollWidth}px）`);
  else console.log(`  ${pagePath}：無橫向捲動（內容寬 ${info.scrollWidth}px）`);
  const uniq = [...new Set(violations)];
  if (uniq.length) for (const v of uniq) rep.add('error', `${pagePath} CSP 違規：${v}`);
  else console.log(`  ${pagePath}：CSP 0 違規`);
  await context.close();
}
await browser.close();
if (server) server.close();
rep.finish();

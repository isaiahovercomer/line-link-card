#!/usr/bin/env node
// 安全標頭與快取檢核：檢查 Cloudflare Pages 的 _headers。
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadContext, listFiles, Report } from './lib.mjs';

const { root, config } = loadContext();
const cfg = config.headers;
const rep = new Report('安全標頭與快取檢核');

const found = cfg.candidates.find((c) => existsSync(join(root, c)));
if (!found) {
  // 以 meta 設定 CSP 的情況
  const htmls = listFiles(root).filter((f) => /\.html?$/i.test(f));
  const meta = htmls.some((f) => /<meta[^>]+http-equiv=["']?Content-Security-Policy/i.test(readFileSync(join(root, f), 'utf8')));
  if (meta) rep.add('warning', '找不到 _headers，但 HTML 以 <meta> 設定了 CSP；其餘安全標頭無法由 meta 設定，建議補上 _headers');
  else if (cfg.missingFile !== 'off') rep.add(cfg.missingFile === 'error' ? 'error' : 'warning', `找不到 _headers（已尋找：${cfg.candidates.join('、')}）`);
  rep.finish();
}

// 解析 _headers：不縮排的行是路徑或萬用規則，縮排的行是標頭；# 為註解；「! 標頭」表示移除。
const rules = [];
let current = null;
readFileSync(join(root, found), 'utf8').split(/\r?\n/).forEach((line, i) => {
  if (!line.trim() || line.trim().startsWith('#')) return;
  if (!/^\s/.test(line)) { current = { path: line.trim(), headers: new Map(), removed: new Set(), line: i + 1 }; rules.push(current); return; }
  if (!current) return;
  let t = line.trim();
  if (t.startsWith('!')) { current.removed.add(t.slice(1).trim().toLowerCase()); return; }
  const idx = t.indexOf(':');
  if (idx === -1) return;
  const k = t.slice(0, idx).trim().toLowerCase();
  const v = t.slice(idx + 1).trim();
  current.headers.set(k, current.headers.has(k) ? current.headers.get(k) + ', ' + v : v);
});

const catchAll = rules.filter((r) => r.path === '/*' || r.path === '/');
const scope = catchAll.length ? catchAll : rules;
const effective = new Map();
for (const r of scope) for (const [k, v] of r.headers) if (!effective.has(k)) effective.set(k, v);
for (const r of scope) for (const k of r.removed) effective.delete(k);
// 若全站規則沒有，但其他路徑有，視為部分覆蓋，降為提示。
const anywhere = new Set(rules.flatMap((r) => [...r.headers.keys()]));

console.log(`  檢查檔案：${found}（${rules.length} 條規則）`);
for (const [name, sev] of Object.entries(cfg.required)) {
  if (sev === 'off') continue;
  const key = name.toLowerCase();
  if (effective.has(key)) continue;
  const partial = anywhere.has(key);
  rep.add(sev === 'error' && !partial ? 'error' : 'warning', `${found} 缺少 ${name}${partial ? '（只在部分路徑設定）' : ''}`, found);
}

const csp = effective.get('content-security-policy');
if (csp) {
  const directives = new Map();
  for (const d of csp.split(';').map((s) => s.trim()).filter(Boolean)) {
    const [n, ...vals] = d.split(/\s+/);
    directives.set(n.toLowerCase(), vals);
  }
  const scriptSrc = directives.get('script-src') || directives.get('default-src') || [];
  const defaultSrc = directives.get('default-src') || [];
  if ([...directives.values()].some((v) => v.includes("'unsafe-eval'"))) rep.add('error', `${found} 的 CSP 含有 'unsafe-eval'`, found);
  if (scriptSrc.includes('*')) rep.add('error', `${found} 的 CSP 允許任意來源的指令碼（script-src 或 default-src 為 *）`, found);
  if (defaultSrc.includes('*') && !directives.has('script-src')) rep.add('error', `${found} 的 CSP default-src 為 *`, found);
  if (!directives.has('default-src') && !directives.has('script-src')) rep.add('warning', `${found} 的 CSP 未限制 default-src 或 script-src`, found);
  const obj = directives.get('object-src');
  if (!(obj && obj.includes("'none'")) && !(defaultSrc.includes("'none'"))) rep.add('warning', `${found} 的 CSP 建議加上 object-src 'none'`, found);
  if (!directives.has('frame-ancestors') && !effective.has('x-frame-options')) rep.add('warning', `${found} 建議設定 frame-ancestors 或 X-Frame-Options`, found);
}
const xfo = effective.get('x-frame-options');
if (xfo && !/^(deny|sameorigin)$/i.test(xfo.trim())) rep.add('error', `${found} 的 X-Frame-Options 值「${xfo}」無效，應為 DENY 或 SAMEORIGIN`, found);
const xcto = effective.get('x-content-type-options');
if (xcto && xcto.trim().toLowerCase() !== 'nosniff') rep.add('warning', `${found} 的 X-Content-Type-Options 應為 nosniff`, found);

for (const r of rules) {
  const acao = r.headers.get('access-control-allow-origin');
  const acac = r.headers.get('access-control-allow-credentials');
  if (acao && acao.trim() === '*' && acac && acac.trim().toLowerCase() === 'true') rep.add('error', `${found}:${r.line} 同時設定 Access-Control-Allow-Origin: * 與 Allow-Credentials: true`, found);
  const cc = r.headers.get('cache-control');
  if (cc && /\.html?$/.test(r.path) && /max-age=(\d+)/.test(cc) && Number(cc.match(/max-age=(\d+)/)[1]) > 3600 && !/no-cache|no-store/.test(cc)) {
    rep.add('warning', `${found}:${r.line} HTML 頁面快取時間過長（${cc}），更新後可能仍看到舊畫面`, found);
  }
}
rep.finish();

#!/usr/bin/env node
// 阻擋誤傳的暫存檔、環境檔、金鑰檔與大型私密媒體檔。
import { statSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { loadContext, listFiles, matchesAny, git, Report } from './lib.mjs';

const { root, args, config } = loadContext();
const cfg = config.forbidden;
const rep = new Report('機密與誤傳檔案防線');
const files = listFiles(root);

// 大型媒體檔只阻擋「這次 PR 新增或修改」的檔案；repo 既有的大型媒體只提醒，避免無關的 PR 被擋。
const base = typeof args.base === 'string' ? args.base : process.env.QG_BASE_SHA;
let changed = null;
if (!args.all && base && !/^0+$/.test(base)) {
  const diff = git(root, 'diff', '--name-only', '--diff-filter=ACMR', '-z', `${base}...HEAD`);
  if (diff !== null) changed = new Set(diff.split('\0').filter(Boolean));
}
let legacyMedia = 0;

for (const f of files) {
  if (matchesAny(f, cfg.allowPaths)) continue;
  const parts = f.split('/');
  const name = basename(f);
  const lower = name.toLowerCase();
  let reason = null;
  if (parts.includes('.wrangler')) reason = 'Wrangler 本機暫存目錄 .wrangler/ 不應提交';
  else if ((lower === '.env' || lower.startsWith('.env.')) && lower !== '.env.example') reason = '環境變數檔可能含有金鑰';
  else if (/\.(pem|key|p12|pfx)$/.test(lower)) reason = '金鑰或憑證檔不應提交';
  else if (lower === 'id_rsa' || lower === 'id_ed25519' || lower.startsWith('id_rsa.')) reason = 'SSH 私鑰不應提交';
  else if (cfg.mediaExtensions.includes(extname(lower))) {
    let size = 0;
    try { size = statSync(join(root, f)).size; } catch { continue; }
    if (size > cfg.mediaMaxBytes) {
      const msg = `大型媒體檔 ${(size / 1024 / 1024).toFixed(2)} MB 超過 ${(cfg.mediaMaxBytes / 1024 / 1024).toFixed(2)} MB`;
      if (!changed || !changed.has(f)) { legacyMedia++; rep.add('warning', `${f}：${msg}（既有檔案或未指定 PR 基準，只提醒；PR 中新增的大型媒體檔會被阻擋）`, f); continue; }
      reason = msg;
    }
  }
  if (reason) rep.add('error', `${f}：${reason}`, f);
}
console.log(`  已檢查 ${files.length} 個被追蹤檔案`);
rep.finish();

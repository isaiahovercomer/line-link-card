#!/usr/bin/env node
// 台灣福音書房用字檢核。
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { loadContext, targetFiles, matchesAny, Report } from './lib.mjs';

const { root, args, config } = loadContext();
const cfg = config.bookroom;
const rep = new Report('台灣福音書房用字檢核');
const rules = (cfg.rules || []).filter((r) => r.enabled !== false && r.severity !== 'off');

// 將不需檢查的區段以空白取代，保留行號與欄位。
function blank(text, re) {
  return text.replace(re, (m) => m.replace(/[^\n]/g, ' '));
}

function stripForExt(text, ext) {
  if (ext === '.md' || ext === '.markdown') {
    text = blank(text, /```[\s\S]*?```/g);
    text = blank(text, /~~~[\s\S]*?~~~/g);
    text = blank(text, /`[^`\n]*`/g);
    text = blank(text, /<!--[\s\S]*?-->/g);
  } else if (ext === '.html' || ext === '.htm') {
    text = blank(text, /<!--[\s\S]*?-->/g);
    if (cfg.skipScriptAndStyle) {
      text = blank(text, /<script\b[^>]*>[\s\S]*?<\/script>/gi);
      text = blank(text, /<style\b[^>]*>[\s\S]*?<\/style>/gi);
    }
  }
  return text;
}

const files = targetFiles(root, args).filter((f) => cfg.extensions.includes(extname(f).toLowerCase()) && !matchesAny(f, cfg.allowPaths));
let checked = 0;
for (const f of files) {
  const p = join(root, f);
  if (!existsSync(p) || !statSync(p).isFile()) continue;
  checked++;
  const raw = readFileSync(p, 'utf8');
  const lines = raw.split('\n');
  const text = stripForExt(raw, extname(f).toLowerCase());
  const scanLines = text.split('\n');
  scanLines.forEach((line, idx) => {
    if (cfg.ignoreMarker && lines[idx].includes(cfg.ignoreMarker)) return;
    let masked = line;
    for (const w of cfg.allowWords || []) {
      if (w) masked = masked.split(w).join(' '.repeat(w.length));
    }
    for (const rule of rules) {
      let col = masked.indexOf(rule.from);
      while (col !== -1) {
        rep.add(rule.severity === 'warning' ? 'warning' : 'error', `${f}:${idx + 1}:${col + 1} 用了「${rule.from}」，請改為「${rule.to}」`, f);
        col = masked.indexOf(rule.from, col + rule.from.length);
      }
    }
  });
}
console.log(`  已檢查 ${checked} 個文字檔`);
rep.finish();

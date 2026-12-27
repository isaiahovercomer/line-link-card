#!/usr/bin/env node
// 靜態資源體積預算檢核。
import { statSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { loadContext, listFiles, matchesAny, Report } from './lib.mjs';

const { root, config } = loadContext();
const cfg = config.assets;
const rep = new Report('靜態資源體積預算檢核');
const sev = cfg.severity === 'error' ? 'error' : 'warning';
const skip = ['node_modules/**', '.git/**', ...(cfg.ignorePaths || [])];
let checked = 0;
if (cfg.severity !== 'off') {
  for (const f of listFiles(root)) {
    const budget = cfg.budgets[extname(f).toLowerCase()];
    if (!budget || matchesAny(f, skip)) continue;
    const p = join(root, f);
    if (!existsSync(p)) continue;
    checked++;
    const size = statSync(p).size;
    if (size > budget) rep.add(sev, `${f}：${(size / 1024).toFixed(1)} KB 超過預算 ${(budget / 1024).toFixed(0)} KB`, f);
  }
}
console.log(`  已檢查 ${checked} 個靜態資源`);
rep.finish();

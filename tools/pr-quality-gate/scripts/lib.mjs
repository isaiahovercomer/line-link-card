// 共用工具：設定讀取、git 檔案清單、glob 比對與結果輸出。
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

export const CONFIG_NAME = '.pr-quality-gate.json';

export const DEFAULTS = {
  forbidden: {
    mediaMaxBytes: 5 * 1024 * 1024,
    mediaExtensions: ['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.mp4', '.mov', '.mkv', '.avi', '.webm', '.ttf', '.otf', '.woff', '.woff2'],
    allowPaths: [],
  },
  bookroom: {
    extensions: ['.md', '.markdown', '.txt', '.html', '.htm', '.json'],
    skipScriptAndStyle: true,
    rules: [
      { id: 'li', from: '裡', to: '裏', severity: 'error' },
      { id: 'jiezhe', from: '藉着', to: '藉著', severity: 'error' },
      { id: 'shenme', from: '什麼', to: '甚麼', severity: 'error' },
    ],
    allowPaths: [],
    allowWords: [],
    ignoreMarker: 'bookroom-ignore',
  },
  headers: {
    candidates: ['_headers', 'public/_headers', 'web/_headers', 'dist/_headers', 'app/_headers'],
    required: {
      'Content-Security-Policy': 'error',
      'X-Content-Type-Options': 'warning',
      'X-Frame-Options': 'warning',
      'Referrer-Policy': 'warning',
    },
    missingFile: 'warning',
  },
  assets: {
    severity: 'warning',
    budgets: {
      '.js': 300 * 1024,
      '.mjs': 300 * 1024,
      '.css': 100 * 1024,
      '.png': 500 * 1024,
      '.jpg': 500 * 1024,
      '.jpeg': 500 * 1024,
      '.bmp': 500 * 1024,
      '.gif': 500 * 1024,
      '.webp': 300 * 1024,
      '.avif': 300 * 1024,
      '.ttf': 1024 * 1024,
      '.otf': 1024 * 1024,
      '.woff': 1024 * 1024,
      '.woff2': 512 * 1024,
    },
    ignorePaths: [],
  },
  mobile: {
    publicDir: '.',
    pages: ['/'],
    width: 390,
    height: 844,
  },
};

function merge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && !Array.isArray(base[k])
      ? merge(base[k], v)
      : v;
  }
  return out;
}

export function parseArgs(argv = process.argv.slice(2)) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { args[key] = next; i++; }
      else args[key] = true;
    } else args._.push(a);
  }
  return args;
}

export function loadContext(args = parseArgs()) {
  const root = resolve(args.root || process.env.QG_ROOT || '.');
  const configPath = args.config ? resolve(args.config) : join(root, CONFIG_NAME);
  let user = {};
  if (existsSync(configPath)) {
    try { user = JSON.parse(readFileSync(configPath, 'utf8')); }
    catch (e) { console.error(`設定檔無法解析：${configPath}（${e.message}）`); process.exit(2); }
  }
  return { root, args, config: merge(DEFAULTS, user), configPath };
}

export function git(root, ...a) {
  const r = spawnSync('git', ['-C', root, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}

export function listFiles(root) {
  const out = git(root, 'ls-files', '-z');
  if (out !== null) return out.split('\0').filter(Boolean);
  return [];
}

// 取得要檢查的檔案：--files 指定 > --all 全部 > --base 變更檔 > 全部。
export function targetFiles(root, args) {
  if (typeof args.files === 'string') return args.files.split(',').map((s) => s.trim()).filter(Boolean);
  const base = typeof args.base === 'string' ? args.base : process.env.QG_BASE_SHA;
  if (!args.all && base && !/^0+$/.test(base)) {
    const out = git(root, 'diff', '--name-only', '--diff-filter=ACMR', '-z', `${base}...HEAD`);
    if (out !== null) return out.split('\0').filter(Boolean);
    console.log(`提示：無法比對基準 ${base}，改為檢查全部檔案。`);
  }
  return listFiles(root);
}

export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++; }
      else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

export function matchesAny(path, globs = []) {
  return globs.some((g) => globToRegExp(g).test(path) || globToRegExp('**/' + g).test(path));
}

export class Report {
  constructor(title) { this.title = title; this.errors = 0; this.warnings = 0; console.log(`▶ ${title}`); }
  add(severity, message, file) {
    const gh = process.env.GITHUB_ACTIONS === 'true';
    if (severity === 'error') {
      this.errors++;
      console.log(`  ✖ ${message}`);
      if (gh) console.log(`::error ${file ? `file=${file}` : ''}::${message}`);
    } else {
      this.warnings++;
      console.log(`  ⚠ ${message}`);
      if (gh) console.log(`::warning ${file ? `file=${file}` : ''}::${message}`);
    }
  }
  skip(message) { console.log(`  ↷ 跳過：${message}`); }
  finish() {
    if (this.errors) { console.log(`✖ ${this.title}：${this.errors} 項需修正、${this.warnings} 項警告`); process.exit(1); }
    console.log(`✔ ${this.title}：通過（${this.warnings} 項警告）`);
    process.exit(0);
  }
}

/**
 * LINE網頁圖卡分享建立平台 — Google Apps Script 後端
 * 獨立的 Apps Script 專案：第一次執行 setup() 會自動建立試算表「LINE網頁圖卡」（記在指令碼屬性 SHEET_ID）。
 * 更新程式後執行一次 setup() 補齊欄位，再部署新版本。
 */

/** 建立工作表並補齊標題列；更新程式後再執行一次也安全（第一次會要求雲端硬碟與連外權限） */
function setup() {
  const ss = book();
  Object.keys(HEADERS).forEach(name => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    const h = HEADERS[name];
    sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  const first = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
  if (first && first.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(first);
  sessionSheet();
  imageFolder();
  Logger.log('試算表：' + ss.getUrl());
  UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true }); // 先取得連外權限（讀取網頁資訊用）
}

/** 資料用的試算表：第一次自動建立 */
function book() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('SHEET_ID');
  if (!id) { id = SpreadsheetApp.create('LINE網頁圖卡').getId(); props.setProperty('SHEET_ID', id); }
  return SpreadsheetApp.openById(id);
}

const CONFIG = {
  CHANNEL_ID: '2012412693', // LINE Developers → LINE Login channel → Basic settings
  IMAGE_FOLDER: 'LINE 網頁圖卡圖片', // 上傳的圖片存在雲端硬碟的這個資料夾
};

const SH = { CARDS: '圖卡', PUBLISHERS: '發布者' };

const HEADERS = {
  '圖卡': ['圖卡代碼', '標題', '網址', '說明', '圖片網址', '按鈕文字', '安裝按鈕', '色調', '網站圖示', '建立者', '建立時間', '發送次數', '最後發送', '外部瀏覽器', '活動資訊'],
  '發布者': ['LINE userId', '名稱', '備註'],
};

// 「圖卡」工作表的欄位位置（從 0 開始）
const C = { ID: 0, TITLE: 1, URL: 2, DESC: 3, IMAGE: 4, BUTTON: 5, INSTALL: 6, THEME: 7, ICON: 8, CREATOR: 9, CREATED: 10, SENT: 11, LAST: 12, EXTERNAL: 13, INFO: 14 };

function doGet() {
  return json({ ok: true, msg: '網頁圖卡平台運作中' });
}

function doPost(e) {
  let out;
  try {
    const reqAt = Date.now();
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (req.action === 'card') {
      const c = getCard(req.cardId);
      out = { ok: true, card: c ? publicCard(c) : null };
    } else {
      const user = req.session && req.action !== 'session' ? userFromSession(req.session, reqAt) : verifyIdToken(req.idToken, reqAt);
      switch (req.action) {
        case 'session':      out = { ok: true, ...createSession(user), ...bootData(user) }; break;
        case 'boot':         out = { ok: true, ...bootData(user) }; break;
        case 'logout':       deleteSession(req.session); out = { ok: true }; break;
        case 'me':           out = { ok: true, userId: user.userId, displayName: user.displayName, isAdmin: isPublisher(user.userId) }; break;
        case 'fetchMeta':    out = { ok: true, meta: fetchMeta(req.url) }; break;
        case 'uploadImage':  out = { ok: true, url: uploadImage(user, req.data, req.mime) }; break;
        case 'screenshot':   out = { ok: true, url: pageShot(user, req.url) }; break;
        case 'rehostImage':  out = { ok: true, ...rehostImage(user, req.src) }; break;
        case 'createCard':   out = { ok: true, card: createCard(user, req.card || {}) }; break;
        case 'updateCard':   out = { ok: true, card: updateCard(user, req.cardId, req.card || {}) }; break;
        case 'markSent':     out = { ok: true, card: markSent(user, req.cardId) }; break;
        case 'listCards':    out = { ok: true, cards: listCards(user) }; break;
        case 'deleteCards':  out = { ok: true, removed: deleteCards(user, req.cardIds || []) }; break;
        case 'myData':       out = { ok: true, ...myData(user) }; break;
        case 'deleteMyData': out = { ok: true, ...deleteMyData(user) }; break;
        default: throw new Error('未知的動作');
      }
    }
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return json(out);
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- 平台通行證：登入一次，60 天內不用再登入 ---------- */
const SESSION_SHEET = '登入';
const SESSION_DAYS = 60;
const DELETED_PROP_PREFIX = 'DELETED_AT:';
const OWNER_PREFIX = 'owner:';

function deletedAtKey(userId) {
  return DELETED_PROP_PREFIX + String(userId || '');
}

function getDeletedAt(userId) {
  if (!userId) return 0;
  const raw = PropertiesService.getScriptProperties().getProperty(deletedAtKey(userId));
  const ts = Number(raw);
  return Number.isFinite(ts) && ts > 0 ? ts : 0;
}

function recordDeletedAt(userId, nowMs) {
  const props = PropertiesService.getScriptProperties();
  const key = deletedAtKey(userId);
  const prev = Number(props.getProperty(key)) || 0;
  const ts = Math.max(nowMs || Date.now(), prev + 1);
  props.setProperty(key, String(ts));
  return ts;
}

function sessionSheet() {
  const ss = book();
  let sh = ss.getSheetByName(SESSION_SHEET);
  if (!sh) {
    sh = ss.insertSheet(SESSION_SHEET);
    sh.appendRow(['通行證', 'LINE userId', 'LINE名稱', '到期', '建立']);
    sh.setFrozenRows(1);
    sh.hideSheet();
  }
  return sh;
}

function findActiveSessionRow(token, userId, now) {
  if (!token) return null;
  const data = sessionSheet().getDataRange().getValues();
  const checkNow = now || new Date();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) !== String(token)) continue;
    if (userId && String(data[i][1]) !== String(userId)) continue;
    if (!(data[i][3] instanceof Date) || data[i][3] <= checkNow) continue;
    return {
      userId: String(data[i][1]),
      displayName: String(data[i][2]),
      expiresAt: data[i][3].getTime(),
      createdAt: data[i][4] instanceof Date ? data[i][4].getTime() : 0,
    };
  }
  return null;
}

/** 檢查此請求是否已被較晚發生的 deleteMyData 墓碑作廢 */
function assertNotDeleted(user) {
  if (!user || !user.userId) throw new Error('缺少登入資訊，請在 LINE 中重新開啟');
  const deletedAt = getDeletedAt(user.userId);
  if (!deletedAt) return;
  if (!user.reqAt || user.reqAt <= deletedAt) throw new Error('帳號資料已刪除，此操作已取消');
  if (user.authType === 'session' || user.sessionToken) {
    if (!user.sessionCreatedAt || user.sessionCreatedAt <= deletedAt) throw new Error('帳號資料已刪除，請重新登入');
  } else {
    if (!user.tokenIssuedAt || user.tokenIssuedAt <= deletedAt) throw new Error('帳號資料已刪除，請重新登入');
  }
}

/** 在 LockService 內重新確認刪除墓碑與登入通行證仍然有效 */
function assertAuthActive(user) {
  assertNotDeleted(user);
  if (user.authType === 'session' || user.sessionToken) {
    const row = findActiveSessionRow(user.sessionToken, user.userId, new Date());
    const deletedAt = getDeletedAt(user.userId);
    if (!row) {
      if (deletedAt && (!user.sessionCreatedAt || user.sessionCreatedAt <= deletedAt)) {
        throw new Error('帳號資料已刪除，請重新登入');
      }
      throw new Error('SESSION_EXPIRED');
    }
    if (deletedAt && (!row.createdAt || row.createdAt <= deletedAt)) {
      throw new Error('帳號資料已刪除，請重新登入');
    }
  }
}

function createSession(user) {
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  let exp;
  withLock(() => {
    assertAuthActive(user);
    const deletedAt = getDeletedAt(user.userId);
    const now = new Date(Math.max(Date.now(), deletedAt ? deletedAt + 1 : 0));
    exp = new Date(now.getTime() + SESSION_DAYS * 864e5);
    const sh = sessionSheet();
    const data = sh.getDataRange().getValues();
    for (let i = data.length - 1; i >= 1; i--) if (data[i][3] instanceof Date && data[i][3] < now) sh.deleteRow(i + 1);
    sh.appendRow([token, sheetText(user.userId), sheetText(user.displayName), exp, now]);
  });
  return { token, expires: exp.getTime() };
}

function userFromSession(token, reqAt) {
  const now = new Date();
  const row = findActiveSessionRow(token, '', now);
  if (!row) throw new Error('SESSION_EXPIRED');
  const user = {
    userId: row.userId,
    displayName: row.displayName,
    authType: 'session',
    sessionToken: String(token),
    sessionCreatedAt: row.createdAt,
    reqAt: reqAt || now.getTime(),
  };
  assertNotDeleted(user);
  return user;
}

function deleteSession(token) {
  if (!token) return;
  CacheService.getScriptCache().remove('S:' + String(token).slice(0, 200));
  withLock(() => {
    const sh = sessionSheet(), data = sh.getDataRange().getValues();
    for (let i = data.length - 1; i >= 1; i--) if (data[i][0] === token) sh.deleteRow(i + 1);
  });
}

/** 向 LINE 驗證 ID token，防止有人偽造身分 */
function verifyIdToken(idToken, reqAt) {
  if (!idToken) throw new Error('缺少登入資訊，請在 LINE 中重新開啟');
  const res = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'post',
    payload: { id_token: idToken, client_id: CONFIG.CHANNEL_ID },
    muteHttpExceptions: true,
  });
  const d = JSON.parse(res.getContentText());
  if (res.getResponseCode() !== 200) {
    const m = d.error_description || '驗證失敗';
    throw new Error(/expired/i.test(m) ? 'TOKEN_EXPIRED' : 'LINE 身分驗證失敗：' + m);
  }
  const iat = Number(d.iat);
  const user = {
    userId: d.sub,
    displayName: d.name || '',
    authType: 'idToken',
    tokenIssuedAt: Number.isFinite(iat) && iat > 0 ? iat * 1000 : 0,
    reqAt: reqAt || Date.now(),
  };
  assertNotDeleted(user);
  return user;
}

/** 平台開啟要的資料一次給：身分＋圖卡列表 */
function bootData(user) {
  return { me: { userId: user.userId, displayName: user.displayName, isAdmin: isPublisher(user.userId) }, cards: listCards(user) };
}

/* ---------- 工具 ---------- */
function sheet(name) { return book().getSheetByName(name); }
function rows(name) { const v = sheet(name).getDataRange().getValues(); v.shift(); return v; }
function tz() { return Session.getScriptTimeZone(); }
function isTrue(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
function fmt(d, pattern) { return Utilities.formatDate(d, tz(), pattern || 'yyyy/MM/dd HH:mm'); }
function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return fn(); } finally { lock.releaseLock(); }
}
function isPublisher(uid) {
  const cache = CacheService.getScriptCache();
  let ids = cache.get('PUBLISHERS');
  if (ids === null) { ids = rows(SH.PUBLISHERS).map(r => String(r[0]).trim()).filter(Boolean).join(','); cache.put('PUBLISHERS', ids, 600); }
  return ids.split(',').indexOf(uid) >= 0;
}
function creatorOf(row) { const m = /\((U[0-9a-f]+)\)\s*$/.exec(String(row[C.CREATOR] || '')); return m ? m[1] : ''; }
function requireOwnerRow(user, row) {
  if (isPublisher(user.userId)) return;
  if (creatorOf(row) !== user.userId) throw new Error('只有圖卡建立者可以管理這張圖卡');
}
function requireOwner(user, id) {
  requireOwnerRow(user, findCardRow(id).row);
}

/* ---------- 讀取網頁資訊（標題、說明、預覽圖、網站圖示） ---------- */
function cleanUrl(u) {
  u = String(u || '').trim();
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u.replace(/^\/+/, '');
  if (!/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(u) || /\s/.test(u)) throw new Error('網址格式不對，請貼完整的網址');
  return u.slice(0, 900);
}

function decodeEntities(s) {
  return String(s || '').replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, k) => {
    const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    if (map[k.toLowerCase()]) return map[k.toLowerCase()];
    const n = k[1] === 'x' || k[1] === 'X' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return isNaN(n) ? m : String.fromCodePoint(n);
  }).replace(/\s+/g, ' ').trim();
}

/** 把相對網址換成完整網址 */
function absUrl(href, base) {
  href = decodeEntities(href);
  if (!href) return '';
  if (/^https?:\/\//i.test(href)) return href;
  if (/^\/\//.test(href)) return 'https:' + href;
  const m = /^(https?:\/\/[^/?#]+)([^?#]*)/i.exec(base);
  if (!m) return '';
  if (href.charAt(0) === '/') return m[1] + href;
  const dir = m[2].replace(/[^/]*$/, '') || '/';
  const parts = (dir + href).split('/'), out = [];
  parts.forEach(p => { if (p === '..') out.pop(); else if (p !== '.') out.push(p); });
  return m[1] + out.join('/');
}

function fetchMeta(url) {
  url = cleanUrl(url);
  const cache = CacheService.getScriptCache(), key = 'M:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, url));
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const meta = fetchMetaLive(url);
  try { cache.put(key, JSON.stringify(meta), 3600); } catch (e) {}
  return meta;
}

function fetchMetaLive(url) {
  let res;
  try {
    res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, validateHttpsCertificates: true,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LineLinkCard/1.0; +https://github.com/isaiahovercomer)', 'Accept-Language': 'zh-TW,zh;q=0.9' } });
  } catch (e) {
    throw new Error('讀不到這個網頁，請確認網址；也可以直接自己填標題和說明');
  }
  const code = res.getResponseCode();
  if (code >= 400) throw new Error('網頁回應錯誤（' + code + '），可以直接自己填標題和說明');
  const type = String(res.getHeaders()['Content-Type'] || res.getHeaders()['content-type'] || '');
  if (type && !/html/i.test(type)) return { url, title: '', desc: '', image: /^image\//i.test(type) && /^https:/i.test(url) ? url : '', icon: '', pwa: false };
  let html = res.getContentText('UTF-8');
  const cs = /<meta[^>]+charset=["']?([\w-]+)/i.exec(html.slice(0, 3000));
  if (cs && !/utf-?8/i.test(cs[1])) { try { html = res.getContentText(cs[1]); } catch (e) {} }
  const head = (/<head[\s\S]*?<\/head>/i.exec(html) || [html.slice(0, 200000)])[0];

  const tags = head.match(/<(meta|link)\b[^>]*>/gi) || [];
  const attr = (tag, name) => { const m = new RegExp('\\b' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag); if (!m) return ''; return m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : (m[4] || ''); };
  const meta = key => { const t = tags.find(t => /^<meta/i.test(t) && [attr(t, 'property'), attr(t, 'name')].some(v => v.toLowerCase() === key)); return t ? decodeEntities(attr(t, 'content')) : ''; };
  const links = rel => tags.filter(t => /^<link/i.test(t) && attr(t, 'rel').toLowerCase().split(/\s+/).includes(rel));

  const titleTag = decodeEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head) || [])[1]);
  let image = absUrl(meta('og:image') || meta('og:image:url') || meta('twitter:image') || meta('twitter:image:src'), url);
  if (!/^https:/i.test(image)) image = ''; // LINE 圖卡只能用 https 圖片
  const iconTag = links('apple-touch-icon')[0] || links('icon').sort((a, b) => (parseInt(attr(b, 'sizes')) || 0) - (parseInt(attr(a, 'sizes')) || 0))[0];
  let icon = iconTag ? absUrl(attr(iconTag, 'href'), url) : '';
  if (!/^https:/i.test(icon) || /\.ico(\?|$)/i.test(icon)) icon = '';
  // 網頁內容裡的圖片：沒有預覽圖時給使用者挑
  const images = [];
  const addImg = u => { u = absUrl(u, url); if (/^https?:\/\//i.test(u) && !/\.(svg|gif|ico)(\?|#|$)/i.test(u) && !/(sprite|pixel|spacer|blank|loading|placeholder|1x1)/i.test(u) && images.indexOf(u) < 0) images.push(u); };
  if (image) images.push(image);
  links('image_src').forEach(t => addImg(attr(t, 'href')));
  const body = html.slice(head.length, head.length + 400000);
  (body.match(/<img\b[^>]*>/gi) || []).some(t => {
    const w = parseInt(attr(t, 'width')) || 0, h = parseInt(attr(t, 'height')) || 0;
    if ((w && w < 150) || (h && h < 100)) return false;
    const src = attr(t, 'data-src') || attr(t, 'data-original') || attr(t, 'data-lazy-src') || attr(t, 'src') || (attr(t, 'srcset').split(',')[0] || '').trim().split(/\s+/)[0];
    if (src && !/^data:/i.test(src)) addImg(src);
    return images.length >= 8;
  });
  return {
    url,
    images,
    title: (meta('og:title') || meta('twitter:title') || titleTag).slice(0, 80),
    desc: (meta('og:description') || meta('description') || meta('twitter:description')).slice(0, 200),
    image,
    icon,
    pwa: links('manifest').length > 0,
  };
}

/* ---------- 網頁截圖與轉存圖片（存到雲端硬碟，LINE 圖卡才讀得到） ---------- */
function saveImage(user, blob, prefix) {
  assertNotDeleted(user);
  const ext = /png/.test(blob.getContentType()) ? '.png' : '.jpg';
  blob.setName(prefix + '-' + fmt(new Date(), 'yyyyMMdd-HHmmss') + ext);
  const file = imageFolder().createFile(blob);
  try {
    return withLock(() => {
      assertAuthActive(user);
      file.setDescription(OWNER_PREFIX + user.userId);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      return 'https://lh3.googleusercontent.com/d/' + file.getId();
    });
  } catch (err) {
    try { file.setTrashed(true); } catch (e) {}
    throw err;
  }
}

/** 產生網頁截圖（1200×628，剛好是圖卡比例） */
function pageShot(user, url) {
  assertNotDeleted(user);
  url = cleanUrl(url);
  let res;
  try {
    res = UrlFetchApp.fetch('https://image.thum.io/get/width/1200/crop/628/noanimate/' + url, { muteHttpExceptions: true, followRedirects: true });
  } catch (e) { throw new Error('網頁截圖失敗，請稍後再試或自己上傳圖片'); }
  const type = String(res.getHeaders()['Content-Type'] || res.getHeaders()['content-type'] || '');
  if (res.getResponseCode() !== 200 || !/^image\/(png|jpeg)/i.test(type)) throw new Error('網頁截圖失敗，請稍後再試或自己上傳圖片');
  return saveImage(user, res.getBlob(), 'shot');
}

/** 轉存網頁裡的圖片；JPEG／PNG 直接存，其他格式回傳給瀏覽器轉檔 */
function rehostImage(user, src) {
  assertNotDeleted(user);
  src = String(src || '').trim();
  if (!/^https?:\/\/\S+$/i.test(src)) throw new Error('圖片網址不對');
  let res;
  try { res = UrlFetchApp.fetch(src, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LineLinkCard/1.0)' } }); }
  catch (e) { throw new Error('讀不到這張圖片，請換一張'); }
  const type = String(res.getHeaders()['Content-Type'] || res.getHeaders()['content-type'] || '').toLowerCase();
  if (res.getResponseCode() !== 200 || !/^image\//.test(type)) throw new Error('讀不到這張圖片，請換一張');
  const blob = res.getBlob();
  if (blob.getBytes().length > 5000000) throw new Error('圖片太大，請換一張');
  if (/^image\/(png|jpe?g)/.test(type)) return { url: saveImage(user, blob, 'page') };
  withLock(() => assertAuthActive(user));
  return { data: Utilities.base64Encode(blob.getBytes()), mime: type.split(';')[0] };
}

/* ---------- 圖片上傳 ---------- */
function imageFolder() {
  const it = DriveApp.getFoldersByName(CONFIG.IMAGE_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(CONFIG.IMAGE_FOLDER);
}

function uploadImage(user, data, mime) {
  assertNotDeleted(user);
  mime = /^image\/(jpeg|png)$/.test(mime) ? mime : 'image/jpeg';
  const b64 = String(data || '').replace(/^data:[^,]+,/, '');
  if (!b64) throw new Error('沒有收到圖片');
  if (b64.length > 7000000) throw new Error('圖片太大，請換一張小一點的');
  return saveImage(user, Utilities.newBlob(Utilities.base64Decode(b64), mime), 'card');
}

/* ---------- 圖卡 ---------- */
const THEMES = ['classic', 'feast', 'prayer', 'gospel', 'youth', 'kids', 'study', 'service'];

function parseInfo(v) { try { const o = JSON.parse(String(v || '') || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } }
function rowToCard(r) {
  const extra = parseInfo(r[C.INFO]);
  const ratio = extra.ratio === '1:1' ? '1:1' : '1.91:1';
  delete extra.ratio;
  return {
    info: extra, ratio,
    id: String(r[C.ID]), title: String(r[C.TITLE]), url: String(r[C.URL]), desc: String(r[C.DESC] || ''),
    image: String(r[C.IMAGE] || ''), button: String(r[C.BUTTON] || '') || '開啟網頁',
    install: r[C.INSTALL] === '' ? true : isTrue(r[C.INSTALL]),
    external: r[C.EXTERNAL] === '' ? true : isTrue(r[C.EXTERNAL]),
    theme: THEMES.includes(String(r[C.THEME])) ? String(r[C.THEME]) : 'classic',
    icon: String(r[C.ICON] || ''),
    creator: String(r[C.CREATOR] || '').replace(/\s*\(U[0-9a-f]+\)\s*$/, ''),
    created: r[C.CREATED] instanceof Date ? fmt(r[C.CREATED], 'yyyy/M/d HH:mm') : String(r[C.CREATED] || ''),
    sent: Number(r[C.SENT]) || 0,
    last: r[C.LAST] instanceof Date ? fmt(r[C.LAST], 'yyyy/M/d HH:mm') : String(r[C.LAST] || ''),
  };
}
/** 給轉傳頁用：不帶建立者 */
function publicCard(c) { const o = Object.assign({}, c); delete o.creator; return o; }

// 保持外部文字為純文字，避免試算表解讀成公式。
function sheetText(value) {
  return typeof value === 'string' && /^[=+@-]/.test(value) ? "'" + value : value;
}

function cleanCard(c) {
  const httpsOrEmpty = v => { v = String(v || '').trim(); return /^https:\/\/\S+$/i.test(v) ? v.slice(0, 1500) : ''; };
  const title = String(c.title || '').trim().slice(0, 80);
  if (!title) throw new Error('請填標題');
  return {
    title, url: String(c.url || '').trim() ? cleanUrl(c.url) : '', desc: String(c.desc || '').trim().slice(0, 300),
    image: httpsOrEmpty(c.image), button: String(c.button || '').trim().slice(0, 20) || '開啟網頁',
    install: c.install !== false, external: c.external !== false,
    theme: THEMES.includes(c.theme) ? c.theme : 'classic', icon: httpsOrEmpty(c.icon),
    info: cleanInfo(c.info, c.ratio),
  };
}

/** 活動資訊：主題、時間、地點、費用、對象、聯絡人（都選填），加上圖片比例；存成 JSON */
function cleanInfo(info, ratio) {
  info = info || {};
  const lim = { org: 30, topic: 60, slogan: 40, place: 80, fee: 40, target: 40, contact: 60, closing: 40 };
  const o = {};
  Object.keys(lim).forEach(k => { const v = String(info[k] || '').trim().slice(0, lim[k]); if (v) o[k] = v; });
  ['start', 'end'].forEach(k => { const v = String(info[k] || ''); if (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v)) o[k] = v; });
  if (ratio === '1:1') o.ratio = '1:1';
  return JSON.stringify(o);
}
function ensureInfoHeader() {
  const cell = sheet(SH.CARDS).getRange(1, C.INFO + 1);
  if (!cell.getValue()) cell.setValue('活動資訊').setFontWeight('bold');
}

function getCard(id) {
  const r = rows(SH.CARDS).find(r => String(r[C.ID]) === String(id));
  return r ? rowToCard(r) : null;
}

function findCardRow(id) {
  const data = sheet(SH.CARDS).getDataRange().getValues();
  for (let i = 1; i < data.length; i++) if (String(data[i][C.ID]) === String(id)) return { index: i + 1, row: data[i] };
  throw new Error('找不到這張圖卡，可能已經被刪除');
}

function createCard(user, input) {
  const c = cleanCard(input);
  const id = 'L' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
  const row = [];
  row[C.ID] = id; row[C.TITLE] = c.title; row[C.URL] = c.url; row[C.DESC] = c.desc; row[C.IMAGE] = c.image;
  row[C.BUTTON] = c.button; row[C.INSTALL] = c.install; row[C.THEME] = c.theme; row[C.ICON] = c.icon;
  row[C.CREATOR] = user.displayName + ' (' + user.userId + ')'; row[C.CREATED] = new Date(); row[C.SENT] = 0; row[C.LAST] = '';
  row[C.EXTERNAL] = c.external; row[C.INFO] = c.info;
  return withLock(() => {
    assertAuthActive(user);
    ensureInfoHeader();
    sheet(SH.CARDS).appendRow(row.map(sheetText));
    return getCard(id);
  });
}

function updateCard(user, id, input) {
  const c = cleanCard(input);
  return withLock(() => {
    assertAuthActive(user);
    const { index, row } = findCardRow(id);
    requireOwnerRow(user, row);
    const sh = sheet(SH.CARDS);
    sh.getRange(index, C.TITLE + 1, 1, 8).setValues([[c.title, c.url, c.desc, c.image, c.button, c.install, c.theme, c.icon].map(sheetText)]);
    sh.getRange(index, C.EXTERNAL + 1, 1, 2).setValues([[c.external, c.info].map(sheetText)]);
    ensureInfoHeader();
    return getCard(id);
  });
}

function markSent(user, id) {
  return withLock(() => {
    assertAuthActive(user);
    const { index, row } = findCardRow(id);
    requireOwnerRow(user, row);
    sheet(SH.CARDS).getRange(index, C.SENT + 1, 1, 2).setValues([[(Number(row[C.SENT]) || 0) + 1, new Date()]]);
    return getCard(id);
  });
}

/** 自己建立的圖卡；管理員看得到全部。新的在前面 */
function listCards(user) {
  const admin = isPublisher(user.userId);
  return rows(SH.CARDS)
    .filter(r => r[C.ID] && (admin || creatorOf(r) === user.userId))
    .map(r => Object.assign(rowToCard(r), { mine: creatorOf(r) === user.userId }))
    .reverse();
}

function deleteCards(user, ids) {
  const want = new Set(ids.map(String));
  return withLock(() => {
    assertAuthActive(user);
    const admin = isPublisher(user.userId);
    const sh = sheet(SH.CARDS), data = sh.getDataRange().getValues();
    let n = 0;
    for (let i = data.length - 1; i >= 1; i--) {
      if (!want.has(String(data[i][C.ID]))) continue;
      if (!admin && creatorOf(data[i]) !== user.userId) throw new Error('只能刪除自己建立的圖卡');
      sh.deleteRow(i + 1); n++;
    }
    return n;
  });
}

/* ---------- 我的個人資料 ---------- */
function myData(user) {
  const mine = rows(SH.CARDS).filter(r => creatorOf(r) === user.userId).map(rowToCard);
  return { found: mine.length > 0, lineName: user.displayName, cards: mine.map(c => ({ title: c.title, time: c.created })) };
}

/** 刪除自己建立的圖卡紀錄、圖片與登入通行證，並寫入刪除墓碑防止並行請求或舊通行證繼續操作 */
function deleteMyData(user) {
  return withLock(() => {
    assertAuthActive(user);
    recordDeletedAt(user.userId, Date.now());
    const del = (name, test) => {
      const sh = sheet(name), data = sh.getDataRange().getValues();
      let n = 0;
      for (let i = data.length - 1; i >= 1; i--) if (test(data[i])) { sh.deleteRow(i + 1); n++; }
      return n;
    };
    const sessions = sessionSheet().getDataRange().getValues();
    sessions.forEach((r, idx) => { if (idx >= 1 && String(r[1]) === user.userId) CacheService.getScriptCache().remove('S:' + String(r[0]).slice(0, 200)); });
    del(SESSION_SHEET, r => String(r[1]) === user.userId);
    const cards = del(SH.CARDS, r => creatorOf(r) === user.userId);
    let images = 0;
    const files = imageFolder().getFiles();
    while (files.hasNext()) {
      const file = files.next();
      if (typeof file.isTrashed === 'function' && file.isTrashed()) continue;
      if (file.getDescription() === OWNER_PREFIX + user.userId) { file.setTrashed(true); images++; }
    }
    return { cards, images };
  });
}

/* ---------- 管理員維護工具（僅於 Apps Script 編輯器手動執行） ---------- */
function extractDriveFileId(url) {
  const m = /^https:\/\/lh3\.googleusercontent\.com\/d\/([^/?#]+)/i.exec(String(url || '').trim());
  return m ? m[1] : '';
}

function isOwnedDescription(desc) {
  const s = String(desc || '');
  return s.startsWith(OWNER_PREFIX) && /^U[0-9a-f]+$/i.test(s.slice(OWNER_PREFIX.length));
}

/** 盤點缺少可靠歸屬（owner:<LINE userId>）的舊版圖片：僅列出清單與紀錄，不會自動刪除或修改檔案 */
function listUnownedImages() {
  const refsByFileId = {};
  rows(SH.CARDS).forEach(r => {
    const fileId = extractDriveFileId(r[C.IMAGE]);
    if (!fileId) return;
    if (!refsByFileId[fileId]) refsByFileId[fileId] = [];
    refsByFileId[fileId].push({
      cardId: String(r[C.ID] || ''),
      title: String(r[C.TITLE] || ''),
      creatorId: creatorOf(r),
    });
  });

  const items = [];
  let total = 0;
  let ownedCount = 0;
  const files = imageFolder().getFiles();
  while (files.hasNext()) {
    const file = files.next();
    if (typeof file.isTrashed === 'function' && file.isTrashed()) continue;
    total++;
    const desc = String(file.getDescription() || '');
    if (isOwnedDescription(desc)) {
      ownedCount++;
      continue;
    }
    const id = file.getId();
    const createdDate = typeof file.getDateCreated === 'function' ? file.getDateCreated() : null;
    items.push({
      id,
      name: typeof file.getName === 'function' ? String(file.getName() || '') : '',
      url: 'https://lh3.googleusercontent.com/d/' + id,
      description: desc,
      created: createdDate instanceof Date ? fmt(createdDate, 'yyyy/MM/dd HH:mm') : '',
      size: typeof file.getSize === 'function' ? Number(file.getSize()) || 0 : 0,
      referencedBy: refsByFileId[id] || [],
    });
  }

  const report = {
    total,
    ownedCount,
    unownedCount: items.length,
    items,
  };
  if (typeof Logger !== 'undefined' && Logger && typeof Logger.log === 'function') {
    Logger.log('舊圖片盤點完成（僅列清單，未刪除任何檔案）：共 ' + total + ' 張，已標記歸屬 ' + ownedCount + ' 張，缺少歸屬 ' + items.length + ' 張');
    items.forEach(item => {
      const refs = item.referencedBy.length
        ? '；目前被圖卡引用：' + item.referencedBy.map(c => c.cardId + (c.creatorId ? '(' + c.creatorId + ')' : '')).join(', ')
        : '；目前未被任何圖卡引用';
      Logger.log('- [' + item.id + '] ' + item.name + ' | 建立：' + (item.created || '未知') + ' | 說明：' + (item.description || '（無）') + refs);
    });
  }
  return report;
}

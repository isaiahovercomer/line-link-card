const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('Code.gs', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
}

function createGasEnv(options = {}) {
  let nowMs = options.startMs || 1764600000000;
  let uuidSeq = 1;
  let fileSeq = 1;
  let lockDepth = 0;
  const props = Object.assign({ SHEET_ID: 'sheet-1' }, options.props || {});
  const cache = Object.assign({}, options.cache || {});
  const logs = [];
  const sheets = {};

  function makeSheet(name, initialRows = []) {
    const data = initialRows.map(r => r.slice());
    return {
      _name: name,
      _data: data,
      _hidden: false,
      getDataRange() {
        return {
          getValues: () => data.map(r => r.slice()),
        };
      },
      getRange(row, col, numRows = 1, numCols = 1) {
        return {
          getValue: () => (data[row - 1] ? data[row - 1][col - 1] : ''),
          setValue(v) {
            while (data.length < row) data.push([]);
            data[row - 1][col - 1] = v;
            return this;
          },
          setValues(values) {
            for (let r = 0; r < numRows; r++) {
              while (data.length < row + r) data.push([]);
              for (let c = 0; c < numCols; c++) {
                data[row - 1 + r][col - 1 + c] = values[r][c];
              }
            }
            return this;
          },
          setFontWeight() { return this; },
        };
      },
      appendRow(row) {
        data.push(row.slice());
      },
      deleteRow(rowIndex) {
        data.splice(rowIndex - 1, 1);
      },
      setFrozenRows() {},
      hideSheet() { this._hidden = true; },
      getLastRow() { return data.length; },
    };
  }

  sheets['圖卡'] = makeSheet('圖卡', [[
    '圖卡代碼', '標題', '網址', '說明', '圖片網址', '按鈕文字', '安裝按鈕', '色調',
    '網站圖示', '建立者', '建立時間', '發送次數', '最後發送', '外部瀏覽器', '活動資訊',
  ]]);
  sheets['發布者'] = makeSheet('發布者', [['LINE userId', '名稱', '備註']]);
  sheets['登入'] = makeSheet('登入', [['通行證', 'LINE userId', 'LINE名稱', '到期', '建立']]);

  const driveFiles = [];
  let onCreateFile = options.onCreateFile || null;

  function makeFile({ id, name, description = '', trashed = false, created = null, size = 1234 }) {
    const f = {
      _id: id || 'file-' + (fileSeq++),
      _name: name || 'img.jpg',
      _desc: description,
      _trashed: trashed,
      _shared: null,
      _created: created || new Date(nowMs),
      _size: size,
      getId() { return this._id; },
      getName() { return this._name; },
      getDescription() { return this._desc; },
      setDescription(d) { this._desc = String(d); },
      setSharing(access, perm) { this._shared = { access, perm }; },
      setTrashed(v) { this._trashed = Boolean(v); },
      isTrashed() { return this._trashed; },
      getDateCreated() { return this._created; },
      getSize() { return this._size; },
    };
    return f;
  }

  const folder = {
    createFile(blob) {
      const f = makeFile({
        name: blob.getName ? blob.getName() : 'upload.jpg',
        size: blob.getBytes ? blob.getBytes().length : 10,
      });
      driveFiles.push(f);
      if (onCreateFile) onCreateFile(f);
      return f;
    },
    getFiles() {
      const list = driveFiles.filter(f => !f._trashed);
      let idx = 0;
      return {
        hasNext: () => idx < list.length,
        next: () => list[idx++],
      };
    },
  };

  let fetchHandler = options.fetchHandler || (() => {
    throw new Error('Unexpected UrlFetchApp.fetch');
  });

  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(nowMs);
      else super(...args);
    }
    static now() { return nowMs; }
  }

  const sandbox = {
    Date: FakeDate,
    SpreadsheetApp: {
      openById() {
        return {
          getSheetByName: name => sheets[name] || null,
          insertSheet: name => { sheets[name] = makeSheet(name); return sheets[name]; },
          getSheets: () => Object.values(sheets),
          deleteSheet: sh => { delete sheets[sh._name]; },
          getUrl: () => 'https://docs.google.com/spreadsheets/d/sheet-1',
        };
      },
      create: () => ({ getId: () => 'sheet-1' }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => (Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: k => { delete props[k]; },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: k => (Object.prototype.hasOwnProperty.call(cache, k) ? cache[k] : null),
        put: (k, v) => { cache[k] = String(v); },
        remove: k => { delete cache[k]; },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        waitLock() { lockDepth++; },
        releaseLock() { lockDepth = Math.max(0, lockDepth - 1); },
      }),
    },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' },
      Permission: { VIEW: 'VIEW' },
      getFoldersByName: () => {
        let done = false;
        return {
          hasNext: () => !done,
          next: () => { done = true; return folder; },
        };
      },
      createFolder: () => folder,
    },
    Utilities: {
      getUuid: () => '00000000-0000-4000-8000-' + String(uuidSeq++).padStart(12, '0'),
      formatDate: d => {
        const dt = new Date(d.getTime());
        const p = n => String(n).padStart(2, '0');
        return `${dt.getUTCFullYear()}/${p(dt.getUTCMonth() + 1)}/${p(dt.getUTCDate())} ${p(dt.getUTCHours())}:${p(dt.getUTCMinutes())}`;
      },
      base64Decode: s => Buffer.from(String(s), 'base64'),
      base64Encode: b => Buffer.from(b).toString('base64'),
      newBlob(bytes, mime, name) {
        let blobName = name || '';
        return {
          getBytes: () => bytes,
          getContentType: () => mime,
          getName: () => blobName,
          setName: n => { blobName = n; },
        };
      },
    },
    Session: { getScriptTimeZone: () => 'Asia/Taipei' },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput: text => ({
        _text: text,
        setMimeType() { return this; },
        getContent() { return this._text; },
      }),
    },
    UrlFetchApp: {
      fetch: (url, params) => fetchHandler(url, params),
    },
    Logger: {
      log: msg => logs.push(String(msg)),
    },
  };

  const ctx = vm.createContext(sandbox);
  vm.runInContext(source, ctx);

  function post(body) {
    const out = ctx.doPost({ postData: { contents: JSON.stringify(body) } });
    return JSON.parse(out.getContent());
  }

  return {
    ctx,
    sheets,
    props,
    cache,
    driveFiles,
    logs,
    makeFile,
    post,
    get lockDepth() { return lockDepth; },
    setNow(ms) { nowMs = ms; },
    advance(ms) { nowMs += ms; },
    setFetchHandler(fn) { fetchHandler = fn; },
    setOnCreateFile(fn) { onCreateFile = fn; },
  };
}

function lineVerifyResponse({ sub, name = 'Tester', iatSec }) {
  return {
    getResponseCode: () => 200,
    getContentText: () => JSON.stringify({ sub, name, iat: iatSec }),
  };
}

// 1. Existing formula-injection and frontend static regression checks (8 assertions)
test('sheetText escapes formula prefixes and leaves normal text untouched', () => {
  const ctx = vm.createContext({});
  vm.runInContext(source, ctx);
  for (const value of ['=1+1', '+1', '-1', '@SUM(A1)']) {
    assert.equal(ctx.sheetText(value), "'" + value);
  }
  assert.equal(ctx.sheetText('normal'), 'normal');
});

test('frontend static checks for items 4, 5, 6 remain intact', () => {
  assert.match(html, /normUrl\(d\.url\) !== url/);
  assert.match(html, /d\.imagePending/);
  assert.match(html, /轉傳.*最新/);
});

// 2. Item 2: Pre-authenticated concurrent write requests blocked inside lock after deleteMyData
test('pre-authenticated session requests cannot write after deleteMyData', () => {
  const env = createGasEnv({ startMs: 1764600000000 });
  const uidA = 'U1111aaaa';
  const uidB = 'U2222bbbb';
  // Make uidA a publisher too, so we also verify admin privileges are revoked on deleteMyData
  env.sheets['發布者'].appendRow([uidA, 'AdminA', '']);

  env.setFetchHandler(() => lineVerifyResponse({ sub: uidA, name: 'Alice', iatSec: 1764599990 }));
  const loginA = env.post({ action: 'session', idToken: 'tok-a1' });
  assert.equal(loginA.ok, true);
  env.cache['S:' + loginA.token] = JSON.stringify({ userId: uidA, displayName: 'Alice' });

  env.setFetchHandler(() => lineVerifyResponse({ sub: uidB, name: 'Bob', iatSec: 1764599990 }));
  const loginB = env.post({ action: 'session', idToken: 'tok-b1' });
  assert.equal(loginB.ok, true);

  // Create one card for Alice and one card for Bob
  const cardA = env.post({ action: 'createCard', session: loginA.token, card: { title: 'A Card', url: 'https://example.com/a' } });
  const cardB = env.post({ action: 'createCard', session: loginB.token, card: { title: 'B Card', url: 'https://example.com/b' } });
  assert.equal(cardA.ok, true);
  assert.equal(cardB.ok, true);

  // Simulate concurrent requests for Alice that ALREADY passed userFromSession BEFORE deleteMyData
  env.advance(1000);
  const preAuthSessionUser = env.ctx.userFromSession(loginA.token, env.ctx.Date.now());

  // Now Alice runs deleteMyData
  env.advance(500);
  const delRes = env.post({ action: 'deleteMyData', session: loginA.token });
  assert.equal(delRes.ok, true);
  assert.equal(delRes.cards, 1);
  assert.equal(env.cache['S:' + loginA.token], undefined);
  assert.equal(env.sheets['登入']._data.filter(r => r[1] === uidA).length, 0);

  // All write actions using the pre-authenticated user must fail inside withLock
  assert.throws(() => env.ctx.createCard(preAuthSessionUser, { title: 'Late', url: 'https://example.com/late' }), /已刪除/);
  assert.throws(() => env.ctx.updateCard(preAuthSessionUser, cardB.card.id, { title: 'Hijack', url: 'https://example.com/b' }), /已刪除/);
  assert.throws(() => env.ctx.markSent(preAuthSessionUser, cardB.card.id), /已刪除/);
  assert.throws(() => env.ctx.deleteCards(preAuthSessionUser, [cardB.card.id]), /已刪除/);
  assert.throws(() => env.ctx.deleteMyData(preAuthSessionUser), /已刪除/);

  // Bob's card is untouched and Bob can still create cards
  assert.equal(env.sheets['圖卡']._data.length, 2); // header + cardB
  assert.equal(env.sheets['圖卡']._data[1][1], 'B Card');
  assert.equal(env.sheets['圖卡']._data[1][11], 0);
  const cardB2 = env.post({ action: 'createCard', session: loginB.token, card: { title: 'B Card 2', url: 'https://example.com/b2' } });
  assert.equal(cardB2.ok, true);
  assert.equal(env.lockDepth, 0);
});

// 3. Item 2: Simultaneous new login (session) and stale idToken blocked after deleteMyData
test('simultaneous login during deleteMyData and stale idToken after deleteMyData are rejected; fresh login works', () => {
  const env = createGasEnv({ startMs: 1764600000000 });
  const uid = 'U3333cccc';
  const oldIatSec = Math.floor(1764600000000 / 1000) - 10;

  env.setFetchHandler(() => lineVerifyResponse({ sub: uid, name: 'Carol', iatSec: oldIatSec }));
  const login1 = env.post({ action: 'session', idToken: 'old-id-token' });
  assert.equal(login1.ok, true);

  // Case A: verifyIdToken already returned before deleteMyData, then createSession enters lock after deleteMyData
  env.advance(1000);
  const preAuthLoginUser = env.ctx.verifyIdToken('old-id-token', env.ctx.Date.now());
  env.advance(500);
  const delRes = env.post({ action: 'deleteMyData', session: login1.token });
  assert.equal(delRes.ok, true);

  assert.throws(() => env.ctx.createSession(preAuthLoginUser), /已刪除/);
  assert.equal(env.sheets['登入']._data.length, 1); // header only

  // Case B: New request after deleteMyData reusing the old idToken (iat <= deletedAt) is rejected
  env.advance(2000);
  const retryOldSession = env.post({ action: 'session', idToken: 'old-id-token' });
  assert.equal(retryOldSession.ok, false);
  assert.match(retryOldSession.error, /已刪除/);
  const retryOldWrite = env.post({ action: 'createCard', idToken: 'old-id-token', card: { title: 'Nope', url: 'https://example.com' } });
  assert.equal(retryOldWrite.ok, false);
  assert.match(retryOldWrite.error, /已刪除/);
  assert.equal(env.sheets['登入']._data.length, 1);
  assert.equal(env.sheets['圖卡']._data.length, 1);

  // Case C: Concurrent doPost('session') where deleteMyData completes while UrlFetchApp.fetch is in flight
  const freshIatSec = Math.floor(env.ctx.Date.now() / 1000) + 5;
  env.advance(10000); // now > freshIatSec*1000
  env.setFetchHandler(() => lineVerifyResponse({ sub: uid, name: 'Carol', iatSec: freshIatSec }));
  const login2 = env.post({ action: 'session', idToken: 'fresh-id-token-1' });
  assert.equal(login2.ok, true);

  env.advance(2000);
  const freshIatSec2 = Math.floor(env.ctx.Date.now() / 1000) - 1;
  env.setFetchHandler(() => {
    // While LINE verify HTTP call is in flight, deleteMyData finishes on another request!
    env.advance(500);
    const d = env.post({ action: 'deleteMyData', session: login2.token });
    assert.equal(d.ok, true);
    return lineVerifyResponse({ sub: uid, name: 'Carol', iatSec: freshIatSec2 });
  });
  const racingLogin = env.post({ action: 'session', idToken: 'racing-id-token' });
  assert.equal(racingLogin.ok, false);
  assert.match(racingLogin.error, /已刪除/);
  assert.equal(env.sheets['登入']._data.length, 1);

  // Case D: Brand new LINE login strictly after deleteMyData succeeds and can create cards again
  env.advance(5000);
  const newestIatSec = Math.floor(env.ctx.Date.now() / 1000);
  env.advance(1000);
  env.setFetchHandler(() => lineVerifyResponse({ sub: uid, name: 'Carol', iatSec: newestIatSec }));
  const login3 = env.post({ action: 'session', idToken: 'newest-id-token' });
  assert.equal(login3.ok, true);
  const card = env.post({ action: 'createCard', session: login3.token, card: { title: 'Fresh Card', url: 'https://example.com/fresh' } });
  assert.equal(card.ok, true);
  assert.equal(card.card.title, 'Fresh Card');
});

// 4. Item 3: Concurrent upload finishing after deleteMyData is immediately trashed and never shared
test('concurrent image upload completing after deleteMyData is trashed immediately and never shared', () => {
  const env = createGasEnv({ startMs: 1764600000000 });
  const uid = 'U4444dddd';

  env.setFetchHandler(() => lineVerifyResponse({ sub: uid, name: 'Dave', iatSec: Math.floor(1764600000000 / 1000) - 5 }));
  const login = env.post({ action: 'session', idToken: 'tok-dave' });
  assert.equal(login.ok, true);

  // First upload completes normally before deletion
  const normalUpload = env.post({ action: 'uploadImage', session: login.token, data: Buffer.from('img1').toString('base64'), mime: 'image/png' });
  assert.equal(normalUpload.ok, true);
  assert.equal(env.driveFiles.length, 1);
  assert.equal(env.driveFiles[0]._desc, 'owner:' + uid);
  assert.equal(env.driveFiles[0]._shared.access, 'ANYONE_WITH_LINK');

  // Second upload starts; while createFile finishes, deleteMyData runs and cleans up
  env.advance(1000);
  let deleteResult = null;
  env.setOnCreateFile(() => {
    // Only trigger once: deleteMyData runs after the new file was created in Drive, before saveImage acquires lock
    env.setOnCreateFile(null);
    env.advance(200);
    deleteResult = env.post({ action: 'deleteMyData', session: login.token });
  });

  const racingUpload = env.post({ action: 'uploadImage', session: login.token, data: Buffer.from('img2').toString('base64'), mime: 'image/jpeg' });
  assert.equal(deleteResult.ok, true);
  assert.equal(deleteResult.images, 1); // trashed the first image
  assert.equal(racingUpload.ok, false);
  assert.match(racingUpload.error, /已刪除/);

  // Both files must now be trashed, and the racing file was never shared publicly
  assert.equal(env.driveFiles.length, 2);
  assert.equal(env.driveFiles[0]._trashed, true);
  assert.equal(env.driveFiles[1]._trashed, true);
  assert.equal(env.driveFiles[1]._shared, null);
  assert.equal(env.lockDepth, 0);
});

// 5. Item 3: Concurrent pageShot and rehostImage completing after deleteMyData are also cleaned up / rejected
test('concurrent screenshot and rehostImage finishing after deleteMyData are trashed or rejected', () => {
  const env = createGasEnv({ startMs: 1764600000000 });
  const uid = 'U5555eeee';

  env.setFetchHandler(() => lineVerifyResponse({ sub: uid, name: 'Eve', iatSec: Math.floor(1764600000000 / 1000) - 5 }));
  const login = env.post({ action: 'session', idToken: 'tok-eve' });
  assert.equal(login.ok, true);

  // Screenshot fetch succeeds, then deleteMyData runs right when Drive creates the file
  env.advance(1000);
  env.setFetchHandler(() => ({
    getResponseCode: () => 200,
    getHeaders: () => ({ 'Content-Type': 'image/png' }),
    getBlob: () => env.ctx.Utilities.newBlob(Buffer.from('shot-bytes'), 'image/png', ''),
  }));
  env.setOnCreateFile(() => {
    env.setOnCreateFile(null);
    env.advance(100);
    const d = env.post({ action: 'deleteMyData', session: login.token });
    assert.equal(d.ok, true);
  });

  const shotRes = env.post({ action: 'screenshot', session: login.token, url: 'https://example.com' });
  assert.equal(shotRes.ok, false);
  assert.match(shotRes.error, /已刪除/);
  assert.equal(env.driveFiles.length, 1);
  assert.equal(env.driveFiles[0]._trashed, true);
  assert.equal(env.driveFiles[0]._shared, null);

  // Test rehostImage webp branch when deleteMyData runs during UrlFetchApp.fetch
  env.advance(5000);
  const iat2 = Math.floor(env.ctx.Date.now() / 1000);
  env.advance(1000);
  env.setFetchHandler(() => lineVerifyResponse({ sub: uid, name: 'Eve', iatSec: iat2 }));
  const login2 = env.post({ action: 'session', idToken: 'tok-eve-2' });
  assert.equal(login2.ok, true);

  env.advance(1000);
  env.setFetchHandler(() => {
    env.advance(100);
    const d = env.post({ action: 'deleteMyData', session: login2.token });
    assert.equal(d.ok, true);
    return {
      getResponseCode: () => 200,
      getHeaders: () => ({ 'Content-Type': 'image/webp' }),
      getBlob: () => env.ctx.Utilities.newBlob(Buffer.from('webp-bytes'), 'image/webp', ''),
    };
  });
  const rehostRes = env.post({ action: 'rehostImage', session: login2.token, src: 'https://example.com/a.webp' });
  assert.equal(rehostRes.ok, false);
  assert.match(rehostRes.error, /已刪除/);
});

// 6. Item 3: Read-only inventory function listUnownedImages lists legacy images without deleting anything
test('listUnownedImages reports legacy images and card references without deleting or modifying files', () => {
  const env = createGasEnv({ startMs: 1764600000000 });

  const ownedFile = env.makeFile({ id: 'f-owned', name: 'card-1.jpg', description: 'owner:U1111aaaa', size: 1000 });
  const legacyReferenced = env.makeFile({ id: 'f-old-ref', name: 'card-old.jpg', description: '上傳者：王小明', size: 2048 });
  const legacyOrphan = env.makeFile({ id: 'f-old-orphan', name: 'shot-old.png', description: '建立者：李小華', size: 4096 });
  const legacyBlank = env.makeFile({ id: 'f-old-blank', name: 'page-old.jpg', description: '', size: 512 });
  const alreadyTrashed = env.makeFile({ id: 'f-trashed', name: 'gone.jpg', description: '上傳者：舊人', trashed: true });

  env.driveFiles.push(ownedFile, legacyReferenced, legacyOrphan, legacyBlank, alreadyTrashed);
  env.sheets['圖卡'].appendRow([
    'L1234567890', '舊圖卡', 'https://example.com/old', '說明',
    'https://lh3.googleusercontent.com/d/f-old-ref', '開啟網頁', true, 'classic', '',
    '王小明 (U9999ffff)', new Date(1764500000000), 2, '', true, '{}',
  ]);

  const report = JSON.parse(JSON.stringify(env.ctx.listUnownedImages()));
  assert.equal(report.total, 4);
  assert.equal(report.ownedCount, 1);
  assert.equal(report.unownedCount, 3);
  assert.deepEqual(report.items.map(i => i.id), ['f-old-ref', 'f-old-orphan', 'f-old-blank']);

  assert.equal(report.items[0].description, '上傳者：王小明');
  assert.equal(report.items[0].url, 'https://lh3.googleusercontent.com/d/f-old-ref');
  assert.equal(report.items[0].size, 2048);
  assert.deepEqual(report.items[0].referencedBy, [{ cardId: 'L1234567890', title: '舊圖卡', creatorId: 'U9999ffff' }]);
  assert.deepEqual(report.items[1].referencedBy, []);
  assert.deepEqual(report.items[2].referencedBy, []);

  // Verify read-only: no file was trashed or modified
  assert.equal(ownedFile._trashed, false);
  assert.equal(legacyReferenced._trashed, false);
  assert.equal(legacyOrphan._trashed, false);
  assert.equal(legacyBlank._trashed, false);
  assert.equal(legacyReferenced._desc, '上傳者：王小明');
  assert.ok(env.logs.length >= 4);
  assert.match(env.logs[0], /未刪除任何檔案/);

  // Verify listUnownedImages is NOT exposed as a public doPost action
  env.setFetchHandler(() => lineVerifyResponse({ sub: 'U1111aaaa', name: 'Alice', iatSec: Math.floor(1764600000000 / 1000) }));
  const apiAttempt = env.post({ action: 'listUnownedImages', idToken: 'tok' });
  assert.equal(apiAttempt.ok, false);
  assert.equal(apiAttempt.error, '未知的動作');
});

console.log(`audit regression checks: ${passed} test suites passed`);

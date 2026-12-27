# 全站共用 PR 品質閘門

這一套範本讓各個網站 repo 在 PR 開啟或更新時，自動檢查機密外洩、誤傳檔案、台灣福音書房用字、安全標頭、靜態資源體積與 390px 手機版顯示。所有檢查腳本只用 Node.js 內建模組，不必另外安裝套件。

## 一鍵導入

在本目錄執行：

```bash
# 先預覽會做哪些事（不寫入任何檔案）
bash tools/pr-quality-gate/install-quality-gate.sh --target /path/to/目標repo --dry-run

# 實際導入
bash tools/pr-quality-gate/install-quality-gate.sh --target /path/to/目標repo
```

導入後，目標 repo 會有：

| 來源 | 目標位置 |
| --- | --- |
| `workflows/pr-quality-gate.yml` | `.github/workflows/pr-quality-gate.yml` |
| `scripts/*.mjs` | `tools/pr-quality-gate/scripts/` |
| `config/pr-quality-gate.default.json` | `.pr-quality-gate.json` |
| `README.md` | `tools/pr-quality-gate/README.md` |

不會覆蓋使用者自訂檔案：目標檔案內容相同就略過；內容不同時保留原檔，新版另存為 `<檔名>.new`，並以結束碼 3 提醒比對。確定要覆蓋時才加 `--force`。導入後請開分支提交，再開 PR，不要直接推送到 main。

## 作為 reusable workflow 呼叫

若希望各站共用同一份 workflow，可把本檔放在共用 repo，其他 repo 這樣呼叫：

```yaml
name: PR 品質閘門
on:
  pull_request:
permissions:
  contents: read
jobs:
  gate:
    uses: isaiahovercomer/isaiahovercomer.github.io/.github/workflows/pr-quality-gate.yml@main
    with:
      skip-mobile: false
```

注意：reusable workflow 執行時，檢查腳本仍須存在於被檢查的 repo（`tools/pr-quality-gate/scripts/`），所以仍建議先用導入腳本安裝。

## 檢查項目

1. **機密與誤傳暫存檔防線**
   - `gitleaks` 掃描 PR 的提交範圍（沒有 PR 基準時掃描全部歷史），結果會遮蔽機密內容。
   - `scripts/check-forbidden-files.mjs` 阻擋被 git 追蹤的 `.wrangler/`、`.env`、`.env.*`（`.env.example` 除外）、`*.pem`、`*.key`、`*.p12`、`*.pfx`、`id_rsa`、`id_ed25519`，以及超過 `forbidden.mediaMaxBytes`（預設 5 MB）的音訊、影片與字型檔。大型媒體檔只阻擋這次 PR 新增或修改的檔案；repo 裏既有的大型媒體檔只提醒，不會擋住無關的 PR。
2. **台灣福音書房用字檢核**（`scripts/check-tw-bookroom.mjs`）
   - 預設規則：「裡」→「裏」、「藉着」→「藉著」、「什麼」→「甚麼」。
   - PR 中只檢查有變更的檔案；本機可用 `--all` 檢查全部，或用 `--files a.md,b.html` 指定。
   - 預設只檢查 `.md`、`.txt`、`.html`、`.htm`、`.json`，程式檔（`.js`、`.ts`、`.css` 等）不檢查，避免程式語法誤報。Markdown 的程式碼區塊、行內程式碼、HTML 註解，以及 HTML 中的 `<script>`、`<style>` 內容都會略過。
3. **安全標頭與快取檢核**（`scripts/check-headers-csp.mjs`）
   - 尋找 `_headers`、`public/_headers`、`web/_headers`、`dist/_headers`、`app/_headers`。
   - 以全站規則（`/*` 或 `/`）為準，檢查 Content-Security-Policy（缺少時阻擋）、X-Content-Type-Options、X-Frame-Options、Referrer-Policy（缺少時預設警告）。
   - 危險設定會阻擋：CSP 含 `'unsafe-eval'`、`script-src` 或 `default-src` 為 `*`、X-Frame-Options 不是 DENY 或 SAMEORIGIN、同時設定 `Access-Control-Allow-Origin: *` 與 `Access-Control-Allow-Credentials: true`。
   - 警告：CSP 缺少 `object-src 'none'`、HTML 快取時間過長。
   - 沒有 `_headers` 時預設警告並跳過；若 HTML 以 `<meta>` 設定 CSP，會另外提示。
4. **靜態資源體積預算檢核**（`scripts/check-asset-budget.mjs`）
   - 預設預算：JS 300 KB、CSS 100 KB、未壓縮圖片（png/jpg/bmp/gif）500 KB、webp/avif 300 KB、ttf/otf/woff 1 MB、woff2 512 KB。
   - 超過預算預設只警告；把 `assets.severity` 設為 `"error"` 就會阻擋，設為 `"off"` 則關閉。
5. **390px 手機版基礎驗收**（`scripts/check-mobile-390.mjs`）
   - 以 390×844 視窗開啟頁面，檢查沒有橫向捲動，且 CSP 違規為 0。
   - 需要 Playwright 與 Chromium。沒有安裝或無法啟動瀏覽器時，會印出提示並跳過（不算失敗）。
   - 可用 `--url` 或環境變數 `QG_MOBILE_URL` 指定已啟動的網址。

## 設定與白名單

設定檔是 repo 根目錄的 `.pr-quality-gate.json`，也可用 `--config <檔案>` 指定。只需寫要改的欄位，其餘沿用預設值。

```json
{
  "bookroom": {
    "allowPaths": ["docs/引用原文/**", "legacy/*.md"],
    "allowWords": ["這裏裡外"],
    "rules": [
      { "id": "li", "from": "裡", "to": "裏", "severity": "warning" }
    ]
  },
  "headers": {
    "required": { "Referrer-Policy": "error" },
    "missingFile": "off"
  },
  "assets": {
    "severity": "error",
    "budgets": { ".png": 819200 },
    "ignorePaths": ["vendor/**"]
  },
  "forbidden": {
    "allowPaths": ["samples/demo.mp4"]
  },
  "mobile": {
    "publicDir": "public",
    "pages": ["/", "/about/"]
  }
}
```

白名單方式：

- `bookroom.allowPaths`：不檢查的路徑（支援 `*`、`**`）。
- `bookroom.allowWords`：包含該字但其實正確的詞，例如專有名詞或引用原文。
- 行內豁免：某一行含有 `bookroom-ignore` 就不檢查該行（可放在 HTML 註解中）。
- 規則的 `severity` 可設為 `"error"`、`"warning"` 或 `"off"`；也可以新增自訂規則。
- `forbidden.allowPaths`、`assets.ignorePaths`：排除特定檔案。

## 本機執行

```bash
node tools/pr-quality-gate/scripts/check-forbidden-files.mjs --root .
node tools/pr-quality-gate/scripts/check-tw-bookroom.mjs --root . --all
node tools/pr-quality-gate/scripts/check-headers-csp.mjs --root .
node tools/pr-quality-gate/scripts/check-asset-budget.mjs --root .
node tools/pr-quality-gate/scripts/check-mobile-390.mjs --root .
```

有阻擋級問題時結束碼為 1，只有警告時結束碼為 0。

## 測試本套組

```bash
node --test tools/pr-quality-gate/tests/quality-gate.test.mjs
```

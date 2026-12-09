# Teams Status Clicker

Chrome／桌面版 Firefox 擴充功能（Manifest V3）：在 Teams 網頁版自動點擊「頭像 → 狀態 → 目標狀態」，並可依排程切換。

不需要 Graph API 或 Entra 應用程式註冊，直接操作網頁介面。若想在瀏覽器關閉時也能執行，請改用 [ms-teams-status](https://github.com/zoeee1125/ms-teams-status)（Cloudflare Workers + Microsoft Graph）。

## 安裝（Chrome）

1. 下載或 clone 此專案。
2. 開啟 `chrome://extensions`，打開「開發人員模式」。
3. 按「載入未封裝項目」，選擇此資料夾。
4. 開啟並登入 `teams.microsoft.com`、`teams.cloud.microsoft` 或 `teams.live.com`，**重新整理**該分頁。

## 安裝（Firefox）

需要桌面版 Firefox 140 以上與 Node.js。

1. 在專案資料夾執行 `npm run build:firefox`，產生 `dist/firefox/`（不需要先 `npm install`）。
2. 開啟 `about:debugging` →「此 Firefox」→「載入暫用附加元件」，選擇 `dist/firefox/manifest.json`。
3. 開啟並登入 Teams 網頁版，**重新整理**該分頁。

- 暫用附加元件在 Firefox 重新啟動後就會移除，需要重新載入。
- 要在正式版 Firefox 永久安裝，必須經 Mozilla 簽署（可在 AMO 以 unlisted 方式送簽，不公開上架）。Developer Edition 或 ESR 可在 `about:config` 將 `xpinstall.signatures.required` 設為 `false`，安裝未簽署的套件。送簽或安裝用的套件是把 `dist/firefox/` **裡面的檔案**壓成 zip（`manifest.json` 要在 zip 最上層）。
- 工具列圖示預設收在「擴充套件」（拼圖）選單裡，可在該選單把它釘選到工具列。
- 如果在 `about:addons` 的「權限」關掉了 Teams 網站的存取權，擴充功能會找不到分頁或無法操作，重新開啟即可。
- 排程規則存在各自的瀏覽器裡，不會和 Chrome 版同步，需要另外設定。
- 修改程式後要重新執行建置指令，再到 `about:debugging` 按「重新載入」。

## 使用

- **立即設定**：點工具列圖示，選狀態後按「立即套用」。可用、忙碌、請勿打擾、馬上回來、顯示為離開、顯示為離線。
- **排程**：彈出視窗按「編輯排程規則…」開啟設定頁。

### 排程規則

| 欄位 | 說明 |
|---|---|
| 星期 | 可多選 |
| 起訖時間 | 結束早於開始 = 跨夜（例如 22:00–06:00，凌晨部分算前一天的規則） |
| 設定為 | 規則生效時要點選的狀態 |
| 重複套用 | 只在開始時一次，或每 1／5／10／15／30／60 分鐘再套用一次（會蓋掉你手動改的狀態） |
| 結束後切換為 | 規則結束時切到另一個狀態；若接著另一條規則生效則不套用 |

- 規則重疊時，清單中越下面的優先。
- 頭像顯示通話中、會議中或簡報中時，手動套用與排程都不會變更狀態；排程每分鐘再看一次，結束通話後套用。
- 略過日期：`YYYY-MM-DD`，每行一個，該日開始的時段不執行。
- 每分鐘檢查一次；點擊失敗（例如沒開 Teams 分頁）會依 1、2、5、10、15 分鐘的間隔重試（之後每 15 分鐘一次），換到下一個時段或儲存設定時重新計算；結束後切換最多重試 10 分鐘。

## 限制

- 通話判斷只看頭像上顯示的狀態文字，目前只實測過「通話中」，「會議中」「簡報中」與其他語系的字串是推測的。如果 Teams 在通話中仍顯示你手動設定的狀態，擴充功能無法得知你在通話中。行事曆讓頭像顯示「會議中」時，即使沒有加入會議也不會變更。
- 需要至少一個已登入的 Teams 網頁分頁保持開啟（可在背景）。
- 電腦鎖定後可能無法執行：部分 Windows 筆電（Modern Standby）鎖定約 30 秒後會關螢幕並進入待命，瀏覽器被暫停，排程不會執行，要等喚醒後才補套用。Chrome 版可在排程設定頁勾選「規則生效期間保持電腦不進入待命」，擴充功能會在規則生效（與結束後切換）期間要求系統保持執行，螢幕仍可關閉，會多耗一些電；規則之間的空檔、規則開始之前不會保持。Firefox 沒有對應功能，需要自行調整 Windows 電源設定。
- 靠頭像按鈕的 `aria-label` 與選單文字比對，已在 Chrome 與 Firefox 的繁體中文介面實測；英文、簡中、日文為依文字推測，Teams 改版或其他語系可能需調整 `content.js` 的 `AVATAR_SELECTORS`／`LABELS`。
- Teams 的「可用」不是固定狀態，電腦鎖定或閒置時用戶端仍可能轉為離開，排程的重複套用可以拉回。

## 開發與測試

```bash
node --test test/
```

排程邏輯在 `schedule.js`（純函式，popup／options／背景腳本共用），點擊流程在 `content.js`。

Chrome 用 `manifest.json`，Firefox 用 `manifest.firefox.json`；修改版本號或權限時兩份要一起改（測試會檢查）。新增執行時需要的檔案時，要加進 `scripts/build-firefox.js` 的清單。

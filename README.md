# Teams Status Clicker

Chrome 擴充功能（Manifest V3）：在 Teams 網頁版自動點擊「頭像 → 狀態 → 目標狀態」，並可依排程切換。

不需要 Graph API 或 Entra 應用程式註冊，直接操作網頁介面。若想在瀏覽器關閉時也能執行，請改用 [ms-teams-status](https://github.com/zoeee1125/ms-teams-status)（Cloudflare Workers + Microsoft Graph）。

## 安裝

1. 下載或 clone 此專案。
2. 開啟 `chrome://extensions`，打開「開發人員模式」。
3. 按「載入未封裝項目」，選擇此資料夾。
4. 開啟並登入 `teams.microsoft.com`、`teams.cloud.microsoft` 或 `teams.live.com`，**重新整理**該分頁。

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
- 略過日期：`YYYY-MM-DD`，每行一個，該日開始的時段不執行。
- 每分鐘檢查一次；點擊失敗（例如沒開 Teams 分頁）會每分鐘重試，結束後切換最多重試 10 分鐘。

## 限制

- 需要至少一個已登入的 Teams 網頁分頁保持開啟（可在背景）。
- 靠頭像按鈕的 `aria-label` 與選單文字比對，已在繁體中文介面實測；英文、簡中、日文為依文字推測，Teams 改版或其他語系可能需調整 `content.js` 的 `AVATAR_SELECTORS`／`LABELS`。
- Teams 的「可用」不是固定狀態，電腦鎖定或閒置時用戶端仍可能轉為離開，排程的重複套用可以拉回。

## 開發與測試

```bash
node --test test/
```

排程邏輯在 `schedule.js`（純函式，popup／options／service worker 共用），點擊流程在 `content.js`。

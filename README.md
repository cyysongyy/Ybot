# 🤖 Ybot 個人助理

把「你做的所有 App」「Email」「生活瑣事」整合到一個可以隨時問、還會主動提醒的助理。

**線上使用：** https://cyysongyy.github.io/ybot/

單一 HTML 檔（`index.html`），瀏覽器直接開啟即可用；可選接 Google Apps Script 雲端後台（`ybot-backend.gs`）取得日曆／Gmail／每日簡報等進階功能。

> 本專案原本是 [remediation-system](https://github.com/cyysongyy/remediation-system) 的一部分，已獨立成專屬 repo。整合入口仍可從 [portal.html](https://cyysongyy.github.io/remediation-system/portal.html) 連回。

---

## ✨ 功能特色

| 功能 | 說明 |
|---|---|
| 🚪 總入口 | 首頁按鈕或 ☰ 選單打開。三個各自獨立的 Agent（校長、健康、理財），以及讀書整理、做 App、AI 週報：複製固定的開頭指令，再開啟 Claude 貼上。只做導引，不帶入 Ybot 的資料 |
| 💬 對話問答 | 接 Gemini / OpenAI / NVIDIA，隨時問行程、待辦、信件、任何生活瑣事 |
| 📅 日曆彙整 | 自動讀取 Google 日曆未來 7 天行程，回答時自動帶入 |
| 📬 Gmail 彙整 | 自動彙整近 2 天未讀信件（主旨／寄件者／摘要），可請 Ybot 幫忙摘要 |
| 📝 待辦與筆記 | 三種類型：📌 瑣事筆記／✅ 待辦／⏰ 定時提醒，本機優先、可選雲端同步 |
| 📲 Telegram 指令 | 在 Telegram 直接對機器人打字就能指揮 Ybot（約 1 分鐘內回覆，需已執行 `setupTelegramPoll()` 或 `setupAll()`）：直接打字＝加成待辦（附「↩️ 取消」）；`提醒 明天 9:00 開會`（也接受 `14:30`、`下午3點`、`30分鐘後`、`2小時後`、`11/20 9:00`）；`筆記 內容`；`待辦`＝未完成清單，每筆可按 ✅；`今天`＝今明行程與要處理的事；`狀態`＝排程是否正常；`問 問題`＝AI 依待辦與行事曆回答（不送信件內容）；`說明`。只理會你自己 chat id 的訊息，超過 10 分鐘的舊訊息不處理 |
| 🧬 三合一自動化 | 台股／健康／校長助理融進 Ybot。首頁有「🫀 健康」區塊；Telegram 指令 `股票`、`健康`、`校長`，`今天` 也會參考這三者；`問` 和 AI 對話只參考健康與校長助理，不讀持股（理財另開對話）。排程 `autoWatch`（每 15 分鐘，`setupAll()` 會裝）每種通知一天最多一次：盤中持股漲跌 ≥5%（指令碼屬性 `STOCK_ALERT_PCT` 可改）、13:35 後收盤小結、健康分變動 ≥5 分或風險等級改變、超過 7 天沒更新健康數據（7 天提醒一次）、7:30 後「今天學校的事」。校長助理的今明手動記事與代課節數由 App 自動同步到後台（不上傳老師姓名），晨報也會列出。測試：執行 `testThreeAgents()` |
| 🛠️ 自我修復 | 每天 8:30 的健康檢查發現核心排程被刪掉會直接補回、今天的簡報沒產生會自動補發一次，做完再通知你修了什麼；補發也失敗才當成問題回報。新部署只要執行一次 `setupAll()` 就會把所有排程裝好（已存在的不動） |
| ⏰ 到點提醒 | 提醒時間一到，後台每 10 分鐘檢查一次：有設定 Telegram 就傳訊息並附「✅ 完成／⏰ 延後 1 小時」按鈕（按鈕約 1 分鐘內生效，需先執行 `setupTelegramPoll()`）；沒設定或傳失敗才寄 Email |
| ⚠️ 出錯通知 | 每日簡報、提醒、Telegram 等排程出錯時，自動傳 Telegram（沒設定就寄 Email），同一項 6 小時內不重複，訊息會遮掉網址與金鑰。另可執行 `setupHealthCheck()`：每天 8:30 檢查今天的簡報有沒有產生、核心排程有沒有被刪掉，有問題才通知。可用 `testErrorReport()` 測試 |
| 🌅 每日簡報 | 每天早上 7 點自動寄「Ybot 每日簡報」：今日行程、🔴🟠🟢 優先分級的待辦、未讀信件重點、AI 個人化提醒 |
| 🌅 Telegram 晨報 | 每日簡報產生時，同步把精簡版傳到 Telegram：天氣、撞期、今明行程、🔴🟠待辦、帳單、Ybot 的話（不含新聞與信件寄件者）。需先設定 Telegram（`setTelegramConfig`＋`findTelegramChatId`），沒設定就只寄 Email |
| 📈 台股持股摘要 | 選填。在 Apps Script 執行 `setStockConfig('台股同步後台網址','密碼')`，晨報（Email 與 Telegram）會多一行「持股 N 檔、以昨收計總未實現損益 %」，只算彙總、不輸出每檔股數與成本。可執行 `testStockSummary()` 測試。也可改成直接讀自己的持股 Sheet（不需要同步後台與金鑰）：執行 `setStockSheet('試算表ID')`，會自動找第一列有 code／qty／cost 的分頁 |
| 🎯 優先分級 | 待辦／提醒自動分成 🔴今天必須／🟠建議今天／🟢可延後，規則先判斷到期日，AI 只負責「升級」看起來緊急但沒填到期日的項目 |
| 🌙 晚間彙整 | 晚上 8 點檢查是否還有 🔴🟠 未處理事項，**只有真的有事才寄信**，沒事就不打擾 |
| 🔗 整合其他 App | 可串接 [remediation-system](https://github.com/cyysongyy/remediation-system) 的 `remediation-backend.gs`／`health-backend.gs`，對話與簡報一併帶入考卷批改、健康預測的最新摘要 |
| 🧩 我的其他 App | 「設定 → 我的其他 App」可自由新增任何你自建的 App（名稱＋網頁網址，選填後台 API 網址），在對話快捷列一鍵開啟，Ybot 也會知道這些 App 的存在 |
| 🏫 校長助理（內嵌） | 點首頁「校長助理」區塊的標題，直接在 Ybot 內開啟（☰ 選單裡的項目已拿掉） [principal-assistant](https://cyysongyy.github.io/principal-assistant/)（同網域 iframe，第一次點開才載入）；AI 金鑰與課表資料原本就與它共用。登入或畫面異常時可按「↗ 新視窗開啟」 |
| 💡 心法同步 | 校長助理「想法與心法」裡的每一則（主題、一句心法、原文）會自動匯入 Ybot 的 💡 心法：筆記顯示一句心法與 🏫 主題標籤，原文收在「看原文」。單向匯入、不會重複；在 Ybot 刪掉的不會再匯回來，校長助理那邊刪除也不會連動刪 Ybot |
| 🔁 心法雙向同步 | 你在 Ybot 新增／修改／刪除的心法，也會寫進校長助理的想法與心法（以 `yid` 辨識、不會來回重複），讓它的 AI 一併參考。校長助理來源的心法不會被改回去 |
| 🧠 心法小幫手 | 筆記頁切到「💡 心法」會出現：📅 本週回顧、🧭 主題整理、以及「問我的心法」輸入框。按下才把心法送給你設定的 AI，不自動送、不儲存結果 |
| 🏫 首頁「校長助理」卡 | 首頁顯示校長助理今天／明天的手動記事與今日代課（讀同網域資料，不需雲端）。對話本來就會帶入這些資料 |
| 🧩 其他 App 分頁 | 選單 →「🧩 其他 App」：用「設定 → 我的其他 App」的清單，點一下就在 Ybot 內開啟（同網域保證可內嵌，其他網站被擋時用「新視窗開啟」） |

---

## 📁 檔案說明

```
index.html                  ← Ybot 個人助理主程式（單一 HTML 檔，無需安裝）
ybot-backend.gs              ← Google Apps Script 後台（選填）
ybot-icon.svg                ← App 圖示
ybot-manifest.webmanifest    ← PWA manifest
```

---

## 🔗 資料串接方式

- **行程／信件**：由 `ybot-backend.gs`（Google Apps Script）透過 `CalendarApp` / `GmailApp` 讀取你自己 Google 帳號的資料，只回傳給你自己部署的前端。
- **其他系統**：在 Ybot「設定 → 整合其他系統」填入 `remediation-backend.gs`／`health-backend.gs` 的部署網址，Ybot 後台會伺服器對伺服器彙整近期成績/迷思概念、最新健康分與生理年齡等摘要。
- **其他 GitHub repo 的自建 App**（例如 `principal-assistant`、`micro-politics`、`5-steps-rehab-for-footdrop`）：在「設定 → 我的其他 App」填入名稱與網址，預設已帶入這幾個。若該 App 之後也部署了 Apps Script 後台，把後台網址填進「後台 API 網址」欄位，Ybot 每日簡報與對話會嘗試以 `?action=all` 拉取摘要（best-effort，讀不到會自動略過，不影響其他資料）。
- **生活瑣事**：直接在「📝 待辦與筆記」輸入，Ybot 對話時會一併參考。

---

## ☁️ 雲端後台與自動化（`ybot-backend.gs`）

1. 開啟一份 Google 試算表 → **擴充功能** → **Apps Script**
2. 貼上 `ybot-backend.gs` 的內容（取代原有內容）
3. 執行一次 `setupDailyBrief()`（授權後排程每日 7 點自動簡報，含 🔴🟠🟢 優先分級）
4. 再執行一次 `setupReminderWatch()`（排程每 30 分鐘檢查一次到點提醒）
5. 再執行一次 `setupEveningDigest()`（排程晚上 8 點檢查，只有還有未處理事項才寄信）
6. **部署** → 新增部署作業 → 網頁應用程式
   - 以下列身分執行：**我（Me）**
   - 誰可以存取：**所有人（Anyone）**
7. 複製部署網址 → 回到 `index.html`：**⚙️ 設定 → 雲端後台** → 貼上網址 → **🔌 測試連線**

> ⚠️ 因為要讀取 Gmail／日曆，**重新部署後首次執行會要求你額外授權**，請同意（僅你本人帳號讀取，資料只回傳給你自己部署的前端，不經第三方伺服器）。

**AI 個人化簡報（選填）**：在 Apps Script 編輯器執行一次 `setAiConfig('gemini','你的KEY')`（或 `'openai','sk-...'`），金鑰存於 Script Properties；之後每日簡報會附上 AI 生成的「今日提醒」，AI 也會幫忙把「沒填到期日但內容看起來緊急」的項目升級到 🔴/🟠（沒把握就不會動，避免亂猜）。未設定 AI Key 時，優先分級仍會照到期日的規則正常運作，只是不會有「今日提醒」文字與升級判斷。

---

## 💾 資料儲存說明

- **本機模式**：待辦／筆記與對話紀錄預設存於瀏覽器 `localStorage`，清除瀏覽器資料會遺失
- **雲端模式**：設定 GAS 後台後可同步至 Google 試算表，跨裝置查看
- **隱私保護**：AI Key 僅存本機、直接呼叫 Gemini / OpenAI / NVIDIA API，不經過任何第三方伺服器；雲端後台為選填，資料只存在你自己的 Google 試算表

---

## 👤 關於

本系統由 Young Chen 開發 · 2026

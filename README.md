# 班級時光相簿（Cloudflare 版）

每位老師部署一份屬於自己的相簿網站，資料各自獨立。
- 網頁：Cloudflare Workers（含靜態網頁）
- 相簿設定、家長代碼：D1 資料庫
- 照片檔案：R2 儲存空間

## 方法 A：用「Deploy to Cloudflare」按鈕（推薦，不用裝任何軟體）

### 第一位（提供者）要做的事
1. 註冊 GitHub 帳號（github.com）。
2. 建立一個新的 **公開（Public）** 儲存庫，名稱例如 `class-album`。
3. 把本資料夾所有檔案上傳到這個儲存庫（網頁上按 Add file → Upload files，拖曳進去即可）。
4. 把下面的網址中的 `你的帳號` 換成您的 GitHub 帳號，就是給其他老師的「一鍵部署連結」：
   `https://deploy.workers.cloudflare.com/?url=https://github.com/你的帳號/class-album`

### 每位老師（使用者）要做的事
1. 註冊 Cloudflare 帳號（cloudflare.com）與 GitHub 帳號。
2. 開啟「一鍵部署連結」，依畫面指示登入並授權。Cloudflare 會把程式複製到您的 GitHub，並自動建立資料庫與照片儲存空間。
3. 部署完成後，Cloudflare 會給您一個網址（形如 `class-album.xxx.workers.dev`），打開它。
4. **第一次打開會出現設定畫面**：輸入班級名稱、相簿標題與管理員密碼，完成後就能使用。
5. 登入管理後台 → 家長代碼管理 → 建立代碼，把代碼發給家長。

> 如果部署時要求您啟用 R2（照片儲存），請依畫面指示完成；R2 可能需要綁定付款方式，請以 Cloudflare 官方頁面說明的免費額度與條件為準。

## 方法 B：用電腦指令（熟悉終端機的人）
```
npm install
npx wrangler login
npx wrangler deploy
```
第一次部署時，若 D1 或 R2 尚未建立，wrangler 會提示您建立或自動建立。

## 常見問題
- **忘記管理員密碼**：到 Cloudflare 後台 → Storage & Databases → D1 → class-album-db → 在 Console 執行 `DELETE FROM kv WHERE k='pw';`，重新打開網站會再次出現設定畫面（相簿與照片不會消失）。
- **想換網址**：Cloudflare 後台 → Workers → class-album → Settings → Domains & Routes。
- **自動清理**：回收站超過 30 天的照片與相簿，每天凌晨 3 點（台灣時間）自動永久刪除。
- **備份**：照片在 R2、設定在 D1，都可以在 Cloudflare 後台匯出。

## 安全說明
- 管理員密碼以雜湊方式儲存，登入狀態使用簽章 Cookie；
- 登入連續失敗 5 次會鎖定 1 分鐘；
- 班級限定相簿的照片，沒有登入無法讀取；上傳、下載、刪除權限都由伺服器檢查。

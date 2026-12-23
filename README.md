# 狼人殺：手機當法官

1. `npm install`（只需一次），然後 `npm start`
2. 這台電腦開啟 http://localhost:3000/host 當公共螢幕，喇叭開大聲
3. 玩家連同一個 Wi‑Fi，掃 QR code 加入，依座位排好座號
4. 主持畫面按「開始遊戲」

- 試玩：另開終端機執行 `npm run bots -- 7`，加入 7 位模擬玩家
- 規則測試：`npm test`
- 規則在 `game.js`，連線在 `server.js`，畫面在 `public/`

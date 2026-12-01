# 后端 API 契约

后端默认监听 `http://127.0.0.1:8787`（`HOST` / `PORT` 可覆盖），前端用 `VITE_API_BASE_URL` 指向它。
所有响应都是 JSON；错误统一为：

```json
{ "error": { "code": "NOT_LOGGED_IN", "message": "请先登录美团经营宝" } }
```

## 登录态与权限

| 状态 | `GET /api/auth/session` | 只读接口（overview/stores/…） | `POST /api/sync` |
| --- | --- | --- | --- |
| `none`（没登录过） | `loggedIn:false, status:"none"` | **401 NOT_LOGGED_IN** | 401 |
| `expired`（会话失效） | `loggedIn:false, status:"expired"` | **200**（返回最后一次快照，前端显示失效横幅） | **409 NEEDS_REAUTH** |
| `active` | `loggedIn:true` | 200 | 202 |

错误码：`NOT_LOGGED_IN(401)`、`NEEDS_REAUTH(409)`、`SYNC_IN_PROGRESS(409)`、`BAD_REQUEST(400)`、
`INVALID_CREDENTIALS(401)`、`CHALLENGE_EXPIRED(410)`、`NOT_SUPPORTED(501)`、`UPSTREAM_FAILED(502)`、`LOGIN_PAGE_CHANGED(502)`、
`UNAUTHORIZED(401)`、`BAD_ORIGIN(403)`、`BAD_HOST(403)`（后三个见下节「本地访问与鉴权」）。

## 本地访问与鉴权

后端握着真实的经营宝会话，又跑在 `127.0.0.1` 上，本机任何网页/进程都能连它，所以有三道闸门
（`server/src/security.ts`，除 `/api/health` 外全部生效）：

| 闸门 | 规则 | 挡什么 |
| --- | --- | --- |
| Host | 只接受 `127.0.0.1` / `localhost` / `[::1]`，否则 `403 BAD_HOST` | DNS rebinding：外部域名解析到 127.0.0.1 时 Host 是攻击者域名 |
| Origin | 带了 Origin 就必须在 `config.allowedOrigins` 里，否则 `403 BAD_ORIGIN` | 跨站读取 / CSRF：任何非本项目前端发起的浏览器请求 |
| 令牌 | 没有 Origin 的客户端必须带 `x-api-token`（也接受 `Authorization: Bearer` 或 `?token=`），否则 `401 UNAUTHORIZED` | 本机其他用户、无关程序、误连端口的工具 |

令牌怎么拿到：

- **桌面端**：主进程读数据目录里的 `api-token`，经 preload `desktop.apiToken()` 交给渲染层；
- **Web（`pnpm dev` / `pnpm preview`）**：Vite 插件把同一文件注入成 `<meta name="api-token">`；
- **脚本/curl**：直接读文件，`scripts/lib/runtime.mjs` 的 `apiFetch()` 已经封装好
  （候选顺序：`API_TOKEN` 环境变量 → `DATA_DIR/api-token` → `.data-verify/api-token` → `%LOCALAPPDATA%\dental-ops\api-token`）。

```bash
TOKEN=$(cat "$LOCALAPPDATA/dental-ops/api-token")
curl -s -H "x-api-token: $TOKEN" http://127.0.0.1:8787/api/stores
```

`/api/events`（SSE）用 `?token=` 传令牌——`EventSource` 不能自定义请求头；它也只在 Origin 命中白名单时才回显
`Access-Control-Allow-Origin`，不再回显任意来源。

> 边界说明：同一 Windows 用户下的进程本来就能直接读 SQLite 与会话备份，令牌挡不住这种同级访问；
> 它是为了挡住跨站网页、本机其他用户与无关程序，也为将来后端离开本机做准备。不要把它当多用户鉴权用。

## 认证

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/auth/session` | 当前登录态（含账号名、最近登录/保活时间） |
| POST | `/api/auth/qr` | 开始扫码登录，返回 `{ challengeId, image, expiresAt }`（`image` 是 data URL） |
| GET | `/api/auth/qr/:id` | 轮询二维码状态：`pending / scanned / confirmed / expired / failed`；`confirmed` 时后端已写入登录态 |
| POST | `/api/auth/password` | `{ account, password }` → `{ status:"ok" }` 或 `202 { status:"challenge", challengeId, type, image?, hint }` |
| POST | `/api/auth/challenge/:id` | `{ code }` 提交图形/短信验证码，可多次往返 |
| POST | `/api/auth/logout` | 清会话 + storageState，204 |
| POST | `/api/auth/_debug/expire` | **仅 mock 数据源**：把会话标记为失效，供验收脚本演练「失效→一键恢复」 |
| POST | `/api/auth/_debug/fail-sync` | **仅 mock 数据源**：伪造一次失败的同步，供验收脚本演练「告警条→同步恢复」 |

> 两个 `_debug` 接口只在 `DATA_SOURCE=mock` 下可用，真实数据源返回 `501 NOT_SUPPORTED`。

```bash
curl -s -X POST http://127.0.0.1:8787/api/auth/qr -H 'Content-Type: application/json' -d '{}'
curl -s http://127.0.0.1:8787/api/auth/qr/<challengeId>
```

## 只读数据

| 方法 | 路径 | 返回要点 |
| --- | --- | --- |
| GET | `/api/overview?range=today\|7d\|30d` | `{ range, sub, kpis, stores, trend:{points,weekendDates}, updatedAt, partial }` |
| GET | `/api/stores` | `{ items, settings, syncLog, priceDiffs, updatedAt }` |
| GET | `/api/schedule?day=-1\|0\|1` | `{ day, label, weekday, capacity, pending, pendingTotal, cancelReasons, stats, updatedAt }` |
| GET | `/api/reviews?status=pending\|replied&store=` | `{ items, summary, dist, reasons, updatedAt }` |
| GET | `/api/products` | `{ items, updatedAt }` |
| GET | `/api/prices` | `{ stores, storeNos, rows, diffs, maxGap, updatedAt }` |

字段定义见 `shared/domain.ts`（前端与后端共用同一份）。

## 元信息与同步

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | `{ ok, version, dataSource, dbPath, now }` |
| GET | `/api/meta` | `{ dataSource, adapterVersion, session, needsReauth, lastSync, storeCount, warnings, generatedAt }` |
| POST | `/api/sync` | 触发一次同步，202 `{ runId, status:"running", modules }`；已登录才可用 |
| GET | `/api/sync/:id` | 轮询同步结果：`running / done / failed` + 每个模块的 `rawCount / error / warnings` |
| GET | `/api/events` | SSE：每 15s 推一次登录态（可用来做全局失效提醒） |

同步是「后台任务 + 轮询」：`POST /api/sync` 立即返回，`GET /api/sync/:id` 拿到每个模块的结果。
失败模块会在 `modules[].error` 里说明原因，前端直接展示，不会静默。

## 数据源

| `DATA_SOURCE` | 行为 |
| --- | --- |
| `mock`（默认） | 启动时用 `shared/seed.ts` 灌快照；登录走演示 provider（可「模拟扫码成功」）；同步只重建快照。数据目录默认 `dental-ops\mock`，与真实通道隔离 |
| `merchant-web` | 登录走真实 Chromium + 经营宝；同步调用 `server/src/collectors/*`。数据目录默认 `dental-ops`，采集器未实现的模块返回空态而不是假数据 |

## 会话与持久化

- 登录态存 SQLite（`kv:session`），服务重启自动恢复；
- 真实通道额外持久化浏览器 profile 与 `storageState`（`dataDir/accounts/default.json`），
  profile 丢失时用 storageState 自动恢复；
- 保活：每 `KEEPALIVE_MIN`（默认 5）分钟访问一次经营宝，连续 3 次失败才置失效；
- 定时同步：每 `SYNC_INTERVAL_MIN`（默认 15）分钟，仅在 `active` 状态执行。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | 监听地址 |
| `DATA_DIR` | 真实通道：`%LOCALAPPDATA%\dental-ops`；mock：`%LOCALAPPDATA%\dental-ops\mock` | SQLite、浏览器 profile、storageState。两种数据源默认各用一个目录，mock 的定时同步不会覆盖真实快照 |
| `DATA_SOURCE` | `mock` | 见上表 |
| `KEEPALIVE_MIN` | `5` | 保活间隔 |
| `SYNC_INTERVAL_MIN` | `15` | 定时同步间隔 |
| `MERCHANT_HEADFUL` | `0` | 设 `1` 时有头浏览器（排障/M0 用） |
| `MERCHANT_BROWSER_CHANNEL` | `msedge` | Playwright channel（msedge/chrome） |
| `MERCHANT_LOGIN_URL` | 经营宝登录页 | 覆盖登录入口 |

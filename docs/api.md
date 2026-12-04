# 后端 API 契约

后端默认监听 `http://127.0.0.1:8787`（`HOST` / `PORT` 可覆盖），前端用 `VITE_API_BASE_URL` 指向它。
所有响应都是 JSON；错误统一为：

```json
{ "error": { "code": "NOT_LOGGED_IN", "message": "请先登录美团经营宝" } }
```

## 登录态与权限

| 状态 | `GET /api/auth/session` | 数据读取接口（overview/stores/…） | `POST /api/sync` |
| --- | --- | --- | --- |
| `none`（没登录过） | `loggedIn:false, status:"none"` | **401 NOT_LOGGED_IN** | 401 |
| `expired`（会话失效） | `loggedIn:false, status:"expired"` | **200**（返回最后一次快照，前端显示失效横幅） | **409 NEEDS_REAUTH** |
| `active` | `loggedIn:true` | 200 | 202 |

错误码：`NOT_LOGGED_IN(401)`、`NEEDS_REAUTH(409)`、`SYNC_IN_PROGRESS(409)`、`BAD_REQUEST(400)`、
`CONFLICT(409)`、`IRREVERSIBLE(409)`、`INVALID_CREDENTIALS(401)`、`CHALLENGE_EXPIRED(410)`、`NOT_SUPPORTED(501)`、`UPSTREAM_FAILED(502)`、`LOGIN_PAGE_CHANGED(502)`、
`UNAUTHORIZED(401)`、`BAD_ORIGIN(403)`、`BAD_HOST(403)`（后三个见下节「本地访问与鉴权」；`CONFLICT`/`IRREVERSIBLE` 见「写操作与撤销」）。

## 本地访问与鉴权

后端握着真实的经营宝会话，又跑在 `127.0.0.1` 上，本机任何网页/进程都能连它，所以有三道闸门
（`server/src/security.ts`，除 `/api/health` 外全部生效）：

| 闸门 | 规则 | 挡什么 |
| --- | --- | --- |
| Host | 只接受 `127.0.0.1` / `localhost` / `[::1]`，否则 `403 BAD_HOST` | DNS rebinding：外部域名解析到 127.0.0.1 时 Host 是攻击者域名 |
| Origin | 带了 Origin 就必须在 `config.allowedOrigins` 里，否则 `403 BAD_ORIGIN` | 跨站读取 / CSRF：任何非本项目前端发起的浏览器请求 |
| 令牌 | 没有 Origin 的客户端必须带 `x-api-token`（也接受 `Authorization: Bearer` 或 `?token=`），否则 `401 UNAUTHORIZED` | 本机其他用户、无关程序、误连端口的工具 |

令牌怎么拿到（都以「正在运行的后端」为准：`/api/health` 免令牌，它返回的 `dbPath`
就是后端实际用的数据目录，`api-token` 与 `app.db` 同目录；后端没起来时才按目录猜）：

- **桌面端**：主进程读这个文件，经 preload `desktop.apiToken()` 交给渲染层；
- **Web（`pnpm dev` / `pnpm preview`）**：Vite 插件把它注入成 `<meta name="api-token">`；
- **脚本/curl**：`scripts/lib/runtime.mjs` 的 `apiFetch()` 已经封装好
  （候选顺序：`API_TOKEN` 环境变量 → 运行中后端的 dbPath 同目录 → `API_TOKEN_FILE` →
  `DATA_DIR/api-token` → `.data-verify/api-token` → `%LOCALAPPDATA%\dental-ops\api-token` →
  `%LOCALAPPDATA%\dental-ops\mock\api-token`）。

注意 mock 与真实通道是**两份令牌**：mock 后端（默认的 `pnpm api`）数据目录是
`%LOCALAPPDATA%\dental-ops\mock`，真实通道（`pnpm api:real`）才是根目录。拿错一份就是 401。

```bash
# mock 后端（真实通道把路径里的 mock\ 去掉）
TOKEN=$(cat "$LOCALAPPDATA/dental-ops/mock/api-token")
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
| POST | `/api/auth/_debug/reset` | **仅 mock 数据源**：清空快照/审计/本地设置并重新 seed，让验收脚本每次从确定状态开始 |

> 两个 `_debug` 接口只在 `DATA_SOURCE=mock` 下可用，真实数据源返回 `501 NOT_SUPPORTED`。

```bash
curl -s -X POST http://127.0.0.1:8787/api/auth/qr -H 'Content-Type: application/json' -d '{}'
curl -s http://127.0.0.1:8787/api/auth/qr/<challengeId>
```

## 数据读取

| 方法 | 路径 | 返回要点 |
| --- | --- | --- |
| GET | `/api/overview?range=today\|7d\|30d&storeId=` | `{ range, sub, kpis, stores, trend:{points,weekendDates}, updatedAt, partial, scope? }` |
| GET | `/api/stores` | `{ items, settings, syncLog, priceDiffs, updatedAt }` |
| GET | `/api/schedule?day=-1\|0\|1` | `{ day, label, weekday, capacity, pending, pendingTotal, cancelReasons, stats, updatedAt }` |
| GET | `/api/reviews?status=pending\|replied&storeId=` | `{ items, summary, dist, reasons, updatedAt }` |
| GET | `/api/products` | `{ items, updatedAt }` |
| GET | `/api/prices` | `{ stores, storeNos, rows, diffs, maxGap, updatedAt }` |

字段定义见 `shared/domain.ts`（前端与后端共用同一份）。

### 按门店筛选

前端侧栏的「当前店铺」是全局筛选，接口层用 `storeId`（门店 id，来自 `/api/stores` 的 `items[].id`）：

- `/api/overview?...&storeId=`：`kpis/stores/trend/sub` 都按该店收敛，并返回
  `scope: { storeId, storeName, metrics, trend }`。
  - `metrics=false` 表示该时间范围经营宝没有门店维度指标（真实通道目前只有近 7 天采集了门店维度），
    此时 `kpis` 是 4 张 `—` 占位卡、`stores` 为空，不会退回全部门店数字。
  - `trend=false` 表示暂无单店趋势（真实通道尚未按店采集趋势）。
  - `storeId` 不存在或已下线：`400 BAD_REQUEST`。
- `/api/reviews?status=...&storeId=`：`items/summary/dist/reasons` 按店收敛。
  真实通道的按店汇总由评价采集器用「门店评分排行 + 已抓评价列表」在同步时算好（`reviews:meta.byStore`），
  不额外请求；旧快照没有 `byStore` 时按筛选后的列表重算。
  旧参数 `store=<门店名>` 仍兼容，但新代码统一用 `storeId`。
- 不带 `storeId` 时所有接口与原来完全一致。
- 该筛选不新增任何经营宝请求；真实通道的「今日/近 30 天 + 单店」会在下次采集扩展前显示明确的空态。

## 写操作与撤销

写操作分两类：

| 类别 | 含义 | 走哪 | 审计 | 可撤销 |
| --- | --- | --- | --- | --- |
| 本地配置 `kind=local` | 只存在本机：营业设置、评价提醒、回复模板、回复草稿 | `PUT /api/settings/*` | 否 | 不涉及撤销，随时可改回 |
| 业务修改 `kind=upstream` | 回复评价、改价、上下架、接单开关、新建/编辑套餐 | `POST /api/writes/:op` | 是（`mutation` 表） | mock：是；真实通道：否 |

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/writes/capabilities` | `{ dataSource, recordedUpstream, totalUpstream, items }`；真实通道未录制的操作 `enabled:false` 且带 `disabledReason` |
| GET | `/api/writes?limit=50&module=&status=` | `{ items, undoableCount }`，按时间倒序，逐条带 `undoable / undoBlockedReason` |
| POST | `/api/writes/:op` | 执行业务修改，返回 `{ records, result? }` |
| POST | `/api/writes/:id/undo` | 撤销（仅 mock），返回 `{ record, original }` |

操作 id：`review.reply`、`review.batch-reply`、`store.accepting`、`product.create`、`product.update`、
`price.update`、`price.align`。入参与校验：

| op | 入参 | 校验 |
| --- | --- | --- |
| `review.reply` | `{ reviewId, text }` | 文案 1–1000 字；评价不存在 400；已回复 409 `CONFLICT` |
| `review.batch-reply` | `{ reviewIds: string[], text }` | 1–50 条、不得重复；mock 一次原子写（1 条审计），真实通道逐条提交 |
| `store.accepting` | `{ storeId, accepting }` | 门店必须存在；状态未变化 400 |
| `product.create` | `{ name, description?, price, stock?: number\|null, storeIds?: string[] }` | 名称 1–60 字；价格/库存 0–1,000,000；同时新增 `prices` 行 |
| `product.update` | `{ productId, name?, description?, price?, stock? }` | 改名称会同步价格行名称；库存 <10 记为 `low` |
| `price.update` | `{ rowId, store, price: number\|null }` | `null` = 未上架；**基准店不能下架**（400）；同步 `products[].coverage` |
| `price.align` | `{ store?: string }` | 省略 = 全部门店；基准店传进来 400；没有差异 400 |

撤销语义（`POST /api/writes/:id/undo`）：

1. 记录不存在 400；`dataSource !== 'mock'` 或 `reversible=false` → **409 `IRREVERSIBLE`**；
   `status !== 'applied'` → **409 `CONFLICT`**（已撤销过）。
2. 冲突判定：按 `at,rowid` 遍历所有 `applied` 的 mock 记录，算出每个快照 key 的**最后写入者**；
   该记录必须是最新写入者，且当前快照值与 `patches_after` 深比较一致。否则 **409 `CONFLICT`**
   （「这条操作之后又有新的修改，请先撤销后面的操作」）。
3. 通过后写回 `patches_before`，原记录置 `undone`，并新增一条 `op: "system.undo"`、`reversible: false` 的审计。

真实通道（`DATA_SOURCE=merchant-web`）：

- 写接口走「录制 → 回放」：`server/src/merchant/write-endpoints.json` 里默认 `enabled:false`，
  未录制时 `POST /api/writes/:op` 返回 **501 `NOT_SUPPORTED`**（文案就是 `disabledReason`），**不产审计**；
  当前已录制 1/7：`review.reply` → `POST /review/app/reply/ajax/reviewreply`（详见 `docs/write-mode.md`）；
- 会话非 `active` → **409 `NEEDS_REAUTH`**（本地设置仍是 200）；
- 提交失败 → 落一条 `failed` 审计并返回 **502 `UPSTREAM_FAILED`**；
- 30s 超时、两次提交间隔 ≥1.2s、**绝不自动重试**；
- 真实记录 `reversible:false`，撤销接口返回 `IRREVERSIBLE`。

```bash
TOKEN=$(cat "$LOCALAPPDATA/dental-ops/mock/api-token")
curl -s -H "x-api-token: $TOKEN" http://127.0.0.1:8787/api/writes/capabilities
curl -s -X POST -H "x-api-token: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"reviewId":"r1","text":"很抱歉让您久等了"}' http://127.0.0.1:8787/api/writes/review.reply
curl -s -X POST -H "x-api-token: $TOKEN" -H 'Content-Type: application/json' -d '{}' \
  http://127.0.0.1:8787/api/writes/<recordId>/undo
```

## 本地设置

只存在本机（SQLite `kv:settings:ops`），**不写快照、不进审计**，两种数据源都可用。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/settings` | `{ stores, reviews: { notice, templates, drafts } }` |
| PUT | `/api/settings/stores` | `{ businessHours?, cutOffMinutes?, alertBadReview?, followBasePrice? }`（分钟 0–240） |
| PUT | `/api/settings/reviews/notice` | `{ enabled?, newReview?, badReview?, dailyDigest? }` |
| PUT | `/api/settings/reviews/templates` | `{ items: ReplyTemplate[] }`：≤20 条，名称 ≤20 字、内容 ≤500 字，缺 `id` 自动生成 |
| PUT | `/api/settings/reviews/drafts/:reviewId` | `{ text }`：≤2000 字，`reviewId` 必须存在于当前评价快照；空文本等于删除 |
| DELETE | `/api/settings/reviews/drafts/:reviewId` | 删除草稿（防抖后的幂等操作） |

`/api/stores` 的 `settings` 字段读的就是这里的本地值（缺省回落到快照/内置默认）。
发布回复成功时服务端会删掉该评价的草稿；撤销回复不会恢复草稿（草稿是本地便利数据，不参与业务补丁）。

## 报表导出

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/reports/overview.csv?range=today\|7d\|30d&storeId=` | `text/csv; charset=utf-8`，带 BOM（Excel 直接打开不乱码） |

列：门店、店号、区域、评分、曝光人数、曝光访问率(%)、访问人数、核销额(元)、已核销券、待使用券、已退款券。
导出不改变任何状态，不审计、没有撤销语义。

## 调试重置（仅 mock）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/_debug/reset` | 清空快照、`mutation` 审计与本地设置，然后重新 seed；`DATA_SOURCE=merchant-web` 返回 501 |


## 元信息与同步

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | `{ ok, version, dataSource, dbPath, now }` |
| GET | `/api/meta` | `{ dataSource, adapterVersion, session, needsReauth, lastSync, storeCount, warnings, generatedAt }` |
| POST | `/api/sync` | 触发一次同步，202 `{ runId, status:"running", modules }`；已登录才可用 |
| GET | `/api/sync/:id` | 轮询同步结果：`running / done / failed` + 每个模块的 `rawCount / error / warnings` |
| GET | `/api/events` | SSE：每 15s 推一次登录态（可用来做全局失效提醒） |
| GET | `/api/diagnostics` | 诊断信息：数据目录/日志路径、会话、审计条数、已录制写接口、最近同步、进程信息（界面「诊断」入口用） |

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

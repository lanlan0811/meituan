# 经营宝接入地图（M0 探测结果模板）

> 状态：**未联调**。本文件是 M0 阶段的执行清单与产出模板；等你登录一次经营宝后，
> 我会把真实 URL / 响应结构 / 选择器填进来，再据此补 `server/src/collectors/`。

## 1. 为什么要先探测

经营宝（`e.dianping.com/app/merchant-platform`）是登录后的 SPA：

- 内部 XHR 带 `mtgsig` 动态签名，签名由页面自己的 JS 生成 → 我们不逆向，改用「真实页面 + 拦截响应」；
- 登录页与后台 DOM 结构没有公开文档，选择器必须实测；
- 部分数据（团购商品、价格、库存）可能不在经营宝，而在美团商家后台 `e.meituan.com`；
- 需要确认「5 家门店是否在同一经营宝账号下」「是主账号还是子账号」。

## 2. M0 执行步骤（需要你配合登录一次）

1. `pnpm probe:merchant`：会打开一个**有头** Chromium（能看到真实浏览器窗口），自动记录所有经营宝/美团的 JSON 响应。
2. 在窗口里登录经营宝（扫码或账号密码），**这一步只做一次**。
3. 依次打开：交易分析、评价管理、商品管理、预约管理、门店管理（有哪个点哪个），每个页面切一次「今日 / 近 7 天 / 近 30 天」。
4. 回到终端按 `Ctrl+C`，结果写到 `docs/probe/merchant-<时间戳>.json`：
   - 每个响应的 URL、方法、状态码
   - 响应结构摘要（嵌套键名 + 类型，不含具体值）
   - `schemaHash`（后续用来检测接口改版）
   - 截断后的样例（token / sig 类字段已脱敏）
5. 我根据这份文件补 `server/src/collectors/*`，并在 `selectors.json` 里校准登录页选择器。
6. 分析：`pnpm analyze:probe` 会读最近的 probe 结果，生成 `docs/probe/analysis-<时间戳>.md`——
   去重后的接口清单（host/path/方法/命中次数/结构指纹）+ 按 7 个模块的候选归类，直接对着它填采集器。
7. 产出：本文件第 4 节的真实填写 + 每个模块的脱敏样例 JSON（放 `server/src/fixtures/`）。

## 3. 采集模块清单（按页面）

| 模块 | 经营宝页面（待填） | 目标数据 | 状态 |
| --- | --- | --- | --- |
| stores | 门店/店铺管理 | 门店名、店号、商圈、评分、授权到期、接单状态 | 待探测 |
| overview | 交易分析 / 首页概览 | 核销额、到店核销、新客占比、曝光、点击率、到店数、环比 | 待探测 |
| trend | 交易分析 | 按日核销额（14/30 天） | 待探测 |
| schedule | 预约/预订管理（若有） | 时段产能、待确认预约、取消原因 | 待探测（可能无此模块） |
| reviews | 评价管理 | 待回复/已回复、星级分布、差评归因 | 待探测 |
| products | 商品/团购管理 | 套餐名、售价、销量、库存、覆盖门店、状态 | 待探测（可能在 e.meituan.com） |
| prices | 门店价格矩阵 | 每个套餐 × 5 店的售价、是否上架 | 待探测 |

## 4. 探测记录（待填）

### 4.1 登录页

- 登录 URL：
- 二维码元素选择器：
- 二维码是否有有效期/自动刷新：
- 账号密码 tab 选择器：
- 账号输入框 / 密码输入框：
- 图形验证码选择器（图片 + 输入框）：
- 短信验证码触发条件：
- 滑块触发条件：
- 登录成功标志（URL / DOM）：
- 登录后能拿到哪些长有效期 Cookie（名称、Max-Age）：

### 4.2 接口

每个模块记录：

```
模块：
页面 URL：
请求 URL（含查询参数）：
方法：
响应关键字段：
分页参数：
备注（是否随日期范围变化、是否有权限限制）：
```

## 4.3 登录页实测（2026-12-01）

- PC 登录页：`ecom.meituan.com/bizaccount/login.html`，表单在 `epassport.meituan.com` iframe 里；
- 登录方式只有「账号登录 / 验证码登录 / 微信登录」，**没有美团 App 扫码**；
- 微信登录弹窗 `open.weixin.qq.com/connect/qrconnect`，二维码是 `img[src*='/connect/qrcode']`；
- 登录成功判定：URL 回到 `e.dianping.com/app/merchant-platform` 且存在 `dper` cookie；
- 详细流程见 `docs/login-flow.md`；演示模式的二维码是占位图，不能扫。

## 4.4 写接口录制（`pnpm probe:write`）

读接口靠采集器（同步时自动跑）；**写接口不能猜**，必须录一次真实操作再回放。

1. 启动录制（复用本机登录 profile，或 `MERCHANT_CDP_URL=http://127.0.0.1:9222` 复用已开的调试端口）：

   ```bash
   pnpm probe:write
   ```

2. 在打开的浏览器里登录经营宝，**一次只做一个写动作**，方便把请求和操作对上号：
   - 评价管理 → 回复一条评价 → 发布；
   - 门店管理 → 切一次接单开关；
   - 团购商品 → 改一次价 / 新建或编辑一个套餐。
3. 终端会实时打印候选请求（域名限定 `e.dianping.com` / `e.meituan.com`，只收非 GET 的 xhr/fetch）。
   `Ctrl+C` 输出 `docs/probe/write-<时间戳>.json`（token / sig 类字段已脱敏）。
4. 把候选填进 `server/src/merchant/write-endpoints.json`，把真实 id 换成占位符，再置 `enabled:true`：

   ```json
   {
     "review.reply": {
       "enabled": true,
       "method": "POST",
       "path": "/api/merchant/review/reply",
       "body": { "reviewId": "{{reviewId}}", "content": "{{text}}" },
       "note": "评价管理 → 回复 → 发布（2026-12-xx 录制）"
     }
   }
   ```

   可用占位符：`{{reviewId}}`、`{{text}}`、`{{storeId}}`、`{{storeNo}}`、`{{accepting}}`、
   `{{productId}}`、`{{name}}`、`{{description}}`、`{{price}}`、`{{stock}}`、`{{rowId}}`、`{{store}}`。
   只接受 `x-www-form-urlencoded` 的接口用 `"form": { "shopId": "{{storeId}}" }` 代替 `body`。
5. 保存即生效：`GET /api/writes/capabilities` 的 `recordedUpstream` 会立刻 +1，界面上对应按钮从禁用变为可用。
   **录制工具不会自动启用任何端点**，避免把探测流量当成正式写接口。

已录制的真实样例（2026-12-04，门店 500263599）：

```json
{
  "review.reply": {
    "enabled": true,
    "method": "POST",
    "path": "/review/app/reply/ajax/reviewreply?yodaReady=h5&csecplatform=4&csecversion=4.3.0",
    "body": {
      "clientType": 1,
      "platform": 0,
      "content": "{{text}}",
      "replyId": 0,
      "shopIdStr": "{{storeId}}",
      "reviewId": "{{reviewId:number}}",
      "userId": 0
    }
  }
}
```

注意两点：① 原 URL 里的 `mtgsig` 是页面 SDK 每次现签的，**不要写进模板**（写死即失效，伪造签名是红线）；
② `{{x:number}}` / `{{x:bool}}` 是类型标注，默认按字符串输出（`shopIdStr` 必须是字符串）。


## 5. 已知风险与对策

| 风险 | 对策 |
| --- | --- |
| 登录页改版 | 选择器全部在 `selectors.json` 里配多候选，改配置不改代码 |
| 接口字段变化 | 每个模块落 `raw_payload` + `schemaHash`，变化时前端提示「接口可能改版」 |
| 风控 / 账号风险 | 15 分钟低频、单并发；写操作串行、间隔 ≥1.2s、绝不自动重试；不做滑块自动化、不伪造签名 |
| 部分数据不在经营宝 | 前端对应卡片显示「该模块未接入」；预留 `e.meituan.com` 适配器 |
| 会话失效 | storageState + 持久化 profile + 5 分钟保活；失效时一键重新登录，数据不清空 |

## 6. 代码入口

- 登录编排：`server/src/auth/merchant.ts`（真实通道）、`server/src/auth/mock.ts`（演示通道）
- 浏览器管理：`server/src/merchant/browser.ts`
- 选择器：`server/src/merchant/selectors.json`
- 探测工具：`server/src/merchant/probe.ts`（`pnpm probe:merchant`）
- 写接口录制：`server/src/merchant/probe-write.ts`（`pnpm probe:write`）+ `write-endpoints.json`（回放模板）
- 写服务：`server/src/writes/`（操作定义、补丁计划、撤销审计、CSV 导出），见 `docs/write-mode.md`
- 采集器注册表：`server/src/collectors/registry.ts`（M0 前全部 `implemented: false`，同步时明确报错）
- 采集工具：`server/src/collectors/capture.ts`（等指定 URL 的 JSON 响应）、`schema.ts`（结构指纹）
- 同步编排：`server/src/sync.ts`
- 待补采集器：`server/src/collectors/<module>.ts`

## 9. 已抓到的真实接口（2026-12-01，CDP 实机操作）

用带 `--remote-debugging-port=9222` 的 Edge（`dental-ops` profile）接管页面后，去掉了 driver.js 引导遮罩，
点开菜单抓到以下真实接口（样本在 `docs/probe/mods-*.json` / `final-*.json`，均不入库）：

### 9.1 评价（微应用 `/vg-platform-reviewmanage/rating-management/index.html`）

| 接口 | 用途 | 关键字段 |
| --- | --- | --- |
| `GET /gateway/merchant/review/shop/dataList` | 门店维度评分概览 | `dpShopId, shopName, shopScore, newReviewCount, newGoodReviewCount, newBadReviewCount, badReviewReplyPercent` |
| `GET /gateway/merchant/review/overview` | 总评分/评价数 | `star, totalReviewCount, starInfo` |
| `GET /gateway/merchant/review/recentStats` | 近 7 天新增 | `newReviewCount, newGoodReviewCount, newBadReviewCount, badReviewReplyPercent` |
| `GET /gateway/merchant/review/list` | 评价列表（待回复/已回复） | `totalSize, reviewDetails[]` |
| `GET /gateway/merchant/review/aireply/status` | AI 回复状态 | `data` |
| `GET /comment/shoprank/shopranklist` | 店铺评分排名（含各星级条数） | `records[].shopId/shopName/score5/score4/score3/score2` |

### 9.2 团单（微应用 `/sc-react-apps/display-web/DealList`）

| 接口 | 用途 |
| --- | --- |
| `GET /gateway/v1/scp/dzbiz/api/merchant/united/product/list` | 商品列表（`productInfoVOList`，含价格/销量/门店） |
| `GET /gateway/v1/scp/dzbiz/api/merchant/united/dealgroup/queryDealCount` | 各状态数量（在线/审核/驳回/草稿/下线） |
| `GET /merchant/top/manage/btn/info` | 顶部按钮/新建能力 |
| `GET /gateway/v1/scp/dzbiz/api/merchant/united/product/checkSceneGrey` | 灰度开关 |

### 9.3 门店

| 接口 | 用途 |
| --- | --- |
| `GET /gateway/merchant/general/shoplist` | 门店列表（`shopInfoList[]`） |
| `GET /poi/merchant/dpecompc/shop/report/info` | 单店基础信息（`shopId/shopName/branchName/city/district`） |
| `GET /gateway/merchant/general/shopinfo` | 门店选择器（当前店/城市/权限） |

### 9.4 还没抓到的

- **交易分析 / 消费数据**：左侧「交易管理」点击后子菜单没有展开（疑似 hover 弹出层），需要再试；
- **预约管理**：当前账号的菜单里没有这一项（见 8.1 的账号问题）；
- 团单的「门店价格矩阵」：`product/list` 返回的是商品维度，是否带 5 店价格需进一步看分页/详情接口。



> 登录态：用户用 `pnpm probe:merchant` 登录过一次，profile 里的会话仍然有效，后续用 `pnpm discover:merchant` 复用了这份登录态（没有再次要求登录）。
> 原始数据：`docs/probe/discover-*.json`（93 条响应）、`docs/probe/deep-*.json`（33 个页面入口、1000+ 条响应）。这两个目录不入库。

## 8. 首轮真实探测记录（2026-12-01）

### 8.1 账号与门店（重要：和前端假设不一致）

- 商户账号：`dgshzy2025`（accountId `236548056`），`superAccount=true`、`showOrgTab=true`，是**连锁总部**账号，不是单店。
- 可见门店（`shopinfo` 返回，可能还有更多）：`东莞穗和医疗 · 东城店`（shopId `1286922295`）、`穗和医疗 · 健康管理中心 · 世博店`（shopId `1399370781`）。
- **前端目前写死「5 家门店」**，真实门店数需要改成动态读取（`/api/stores` 返回多少就渲染多少）。

### 8.2 菜单里实际存在的模块

从 `merchant/portal/menus` 拿到（节选，共 33 个入口）：

- 首页 / 经营评分
- 交易管理：团单管理（`sc-react-apps/display-web/DealList`）、货架管理、标品列表、我的标品
- 数据：交易分析、客流分析、消费数据、客资数据、推广数据、数据报表、核销及退款分析、店铺页热区、直播数据
- 评价：评价分析、门店评价、项目评价、门店排名、评价诚信
- 门店：门店信息、我的门店、批量门店管理、店铺入口图、店铺头图、门店资质、授权门店
- 订单：预付订单、订单纠纷、订单开票

**预约管理菜单确实存在**（用户截图确认：左侧有「预约管理」「医生及服务管理」），之前从菜单 JSON 里没解析到是因为菜单数据被截断；预约排期页可以有真实数据来源，只是接口尚未抓到。

### 8.3 卡点：微应用页面没抓到业务接口

直接打开 `sc-react-apps/display-web/DealList` 会被 302 到
`/app/merchant-platform/<pageId>?iUrl=<base64>`，即经营宝的壳页；壳页只发出了 portal / 菜单 / 埋点类请求
（`portal/menus`、`shopinfo`、`cityshop`、`catfront` 等），**没有出现团单、评价、交易的真实数据接口**。
说明业务数据在壳页里的微应用（iframe / 动态路由）里加载，需要下一步在壳页内真正点开菜单后再抓，
或者从壳页 DOM 里取到 iframe 的 `src` 再单独抓。

### 8.5 门店切换（重要）

首页左上角「门店名」可以打开门店选择器，账号下共 4 家门店：

- 东莞东城穗和妇科·生殖健康管理·产后修复
- 东莞东城穗和中医门诊
- 东莞穗和医疗（东城店）
- 穗和医疗·健康管理中心（世博店）

切换门店后经营宝会重置回工作台首页，所以采集必须按「切店 → 重新进入模块 → 抓包」的顺序循环。

### 8.4 下一步（M0 第二轮）

1. 在 `--headful` 下打开经营宝，点左侧菜单进入「交易分析 / 评价分析 / 团单管理」，等页面真正渲染出表格/图表；
2. 记录微应用 iframe 的 URL 和其数据接口（预计在 `mapi.dianping.com` / `e.dianping.com/gateway/...` 之类）；
3. 按真实结构补 `server/src/collectors/`，先做 `stores`（门店列表）→ `reviews`（评价）→ `overview/trend`（交易）→ `products/prices`（团单）；
4. 「预约排期」若确实没有来源，前端按「该模块未接入」展示，不再造假数据。

## 7. 写一个采集器的骨架（M0 后照这个补）

```ts
export const storesCollector: Collector = {
  module: 'stores',
  pagePath: '/app/merchant-platform/store',
  description: '门店列表',
  implemented: true,
  async collect({ page }) {
    const raw = await captureJson(page, 'stores', {
      urlPattern: /store\/list/,          // ← 用 probe 结果填
      action: () => page.goto('...'),      // ← 触发请求
    })
    const body = JSON.parse(raw.body) as StoreListResponse
    return {
      snapshots: [{ key: 'stores', value: mapStores(body) }],
      raw: [raw],
      warnings: [],
    }
  },
}
```

约定：

- 只写 `snapshots` 里已定义好的 key（见 `server/src/snapshots.ts`），前端 DTO 不用改；
- 每个采集器必须返回 `raw`，`sync.ts` 会落 `raw_payload` 并做 `schemaHash` 改版检测；
- 解析失败就抛错，`sync.ts` 会标记该模块失败并保留上次快照，不要返回空数组冒充成功。

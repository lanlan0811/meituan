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

## 5. 已知风险与对策

| 风险 | 对策 |
| --- | --- |
| 登录页改版 | 选择器全部在 `selectors.json` 里配多候选，改配置不改代码 |
| 接口字段变化 | 每个模块落 `raw_payload` + `schemaHash`，变化时前端提示「接口可能改版」 |
| 风控 / 账号风险 | 15 分钟低频、单并发、只读；不做滑块自动化、不伪造签名 |
| 部分数据不在经营宝 | 前端对应卡片显示「该模块未接入」；预留 `e.meituan.com` 适配器 |
| 会话失效 | storageState + 持久化 profile + 5 分钟保活；失效时一键重新登录，数据不清空 |

## 6. 代码入口

- 登录编排：`server/src/auth/merchant.ts`（真实通道）、`server/src/auth/mock.ts`（演示通道）
- 浏览器管理：`server/src/merchant/browser.ts`
- 选择器：`server/src/merchant/selectors.json`
- 探测工具：`server/src/merchant/probe.ts`（`pnpm probe:merchant`）
- 采集器注册表：`server/src/collectors/registry.ts`（M0 前全部 `implemented: false`，同步时明确报错）
- 采集工具：`server/src/collectors/capture.ts`（等指定 URL 的 JSON 响应）、`schema.ts`（结构指纹）
- 同步编排：`server/src/sync.ts`
- 待补采集器：`server/src/collectors/<module>.ts`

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

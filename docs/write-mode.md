# 写模式：模拟可撤销 / 真实不可撤销

本项目的写操作按「数据源」分成两套语义，界面和接口都会明确标出来：

| 数据源 | 徽标 | 写操作效果 | 能否撤销 |
| --- | --- | --- | --- |
| `mock`（默认） | 模拟数据 · 可撤销 | 只改本机 SQLite 快照，不碰美团 | 可以，任意历史记录（含批量）都能一键回滚 |
| `merchant-web` | 真实数据 · 不可撤销 | 通过**录制回放**调用经营宝写接口 | 不可以：接口返回 `IRREVERSIBLE`，UI 不提供按钮 |

## 1. 两类写操作

| 类别 | 含义 | 走哪个接口 | 审计 | 撤销 |
| --- | --- | --- | --- | --- |
| 本地配置 `kind=local` | 营业设置、评价提醒、回复模板、回复草稿 | `PUT /api/settings/*` | 不审计 | 不涉及「撤销」，直接改回去 |
| 业务修改 `kind=upstream` | 回复评价、批量回复、接单开关、新建/编辑套餐、改价、一键对齐 | `POST /api/writes/:op` | 写 `mutation` 表 | mock 可；真实不可 |

导出报表（`GET /api/reports/overview.csv`）不改变任何状态：不审计、没有撤销语义。

## 2. 操作矩阵

| op | 入口 | mock 行为 | 真实通道 | 撤销 |
| --- | --- | --- | --- | --- |
| `review.reply` | 评价抽屉「发布回复」 | pending → replied，同步 `reviews:meta`（replied +1、replyRate、byStore） | 需录制 | 可 |
| `review.batch-reply` | 「批量回复」抽屉（勾选 ≤50 条） | 一次原子写、1 条审计 | 逐条提交、逐条审计、失败即停 | 可（一次撤销全部） |
| `store.accepting` | 门店页「接单开关」 | 改 `stores[].accepting` | 需录制 | 可 |
| `product.create` | 商品页「新建套餐」 | 新增 `products` + 对应 `prices` 行 | 需录制 | 可 |
| `product.update` | 商品行「编辑」/ 库存预警「补货」 | 改名称/描述/售价/库存；改名同步价格行 | 需录制 | 可 |
| `price.update` | 价格矩阵单元格 | 改单店价；`null` = 未上架；同步 `coverage`；基准店改价同步 `basePrice` | 需录制，且依赖 `prices` 快照 | 可 |
| `price.align` | 「以基准店对齐」 | 全部列或当前筛选店一列，差异价 → `basePrice` | 同上 | 可 |

## 3. 撤销规则

1. **只允许撤销 mock 业务修改**。真实记录永久 `reversible=false`：接口返回 `IRREVERSIBLE`，UI 显示锁标记「不可撤销」。
2. **LIFO 安全**：同一份数据（快照 key）后面还有更晚的 `applied` 记录时，禁止撤销较早记录，
   提示「这条操作之后又有新的修改，请先撤销后面的操作」（`409 CONFLICT`）。
3. **数据漂移保护**：当前快照值与这条记录的 `after` 不一致（例如同步带来新数据）时同样拒绝撤销。
4. 撤销本身会写一条 `op: system.undo`、`reversible:false` 的审计；**它不能再被撤销**。
5. 重做 = 重新点一次操作（不做 redo 栈）。
6. mock 同步重放：`seedMockSnapshots()` 之后会按时间顺序重放仍 `applied` 的业务修改，
   所以「同步不会冲掉你的改动」，「撤销后再同步也不会被带回来」。
7. 撤销不恢复被删除的回复草稿（草稿是本地便利数据，不参与业务补丁）。

实现位置：`server/src/writes/service.ts`（`undo()` / `undoStates()` / `reapplyMockJournal()`）。

## 4. 数据流

```
页面 → useWriteAction → POST /api/writes/:op
                      → WriteService（串行队列，不拒绝）
                         ├─ zod 校验（400 且不落审计）
                         ├─ plan()：读当前快照 → withBefore/withAfter 整份补丁（纯函数）
                         ├─ mock：直接落快照
                         └─ real：未录制 → 501；会话失效 → 409；否则回放 → 成功后再落补丁
                      → 写 mutation 表 → 返回 records
                      → 前端 invalidateQueries + toast（mock 带「撤销」动作）
```

补丁存的是「整份快照」的 before/after：撤销就是把 before 原样写回，冲突判定就是深比较 after 与当前值。
好处是永远可逆、不会算漏；代价是审计里存的是快照副本（只在本地 SQLite，`/api/writes` 不返回原文）。

## 5. 真实通道：录制 → 回放

美团侧的写接口必须来自真实录制，**不猜、不逆向签名**。

1. `server/src/merchant/write-endpoints.json` 里每个操作默认 `enabled:false`、`path:""`，带 `note` 说明怎么录。
2. 录制工具：

   ```bash
   pnpm probe:write
   ```

   - 打开有头浏览器（复用本机登录 profile 或 `MERCHANT_CDP_URL` 指向的调试端口）；
   - 只记录 `e.dianping.com` / `e.meituan.com` 的非 GET、`xhr`/`fetch`、JSON（或表单）请求；
   - 终端实时打印候选，`Ctrl+C` 输出 `docs/probe/write-<ts>.json`（已脱敏）；
   - **不会**自动改 `write-endpoints.json`，也不会置 `enabled:true` —— 避免把探测流量当成正式写接口。
3. 录完后手工填 `method` / `path` / `body`，把真实 id 换成占位符（`{{reviewId}}`、`{{text}}`、`{{price}}`…），
   再置 `enabled:true`。`GET /api/writes/capabilities` 的 `recordedUpstream` 会立刻反映出来。
4. 回放：30s 超时、两次提交间隔 ≥1.2s、**绝不自动重试**（避免重复回复 / 重复改价）；
   提交成功后先落兼容性补丁刷新界面，再触发一次该模块的对账同步（`SYNC_IN_PROGRESS` 时忽略）。

> 当前录制进度：**1/7**。`review.reply` 已于 2026-12-04 录制并启用（`/review/app/reply/ajax/reviewreply`），
> 其余 6 个仍是 `enabled:false`，真实通道下对应按钮禁用并说明原因。
> 真实通道也还没有 `prices` 快照（价格采集器未实现），所以改价/对齐在真实通道保持禁用。

### 已录制接口

| op | 方法 + 路径 | body 模板要点 |
| --- | --- | --- |
| `review.reply` | `POST /review/app/reply/ajax/reviewreply` | `{ clientType:1, platform:0, content:"{{text}}", replyId:0, shopIdStr:"{{storeId}}", reviewId:"{{reviewId:number}}", userId:0 }` |

占位符类型：默认按字符串输出（`shopIdStr` 就是字符串）；需要数字/布尔时写 `{{x:number}}` / `{{x:bool}}`，
否则经营宝会因为类型不对返回参数错误。

**mtgsig**：录到的原始 URL 里带 `mtgsig=***`（页面 SDK 每次请求现签），模板里没有写死——写死的那一秒就过期了，
伪造签名也是本项目的红线。当前回放走的是「页面内 fetch」，如果被风控拦（返回签名/校验类错误），
下一选项是在页面上下文里改用 XHR 让页面 SDK 自己签名（`MerchantApi.send` 里加一个 XHR 分支），
仍然不伪造签名。真到那一步再改，不要提前上。


## 6. 风控与安全

- 串行队列：连续点击/双击不会并发写。
- 高风险操作（批量回复、改价、一键对齐、新建/编辑套餐）在真实通道必须勾选「我已知晓不可撤销」。
- 输入校验：回复 ≤1000 字、批量 ≤50 条、价格 0–1,000,000、库存 0–1,000,000 或 null、门店必须存在。
- 审计只落本地 SQLite；`/api/writes` 不返回 before/after 原文。
- 不改既有三道闸门（Host / Origin / 令牌），新接口自动受保护。

## 7. 常见问题

**Q：为什么「撤销」按钮是灰的/看不到？**
真实数据源下永远没有撤销（提交到美团后无法回滚）；mock 下要么是这条记录之后又有新的修改，
要么当前数据已经变化（例如重新同步过），列表里会直接写原因。

**Q：同步之后我的改动还在吗？**
在。mock 同步 `seedMockSnapshots()` 后会把仍 `applied` 的业务修改按时间顺序重放一遍。

**Q：为什么营业设置、模板、草稿不进审计？**
它们只存在本机，从不离开这台机器，也不影响美团上的任何数据，改了直接改回去即可。

**Q：真实通道点了按钮提示「尚未录制」？**
说明 `write-endpoints.json` 里这个操作还是 `enabled:false`。按第 5 节录一次即可，不会在未验证的情况下提交。

**Q：批量回复失败了一半怎么办？**
mock 是一次原子写（要么全成功、要么不生效）；真实通道逐条提交、逐条审计、失败即停，
返回 `{ records, result: { succeeded, failed } }`，已成功的部分需要人工处理（美团侧不提供回滚）。

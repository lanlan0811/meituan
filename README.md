# 管理系统 · 美团经营 多店统一后台

多家美团门店的统一运营后台：运营总览、门店管理、评价管理与回复、团购商品与门店价格、写操作审计与撤销。
前后端分离：

- `src/`：React 19 + Vite 前端，可跑 **Web** 与 **Electron 桌面端**（仅 Windows 10+）
- `server/`：Node + Fastify 后端，负责「经营宝登录 + 数据采集 + 读写 API（含撤销审计）」
- `shared/`：前后端共用的领域模型与演示数据

**当前阶段**：后端骨架 + 登录链路 + 数据接口 + **写模式**已完成。默认跑 `mock` 数据源，整条链路（登录页 → 总览/门店/评价/商品 → 写操作 → 撤销审计 → 同步 → 会话持久化）可完整验收；真实通道的写接口走「录制 → 回放」，未录制前全部禁用，不会在未验证的情况下向美团提交。写模式细则见 `docs/write-mode.md`。

## 快速开始

```bash
pnpm install

# 后端 + 前端一起跑（推荐）
pnpm dev:all          # API: 127.0.0.1:8787   Web: localhost:5173

# 或者分开跑
pnpm api              # 只起后端（mock 数据源）
pnpm dev              # 只起前端

# 桌面端
pnpm desktop          # 先 build，再打开窗口（窗口会连 127.0.0.1:8787，需后端已启动）
```

打开后是**我们自己的登录页**：扫码 / 账号密码两种方式。mock 数据源下点「模拟扫码成功」即可进入系统；切到真实数据源后，扫码/密码都会驱动后台的真实 Chromium 去经营宝登录，登录成功后直接落在运营总览。

## 登录与「永久登录」怎么做的

- 登录界面在我们这边：后端用 Playwright 驱动一个常驻 Chromium 打开经营宝登录页，把**二维码截图、验证码图片**搬给我们的 UI；账号密码由我们的表单填进真实登录页。前端全程看不到美团页面。
- 三层持久化：`storageState`（Cookie + localStorage）+ 持久化浏览器 profile + SQLite 里的会话元数据。重启后端 / 桌面端 / Windows 后仍是登录态。
- 保活：每 5 分钟（夜间 30 分钟）访问一次经营宝刷新会话；连续 3 次失败才判定失效，避免偶发网络抖动误判。
- 关窗不退出：桌面端关窗收进托盘，后台继续保活；托盘菜单可「打开主界面 / 退出」。开机自启用 `scripts/start-desktop.ps1`（把它放进 `shell:startup`）。
- 失效时：顶部横幅提示、数据保留最后一次快照；点「重新登录」回到我们的登录页，成功后自动恢复，不用重启。
- 密码只在内存里传给登录页，不落库、不写日志；「记住账号」只存账号名。
- **诚实说明**：会话最终由美团控制（Cookie 上限、风控、改版都可能让会话失效），物理上无法保证「永远不掉」。上面的组合让它实际表现为「装一次、一直用」，真掉线时是一键恢复。若需要完全无人值守，可加「DPAPI 加密保存密码做静默续登」（默认关，需单独确认）。

## 数据来源与限制

- 数据全部来自美团经营宝接口返回的 JSON：后端驱动真实页面、拦截匹配的 XHR（`mtgsig` 由页面自己生成），**不逆向签名**。
- 写操作分两套语义：**模拟数据可撤销**（只改本机快照，可在「操作记录」里回滚）；**真实数据提交不可撤回**（录制回放经营的宝写接口，需二次确认）。本地配置（营业设置/提醒/模板/草稿）只存本机、不进审计。
- 部分数据可能不在经营宝（如团购价格/库存可能在 `e.meituan.com`）；缺失模块会显示「未接入」，不会用假数据填充。

## 店铺筛选

侧栏「当前店铺」是**全局筛选**（存 localStorage，切页/刷新保持）：选中门店后，运营总览、评价管理、门店管理、团购商品都只展示该店数据；选「全部门店」恢复账户级汇总。

- 真实通道目前只有**近 7 天**采集了门店维度指标；选「今日 / 近 30 天」时会明确提示暂无单店数据并引导切到近 7 天，绝不用账户级汇总冒充单店。
- 评价的门店汇总在同步时用已经抓到的「门店评分排行 + 评价列表」计算，不额外增加经营宝请求。
- 团购商品的套餐/库存是账号级配置，筛选后价格矩阵会标出当前门店并按该店计算与基准价的差异。

## 目录

```
server/                    后端
  src/index.ts             启动、监听、常驻任务
  src/server.ts            Fastify 装配（CORS / 错误处理）
  src/api.ts               路由：/api/auth/*、/api/overview、/api/sync…
  src/db.ts                SQLite（node:sqlite）：快照 / 同步记录 / 原始响应
  src/snapshots.ts         模块快照读写
  src/seed.ts              mock 数据源：用 shared/seed 灌快照
  src/auth/                登录编排：session / mock provider / 经营宝 provider
  src/merchant/            浏览器管理 + 选择器配置
  src/settings.ts          本地设置（营业设置/提醒/模板/草稿，kv:settings:ops）\n  src/writes/              写服务：操作定义 / 补丁计划 / 撤销审计 / 录制回放 / CSV\n  src/sync.ts              同步编排（mock 重建快照 + 重放写日志 / 真实采集器待补）
  src/runtime.ts           保活 + 定时同步
  src/api.test.ts          路由与登录状态机测试\n  src/writes.test.ts       写操作/撤销/冲突/真实门禁/CSV/同步重放测试\n  src/settings.test.ts     本地设置测试
shared/
  domain.ts                前后端共用类型（页面 DTO 与 API 契约）
  seed.ts                  演示数据（mock 数据源唯一来源）
src/                       前端
  auth/AuthProvider.tsx    登录态查询与刷新
  pages/LoginPage.tsx      我们自己的登录页（扫码 / 账号密码 / 验证码）
  data/client.ts, api.ts   HTTP 客户端与接口封装
  data/hooks.ts            react-query 查询 hooks（60s 自动刷新）
  components/TrendChart.tsx 数据驱动折线图
scripts/
  dev-all.mjs              同时起后端与前端
  verify-ui.mjs            Web 验收（登录 → 写模式全链路 → 撤销 → 截图）
  verify-desktop.mjs       桌面端验收入口（自动拉起后端）
  verify-electron.cjs      Electron 内验收（app:// + 跨域 + 各路由截图）
  compare-prototypes.mjs   与画布原型的像素位置比对
docs/write-mode.md         写模式：操作矩阵、撤销规则、录制流程、风控\ndocs/merchant-map.md       经营宝接入探测清单（M0，含写接口录制）
docs/api.md                后端 API 契约与权限矩阵
```

## 验收

```bash
pnpm verify:server    # 后端 typecheck + 120 个单测（接口/登录状态机/会话失效恢复/店铺筛选/同步编排与告警/结构指纹/注册表/脱敏/probe 分析 + 写操作/撤销/冲突/真实门禁/CSV/本地设置）
pnpm verify:ui        # 起 API + preview，登录 → 写模式全链路（回复/批量/改价/对齐/新建套餐/设置/模板/草稿/导出）→ 撤销 → 截图（artifacts/ui）
pnpm verify:desktop   # 真实 electron/main.cjs：app:// 加载、跨域、各路由截图
pnpm verify:design    # 与画布原型比对元素位置（需要本地 .dsh-canvas）
pnpm verify           # = server + ui + desktop
```

M0 联调工具：

```bash
pnpm probe:merchant   # 打开有头浏览器，手动登录经营宝并点一遍各模块，Ctrl+C 导出 docs/probe/*.json
pnpm probe:write      # 录制真实写接口：在经营宝里做一次真实写操作，Ctrl+C 导出 docs/probe/write-*.json
pnpm analyze:probe    # 读最近的 probe 结果，生成 docs/probe/analysis-*.md（接口清单 + 按模块归类）
```

`verify:ui` 覆盖 59 项：未登录落登录页、模拟扫码进入总览、CSV 导出落盘、**全局店铺筛选（选店收敛/刷新保持/评价跟随/价格矩阵当前列/门店页收敛/清除恢复/失效 id 回退）**、**下拉菜单使用设计系统样式（非原生 select、listbox 语义、Esc 关闭、1024 宽不被侧栏裁切）**、**写模式全链路**（回复→确认框→toast 撤销→恢复、批量回复→撤销、改价→差异变化→撤销、一键对齐→归零→撤销、新建套餐→矩阵 +1 行→撤销、营业设置保存后刷新仍在、接单开关→撤销、模板新增/删除、草稿保存后回填、操作记录页内撤销）、**会话失效 → 横幅 → 旧数据可读 → 一键重登恢复**、**同步失败告警条 → 恢复后消失**、1024 窄屏确认框/抽屉不溢出、无 JS 报错。

当前实测：`verify:server` 120/120、`verify:ui` 59/59、`verify:desktop` 14/14（含关窗进托盘）。

> `verify:*` 只会复用 `DATA_SOURCE=mock` 的后端；8787 上如果是真实数据源会直接退出，避免验收脚本登出真实账号。
> `verify:design` 比对的是重构前的画布原型，页面已按经营宝真实数据与写模式重构，需重新出原型后再启用。

真实登录（微信扫码 / 账号密码）：

```bash
pnpm dev:real    # 前端 + 真实后端（merchant-web）
pnpm api:real    # 只起真实后端
# 复用已开调试端口的 Edge：
MERCHANT_CDP_URL=http://127.0.0.1:9222 MERCHANT_AUTO_ADOPT=1 pnpm api:real
```

登录实现与状态机见 `docs/login-flow.md`。

## 工程约定

1. **桌面端用 `app://` 自定义协议**加载 `dist`：Vite 产物是 ES module，`file://` 下 origin 为 `null` 会被 CORS 拦成白屏；`app://` 有正常 origin，模块 / localStorage / fetch 都可用。
2. **HashRouter**：Web 与桌面共用，深链接刷新不 404。
3. **快照存储而不是强拆表**：经营宝真实字段要等 M0 抓包确定，v1 以「模块快照 + 原始响应」落库，天然适配后续 schema 变化；M0 后再按真实字段拆归一化表。
4. **登录态只在后端**：前端不接触 Cookie，不保存密码；所有经营宝调用都经由后端常驻浏览器。
5. **写模式分两套语义**：mock 下写操作改本机快照、可撤销（整份快照补丁，LIFO 冲突保护）；
   真实通道走「录制 → 回放」，未录制前按钮禁用，提交后不可撤销、绝不自动重试。见 `docs/write-mode.md`。
6. **本地 API 三道闸门**：Host 只认回环（防 DNS rebinding）、Origin 只认本项目前端（防跨站读取）、
   其余客户端必须带 `x-api-token`（令牌落数据目录 `api-token`，桌面端经 Electron IPC 取、Web 端由 Vite 注入 meta）。
   数据目录以运行中后端的 `/api/health.dbPath` 为准（mock 与真实通道各一份令牌，猜目录会 401）。
   细则见 `docs/api.md`「本地访问与鉴权」。
7. **图标是生成物，不是手写位图**：`pnpm icons` 由 `scripts/build-icons.mjs` 把 SVG 渲染成
   `build/icon.ico`（16–256）与托盘用 `build/tray-for-{light,dark}.png`（含 `@2x`）。改图标只改脚本里的 path，
   不要回 `main.cjs` 画像素。托盘配色看注册表 `SystemUsesLightTheme`（任务栏主题），
   不能只看 `nativeTheme`（那是应用主题，两者可以不一致）。

## 常见问题

- **`electron` 二进制没下载**（`node_modules/electron/dist` 不存在）：
  `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js`
- **`pnpm install` 报 `ERR_PNPM_IGNORED_BUILDS`**：本仓库已在 `pnpm-workspace.yaml` 放行 `esbuild`；若仍报错，执行 `pnpm approve-builds --all`。
- **Electron 窗口白屏**：确认 `pnpm build` 已跑过（桌面端加载 `dist`）。
- **页面提示「数据服务未启动」**：先 `pnpm api`；默认端口 8787，可用 `PORT` 覆盖，前端用 `VITE_API_BASE_URL` 覆盖。
- **某些 AI/CI 环境里 Electron 变成普通 Node**：环境变量里若有 `ELECTRON_RUN_AS_NODE=1` 先清掉（`pnpm verify:desktop` 会自动清）。

## 还没做

- **M0**：用真实账号登录一次经营宝，抓出登录页选择器与各模块的接口结构（`docs/merchant-map.md`），随后补 `server/src/collectors/`。
- **真实写接口录制**：7 个上游操作里已录制 1 个（`review.reply` → `POST /review/app/reply/ajax/reviewreply`，2026-12-04 录于真实门店），其余 6 个仍 `enabled:false`；按 `docs/write-mode.md` 第 5 节用 `pnpm probe:write` 逐个录制后启用。真实通道的价格矩阵还要等价格采集器。
- 安装包打包（electron-builder / NSIS）、开机自启与托盘常驻（当前 `electron/main.cjs` 只有单实例与关窗动作）。
- 多账号矩阵、后端上服务器与多用户鉴权。

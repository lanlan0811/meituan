# 管理系统 · 美团口腔 5 店统一后台

5 家美团口腔门店的统一运营后台：运营总览、门店管理、预约排期、评价管理、团购商品。
前后端分离：

- `src/`：React 19 + Vite 前端，可跑 **Web** 与 **Electron 桌面端**（仅 Windows 10+）
- `server/`：Node + Fastify 后端，负责「经营宝登录 + 数据采集 + 只读 API」
- `shared/`：前后端共用的领域模型与演示数据

**当前阶段**：后端骨架 + 登录链路 + 只读数据接口已完成，默认跑 `mock` 数据源，整条链路（登录页 → 5 个页面 → 同步 → 会话持久化）可完整验收；经营宝真实采集器等 M0 联调（见 `docs/merchant-map.md`）后补齐。**本期只读，不向美团提交任何写操作。**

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
- 页面只做只读展示；`回复评价 / 改价 / 接单开关 / 确认预约` 目前都只弹「只读模式」提示。
- 部分数据可能不在经营宝（如团购价格/库存可能在 `e.meituan.com`）；缺失模块会显示「未接入」，不会用假数据填充。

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
  src/sync.ts              同步编排（mock 重建快照 / 真实采集器待补）
  src/runtime.ts           保活 + 定时同步
  src/api.test.ts          路由与登录状态机测试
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
  verify-ui.mjs            Web 验收（登录 → 5 页交互 → 截图）
  verify-desktop.mjs       桌面端验收入口（自动拉起后端）
  verify-electron.cjs      Electron 内验收（app:// + 跨域 + 5 路由截图）
  compare-prototypes.mjs   与画布原型的像素位置比对
docs/merchant-map.md       经营宝接入探测清单（M0）
docs/api.md                后端 API 契约与权限矩阵
```

## 验收

```bash
pnpm verify:server    # 后端 typecheck + 39 个单测（接口/登录状态机/会话失效恢复/同步编排与告警/结构指纹/注册表/脱敏/probe 分析）
pnpm verify:ui        # 起 API + preview，登录 → 5 页交互 → 截图（artifacts/ui）
pnpm verify:desktop   # 真实 electron/main.cjs：app:// 加载、跨域、5 路由截图
pnpm verify:design    # 与画布原型比对元素位置（需要本地 .dsh-canvas）
pnpm verify           # = server + ui + desktop
```

M0 联调工具：

```bash
pnpm probe:merchant   # 打开有头浏览器，手动登录经营宝并点一遍各模块，Ctrl+C 导出 docs/probe/*.json
pnpm analyze:probe    # 读最近的 probe 结果，生成 docs/probe/analysis-*.md（接口清单 + 按模块归类）
```

`verify:ui` 覆盖 23 项：未登录落登录页、模拟扫码进入总览、星级分布、门店页真实数据、评价抽屉/模板/发布只读、价格矩阵差异、刷新免登录、**会话失效 → 横幅 → 旧数据可读 → 一键重登恢复**、**同步失败告警条 → 恢复后消失**、1024 窄屏、无 JS 报错。

当前实测：`verify:server` 45/45、`verify:ui` 23/23、`verify:desktop` 13/13（含关窗进托盘）。
`verify:design` 比对的是重构前的 5 店 mock 原型（含已删除的预约排期），页面已按经营宝真实数据重构，需重新出原型后再启用。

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
5. **只读优先**：写操作需要单独的接口探测 + 二次确认 + 审计，放在下一阶段。
6. **本地 API 三道闸门**：Host 只认回环（防 DNS rebinding）、Origin 只认本项目前端（防跨站读取）、
   其余客户端必须带 `x-api-token`（令牌落数据目录 `api-token`，桌面端经 Electron IPC 取、Web 端由 Vite 注入 meta）。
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

- **M0**：用真实账号登录一次经营宝，抓出登录页选择器与 5 个模块的接口结构（`docs/merchant-map.md`），随后补 `server/src/collectors/`。
- 写操作（回复评价 / 改价 / 接单开关 / 确认预约）：需逐接口探测 + 二次确认 + 审计日志。
- 安装包打包（electron-builder / NSIS）、开机自启与托盘常驻（当前 `electron/main.cjs` 只有单实例与关窗退出）。
- 多账号矩阵、后端上服务器与多用户鉴权。

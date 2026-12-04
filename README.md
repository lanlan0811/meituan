# 口腔门店统一经营后台

面向连锁口腔机构的多店运营控制台：把 **美团经营宝** 里的经营数据收敛到一个后台，覆盖运营总览、门店与排班、评价回复、团购商品、跨店价格矩阵，并为每一次写操作留下可追溯的审计记录。同一份 React 代码同时运行在 **Web** 和 **Windows 桌面端（Electron）**。

> **⚠️ 数据声明：五家门店是假设的，模拟数据仅供参考**
>
> - 项目里的 **5 家口腔门店均为假设的示例门店**：南山旗舰店、福田中心店、宝安壹方城店、罗湖口岸店、龙华壹城店。
> - 门店名称、店号、地址、评分、评价内容、患者姓氏、预约、套餐、价格、库存、核销额、曝光/访问人数等经营指标 **全部是模拟数据**，由 [`shared/seed.ts`](shared/seed.ts) 统一生成，**仅用于功能演示、界面评审与自动化测试，不代表任何真实门店或真实经营情况，也不构成任何经营建议**。
> - 仓库不包含真实商家账号密码、Cookie、手机号或患者个人信息；示例门店、评价、价格等均为模拟。运行时的登录态与采集结果只写入本机数据目录，不随仓库分发。
> - 默认 `DATA_SOURCE=mock`，界面会明确标注「模拟数据 · 可撤销」；真实通道未接入的模块显示空态，**不会拿模拟数据冒充真实数据**。
>
> 本项目为独立开发，与美团 / 大众点评无隶属关系；「美团」「经营宝」等名称仅用于说明数据来源。

## 功能

- **运营总览**：今日 / 近 7 天 / 近 30 天切换，核销额、到店核销、新客占比、门店均分，曝光趋势、今日待办、门店表现，支持导出 CSV。
- **门店管理**：门店列表（评分、曝光、访问、核销、授权到期）、营业时间与截单设置、接单开关、同步记录、跨店价格差异提示。
- **评价管理**：待回复 / 已回复、星级分布、差评归因、单条与批量回复（≤50 条）、快捷模板、评价提醒、回复草稿自动保存。
- **团购商品**：套餐列表、库存预警、上架建议、门店价格矩阵、单店改价、以基准店一键对齐、新建 / 编辑套餐。
- **操作记录**：写操作审计（时间、来源、状态、是否可撤销），模拟数据下可撤销（批量回复一次撤销全部），真实通道明确标记「不可撤销」。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端 | React 19、TypeScript、Vite 8、TanStack Query、React Router（HashRouter） |
| 桌面 | Electron（Windows 10+），`app://` 自定义协议加载构建产物 |
| 后端 | Node.js 24+、Fastify 5、Zod、`node:sqlite`（无外部数据库） |
| 采集 / 登录 | `playwright-core` 驱动本机 Chromium / Edge，拦截经营宝 XHR；不逆向签名 |
| 测试 | Vitest（后端）+ Node / 无头浏览器验收脚本 |

## 快速开始

环境要求：**Node.js 24+**（使用内置 `node:sqlite`）、**pnpm 10+**。

```bash
pnpm install

# 后端 + 前端一起跑（推荐）
pnpm dev:all          # API: 127.0.0.1:8787   Web: http://localhost:5173

# 或者分开跑
pnpm api              # 只起后端（mock 数据源）
pnpm dev              # 只起前端

# 桌面端（先构建，再打开窗口；窗口连 127.0.0.1:8787，需后端已启动）
pnpm desktop

# 打包 Windows 安装包（不签名）
pnpm dist:win         # → release/管理系统-Setup-<version>.exe
pnpm pack:win         # 只出免安装目录 release/win-unpacked/（调试用）
```

打开后是项目自己的登录页，支持扫码 / 账号密码两种方式。**mock 数据源下点「模拟扫码成功（演示数据源）」即可进入**；切到真实数据源后，扫码或密码会驱动后台的真实 Chromium 去经营宝登录，成功后落在运营总览。

## 打包与交付（Windows）

```bash
pnpm dist:win
```

产出：

| 文件 | 说明 |
| --- | --- |
| `release/管理系统-Setup-<version>.exe` | NSIS 安装包（约 125MB），可选安装目录、创建桌面/开始菜单快捷方式 |
| `release/win-unpacked/管理系统.exe` | 免安装版，调试/快速验证用（`pnpm pack:win`） |

安装包**没有代码签名**：Windows SmartScreen 会提示「未知发布者」，交付时让甲方点「更多信息 → 仍要运行」即可。

打包时做了这些事（对应 [`scripts/build-server.mjs`](scripts/build-server.mjs) 与 [`electron/main.cjs`](electron/main.cjs)）：

1. **后端随包携带**：`server/` 用 esbuild 打成单文件 `server/dist/index.js`（`playwright-core` 因 CJS/`__dirname` 问题单独放在 `server/dist/playwright-core`），作为 `extraResources` 进安装包。客户端机器**不需要装 Node**。
2. **桌面端自动拉起后端**：主进程用 Electron 自带的 Node（`ELECTRON_RUN_AS_NODE=1`）spawn 后端，等 `/api/health` 就绪后通知界面自动重连；后端异常退出会自动重启（最多 3 次），退出应用时一并结束。
3. **开机自启**：打包后首次启动默认写入注册表自启项（`HKCU\...\Run`），之后可在托盘菜单或界面「诊断」里开关。
4. **日志**：`%LOCALAPPDATA%\dental-ops\logs\`
   - `server-YYYY-MM-DD.log`：后端启动、同步结果、写操作、接口 5xx；
   - `desktop-YYYY-MM-DD.log`：桌面端启动、后端 stdout/stderr、退出与自启设置。
5. **诊断入口**：界面侧栏「诊断」按钮 / 托盘菜单「诊断」——展示数据目录、日志路径、会话状态、审计条数、已录制写接口，可一键复制或直接打开日志目录。

常用环境变量（安装版同样生效，可在启动前设置）：`DATA_SOURCE`（默认 `merchant-web`）、`DATA_DIR`、`PORT`（默认 `8787`）。

卸载：控制面板「应用」里卸载（或安装目录下的 `Uninstall 管理系统.exe`）。卸载会删除程序目录与快捷方式，并清掉开机自启项（[`build/installer.nsh`](build/installer.nsh)）；**数据目录保留**，需要彻底清理时手动删 `%LOCALAPPDATA%\dental-ops`。

`release/` 是打包产物，已在 `.gitignore` 里，不会进仓库。

## 数据源：mock 与真实通道

| 数据源 | 启动方式 | 数据与登录 | 默认数据目录 |
| --- | --- | --- | --- |
| `mock`（默认） | `pnpm api` / `pnpm dev:all` | 用 `shared/seed.ts` 整表重建快照；登录页可模拟扫码；写操作只改本机快照 | `%LOCALAPPDATA%\dental-ops\mock` |
| `merchant-web` | `pnpm api:real` / `pnpm dev:real` | 真实 Chromium + 经营宝会话；采集器只写实际抓到的模块 | `%LOCALAPPDATA%\dental-ops` |

两个数据源默认使用**不同目录**，mock 的定时同步不会覆盖真实快照。常用环境变量：`DATA_SOURCE`、`DATA_DIR`、`PORT`、`KEEPALIVE_MIN`、`SYNC_INTERVAL_MIN`，完整列表见 [`docs/api.md`](docs/api.md#环境变量)。

### 模拟数据里有什么（仅供参考）

`shared/seed.ts` 特意覆盖了页面需要的各种状态，避免演示时出现「换个日期数据不变」之类的假交互：

- 5 家虚构门店，评分、核销额、曝光、访问率、环比、授权到期日各不相同（含授权即将到期、环比为负等状态）。
- 今日 / 近 7 天 / 近 30 天三套 KPI；近 3 天的排班（含满号、半满、空闲）与今日候诊列表。
- 待回复评价 3 条、已回复评价 2 条，覆盖差评归因（等待时长、价格沟通、环境）。
- 6 个团购套餐与 6 × 5 的门店价格矩阵，含库存预警、未上架、跨店价差等场景。
- 以上数字均为示例，**不来自任何真实门店**；仅用于把界面状态和交互路径跑通。

## 登录与「常驻登录」

- 登录界面由项目自己实现：后端用 Playwright 驱动一个常驻 Chromium 打开经营宝登录页，把**二维码截图、验证码图片**交给自己的 UI；账号密码由表单填进真实登录页，前端全程看不到美团页面。
- 三层持久化：`storageState`（Cookie + localStorage）+ 持久化浏览器 profile + SQLite 里的会话元数据。重启后端 / 桌面端 / Windows 后仍是登录态。
- 保活：每 5 分钟（`KEEPALIVE_MIN` 可调）访问一次经营宝刷新会话；连续 3 次失败才判定失效，避免偶发网络抖动误判。定时同步默认每 15 分钟一次。
- 关窗不退出：桌面端关窗收进托盘，后台继续保活；托盘菜单可「打开主界面」或「退出（会断开会话保活）」。开机自启可把 [`scripts/start-desktop.ps1`](scripts/start-desktop.ps1) 放进 `shell:startup`。
- 失效时：顶部横幅提示，数据保留最后一次快照；点「重新登录」回到登录页，成功后自动恢复，不用重启。
- 退出登录会清 Cookie、删登录备份并写入 `logged-out` 标记，避免退出后被备份顶回登录态。
- 密码只在内存里传给登录页，不落库、不写日志；「记住账号」只存账号名。
- **诚实说明**：会话最终由美团控制（Cookie 上限、风控、改版都可能让会话失效），无法从物理上保证「永远不掉」。上面的组合让实际表现接近「装一次、一直用」，真掉线时是一键恢复。若需完全无人值守，可加「DPAPI 加密保存密码做静默续登」（默认关闭，需单独确认）。

登录状态机与选择器维护见 [`docs/login-flow.md`](docs/login-flow.md)。

## 写模式：模拟可撤销 / 真实不可撤销

写操作按数据源分成两套语义，界面和接口都会明确标出来：

| 数据源 | 徽标 | 写操作效果 | 能否撤销 |
| --- | --- | --- | --- |
| `mock` | 模拟数据 · 可撤销 | 只改本机 SQLite 快照，不碰美团 | 可以，历史记录（含批量）都能一键回滚 |
| `merchant-web` | 真实数据 · 不可撤销 | 通过「录制 → 回放」调用经营宝写接口 | 不可以，接口返回 `IRREVERSIBLE`，UI 不提供撤销按钮 |

已定义 7 个业务写操作：`review.reply`、`review.batch-reply`、`store.accepting`、`product.create`、`product.update`、`price.update`、`price.align`。另有营业设置、评价提醒、回复模板、回复草稿等**本地配置**，只存本机、不进审计。

撤销规则（仅 mock）：

1. **LIFO 安全**：同一份数据后面还有更新的 `applied` 记录时，禁止撤销较早记录（`409 CONFLICT`）。
2. **数据漂移保护**：当前快照值与记录中的 `after` 不一致时拒绝撤销。
3. 撤销本身会写一条 `system.undo` 审计，且不可再撤销；重做 = 重新执行操作。
4. 同步会按时间顺序重放仍 `applied` 的修改，所以「同步不会冲掉改动，撤销后也不会被带回来」。

真实通道采用 **录制 → 回放**：每个写接口必须来自真实录制，模板里不写死 `mtgsig`，**不伪造签名**；提交有 30 秒超时、两次提交间隔 ≥1.2 秒、失败绝不自动重试。当前已录制 **1/7**（`review.reply` → `POST /review/app/reply/ajax/reviewreply`），其余 6 个保持 `enabled:false`，真实通道下对应按钮禁用并说明原因。完整操作矩阵、录制步骤与风控说明见 [`docs/write-mode.md`](docs/write-mode.md)。

## 全局店铺筛选

侧栏「当前店铺」是**全局筛选**（存 localStorage，切页 / 刷新保持）：选中门店后，运营总览、评价管理、门店管理、团购商品都只展示该店数据；选「全部门店」恢复账户级汇总。

- 真实通道目前只有**近 7 天**采集了门店维度指标；选「今日 / 近 30 天」时会明确提示暂无单店数据并引导切到近 7 天，**绝不用账户级汇总冒充单店**。
- 评价的门店汇总在同步时用已经抓到的「门店评分排行 + 评价列表」计算，不额外增加经营宝请求。
- 团购套餐 / 库存是账号级配置，筛选后价格矩阵会标出当前门店，并按该店计算与基准价的差异。
- 失效的门店 id 会自动回退到「全部门店」，不会停在空页面。

## 工程结构

```
.
├─ src/                         React 前端（Web / Electron 共用）
│  ├─ App.tsx                   路由、侧栏、登录态外壳
│  ├─ pages/                    运营总览 / 门店 / 评价 / 商品 / 操作记录 / 登录
│  ├─ components/               设计系统组件（Select / Drawer / Modal / Toast / 图表等）
│  ├─ data/                     API 客户端与 react-query hooks
│  └─ styles/                   tokens + 组件 + 页面样式
├─ server/src/
│  ├─ api.ts                    全部 HTTP 路由与权限
│  ├─ auth/                     登录编排：会话 / mock provider / 经营宝 provider
│  ├─ collectors/               经营宝采集器（总览 / 门店 / 评价 / 商品 / 趋势）
│  ├─ writes/                   写操作定义、补丁计划、撤销审计、录制回放、CSV
│  ├─ merchant/                 浏览器管理、选择器、probe / 写接口录制
│  ├─ db.ts / snapshots.ts      SQLite 与模块快照
│  ├─ sync.ts / runtime.ts      同步编排、保活与定时任务
│  ├─ security.ts               本地 API 三道闸门
│  └─ logs.ts                   文件日志（dataDir/logs，按天切分）
├─ shared/
│  ├─ domain.ts                 前后端共用类型与 API 契约
│  └─ seed.ts                   模拟数据唯一来源（五家虚构门店）
├─ electron/                    桌面端主进程与 preload（spawn 后端 / 托盘 / 自启 / 诊断 IPC）
├─ scripts/                     开发、验收、图标生成、后端打包（build-server.mjs）
├─ docs/                        API / 写模式 / 登录 / 经营宝接入文档
└─ build/                       生成的应用与托盘图标
```

关键实现约定：

1. **桌面端用 `app://` 自定义协议**加载 `dist`。Vite 产物是 ES module，`file://` 下 origin 为 `null` 会被 CORS 拦成白屏；`app://` 有正常 origin，模块 / localStorage / fetch 都可用。
2. **HashRouter**：Web 与桌面共用，深链接刷新不 404。
3. **快照存储而不是强拆表**：经营宝真实字段要等 M0 抓包确定，v1 以「模块快照 + 原始响应」落库，天然适配后续 schema 变化；M0 后再按真实字段拆归一化表。
4. **登录态只在后端**：前端不接触 Cookie、不保存密码；所有经营宝调用都经由后端常驻浏览器。
5. **写模式分两套语义**：mock 下改本机快照、可撤销（整份快照补丁，LIFO 冲突保护）；真实通道走「录制 → 回放」，未录制前按钮禁用，提交后不可撤销、绝不自动重试。
6. **本地 API 三道闸门**：Host 只认回环（防 DNS rebinding）、Origin 只认本项目前端（防跨站读取）、其余客户端必须带 `x-api-token`（令牌落在数据目录 `api-token`，桌面端经 Electron IPC 取、Web 端由 Vite 注入 meta）。数据目录以运行中后端的 `/api/health.dbPath` 为准；mock 与真实通道各一份令牌，猜目录会 401。细则见 [`docs/api.md`](docs/api.md#本地访问与鉴权)。
7. **图标是生成物，不是手写位图**：`pnpm icons` 由 [`scripts/build-icons.mjs`](scripts/build-icons.mjs) 把 SVG 渲染成 `build/icon.ico`（16–256）与托盘用 `build/tray-for-{light,dark}.png`（含 `@2x`）。改图标只改脚本里的 path，不要回 `main.cjs` 画像素；托盘配色读注册表 `SystemUsesLightTheme`，不能只看 `nativeTheme`。

## 验收与测试

```bash
pnpm verify:server    # 后端 typecheck + 123 个单测（18 个测试文件）
pnpm verify:ui        # 起 API + preview，跑 62 项 Web 端到端检查并截图到 artifacts/ui
pnpm verify:desktop   # 跑真实 electron/main.cjs，检查 app:// 加载、跨域、路由与托盘，共 14 项
pnpm verify           # = server + ui + desktop
```

`verify:server` 覆盖：接口契约、登录状态机、会话失效恢复、门店筛选、同步编排与告警、结构指纹、采集器注册表、脱敏、probe 分析，以及写操作 / 撤销 / 冲突 / 真实门禁 / CSV / 本地设置。

`verify:ui` 覆盖：未登录落登录页、模拟扫码进入总览、CSV 导出落盘、全局店铺筛选（选店收敛 / 刷新保持 / 评价跟随 / 价格矩阵当前列 / 门店页收敛 / 清除恢复 / 失效 id 回退）、下拉菜单的非原生实现与 1024 窄屏可用性、写模式全链路（回复 / 批量 / 改价 / 对齐 / 新建套餐 / 营业设置 / 接单开关 / 模板 / 草稿 / 操作记录内撤销）、会话失效 → 横幅 → 旧数据可读 → 一键重登恢复、同步失败告警条 → 恢复后消失、无 JS 报错。

> `verify:*` 只会复用 `DATA_SOURCE=mock` 的后端；8787 上如果是真实数据源会直接退出，避免验收脚本登出真实账号。
> `verify:design` 比对的是重构前的画布原型，页面已按经营宝真实接口与写模式重构，需重新出原型后再启用。

真实登录（微信扫码 / 账号密码）：

```bash
pnpm dev:real    # 前端 + 真实后端（merchant-web）
pnpm api:real    # 只起真实后端

# 复用已开调试端口的 Edge：
MERCHANT_CDP_URL=http://127.0.0.1:9222 MERCHANT_AUTO_ADOPT=1 pnpm api:real
```

## 数据采集与 M0 联调

真实通道的数据全部来自美团经营宝接口返回的 JSON：后端驱动真实页面、拦截匹配的 XHR（`mtgsig` 由页面自己生成），**不逆向签名**。部分数据可能不在经营宝（如团购价格 / 库存可能在 `e.meituan.com`）；缺失模块会显示「未接入」，不会用假数据填充。

```bash
pnpm probe:merchant   # 打开有头浏览器，手动登录经营宝并点一遍各模块，Ctrl+C 导出 docs/probe/*.json
pnpm probe:write      # 录制真实写接口：在经营宝里做一次写操作，Ctrl+C 导出 docs/probe/write-*.json
pnpm analyze:probe    # 读最近的 probe 结果，生成 docs/probe/analysis-*.md（接口清单 + 按模块归类）
```

选择器集中在 `server/src/merchant/selectors.json`，改版只改这个文件；写接口模板在 `server/src/merchant/write-endpoints.json`。M0 接入清单见 [`docs/merchant-map.md`](docs/merchant-map.md)。

## 常见问题

- **`electron` 二进制没下载**（`node_modules/electron/dist` 不存在）：
  `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js`
- **`pnpm install` 报 `ERR_PNPM_IGNORED_BUILDS`**：本仓库已在 `pnpm-workspace.yaml` 放行 `esbuild`；若仍报错，执行 `pnpm approve-builds --all`。
- **`pnpm dist:win` 卡在下载**：electron-builder 会从 GitHub 拉 electron 与 NSIS 工具链，国内网络可先设
  `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`、
  `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`、
  `CSC_IDENTITY_AUTO_DISCOVERY=false`（不签名）。
- **Electron 窗口白屏**：确认 `pnpm build` 已跑过（桌面端加载 `dist`）。
- **页面提示「数据服务未启动」**：先 `pnpm api`；默认端口 8787，可用 `PORT` 覆盖，前端用 `VITE_API_BASE_URL` 覆盖。
- **某些 AI / CI 环境里 Electron 变成普通 Node**：环境变量里若有 `ELECTRON_RUN_AS_NODE=1` 先清掉（`pnpm verify:desktop` 会自动清）。
- **真实通道下很多按钮是灰的 / 提示「尚未录制」**：这是有意设计。未录制的写接口不会提交，按 [`docs/write-mode.md`](docs/write-mode.md) 第 5 节录制后再启用。
- **mock 数据为什么看起来像真的？** 为了演示和测试，示例门店、评价、价格都是精心编造的，但不指向任何真实机构；接入真实账号后请以经营宝返回为准。

## 还没做

- **M0**：用真实账号登录一次经营宝，抓出登录页选择器与各模块的接口结构（[`docs/merchant-map.md`](docs/merchant-map.md)），随后补齐 `server/src/collectors/`。
- **真实写接口录制**：7 个上游操作里已录制 1 个（`review.reply`），其余 6 个仍 `enabled:false`；需逐个录制后启用。真实通道的价格矩阵还要等价格采集器。
- 代码签名（当前安装包未签名，SmartScreen 会提示「未知发布者」）；自动更新（electron-updater）也未接。
- 多账号矩阵、后端上服务器与多用户鉴权；当前三道闸门只面向本机单用户。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [`docs/api.md`](docs/api.md) | 后端 API 契约、权限矩阵、本地鉴权、环境变量 |
| [`docs/write-mode.md`](docs/write-mode.md) | 写模式：操作矩阵、撤销规则、录制流程、风控 |
| [`docs/login-flow.md`](docs/login-flow.md) | 经营宝登录流程、选择器、失效与退出语义 |
| [`docs/merchant-map.md`](docs/merchant-map.md) | 经营宝接入探测清单（M0，含写接口录制） |
| [`shared/seed.ts`](shared/seed.ts) | 五家虚构门店与全部模拟数据 |

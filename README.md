# 管理系统 · 美团口腔 5 店统一后台（前端）

5 家美团口腔门店的统一运营后台：运营总览、门店管理、预约排期、评价管理、团购商品。
当前是**前端渲染层**（前后端分离，后端接口边界已留在 `src/data/api.ts`），同一份代码可以跑两种形态：

| 形态 | 命令 | 说明 |
| --- | --- | --- |
| Web（真机浏览器） | `pnpm dev` → http://localhost:5173 | 日常开发、真机验证 |
| Web（构建产物） | `pnpm preview` → http://localhost:4173 | 验收/截图用 |
| 桌面端（Electron） | `pnpm desktop` | 先 build，再开窗口（仅 Windows 10+） |
| 桌面端开发态 | `pnpm desktop:dev` | 连 vite dev server，带 DevTools |

> 首次安装依赖后如果 `electron` 的二进制没下下来（`node_modules/electron/dist` 不存在），
> 用国内镜像补一次：`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js`。

## 快速开始

```bash
pnpm install
pnpm desktop          # 桌面端：构建 + 打开窗口
pnpm dev              # 或者只在浏览器里看
```

## 目录

```
electron/
  main.cjs            # 主进程：app:// 协议、单实例、外链走系统浏览器
  preload.cjs         # 只暴露 window.desktop = { isDesktop, platform, electronVersion, appVersion }
src/
  main.tsx            # HashRouter + 三份样式入口
  App.tsx             # 外壳：侧栏导航、路由、Provider、Toast
  pages/              # 5 个页面（全部接 store/mock，含空态与交互）
  components/         # Drawer / Tabs / Segmented / Switch / Toast（复用 --ts-* 设计系统）
  data/
    types.ts          # 领域类型
    mock.ts           # 演示数据（门店、KPI、排期、评价、价格矩阵）
    api.ts            # 后端接口边界：OpsApi + createHttpApi()
  store/AppStore.tsx  # 页面状态（接单开关、确认预约、回复评价、价格对齐、toast）
  styles/
    tokens.css        # 设计变量（由画布设计系统导出，勿手改数值口径）
    components.css    # 设计系统组件
    pages.css         # 5 个页面样式（合并去重 + .ms-page--<page> 作用域隔离冲突）
scripts/
  verify-ui.mjs       # Web 端交互验收 + 截图（artifacts/ui）
  verify-electron.cjs # Electron 端验收 + 5 路由截图（artifacts/desktop）
  compare-prototypes.mjs # 与画布原型的像素级位置比对（需要本地 .dsh-canvas）
```

## 验收

```bash
pnpm verify           # = verify:ui + verify:desktop，需要本机有 Edge/Chrome
pnpm verify:design    # 有 .dsh-canvas 原型时才跑，输出偏移超过 2px 的元素
```

- `verify:ui`：总览切时间范围、门店开关、排期确认预约、评价回复抽屉（模板/发布/ESC）、
  商品价格矩阵一键对齐、1024 宽窄屏、控制台错误，全部断言通过才算过。
- `verify:desktop`：真实跑 `electron/main.cjs`，检查 `app://` 加载、preload 桥、外壳双列布局，
  并把 5 个路由的窗口截图落到 `artifacts/desktop/`。
- 两个脚本的截图目录 `artifacts/` 不入库。

## 几个实现决定

1. **桌面端用 `app://` 自定义协议，不用 `file://`**
   Vite 产物是 ES module + 相对资源，`file://` 下 origin 为 `null`，Chromium 会按 CORS 直接拦脚本，
   窗口白屏。主进程注册 `app://`（standard + secure + supportFetchAPI），把请求映射到 `dist/`，
   这样模块、`localStorage`、`fetch` 都正常，HashRouter 的深链接也能直接打开。
2. **HashRouter**
   桌面端刷新/深链接不会 404；Web 与桌面共用同一套路由。
3. **样式冲突用页面作用域收口**
   5 个原型页里存在同名但语义不同的类（`.ms-table`、`.ms-insight`、`.ms-legend`、`.ms-reason`…）。
   合并 `layout.css` 时统一把「同名不同样式」的变体收进 `.ms-page--<page>`，`<main>` 上按路由挂对应类，
   避免像 `.ms-insight` 那样被别的页面把 `margin` 带进来。
4. **演示数据与接口边界分开**
   页面只依赖 `store/mock`；后端就绪后按 `src/data/api.ts` 里的 `OpsApi` 把 mock 换成 HTTP 调用即可，
   字段口径见 `src/data/types.ts`。

## 还没做

- 后端接口（当前全部是本地演示数据，操作只改内存状态并弹 toast 提示「未提交美团」）。
- 安装包打包（electron-builder / NSIS）与自动更新；现在跑的是「构建 + 直接开窗口」。
- 美团开放平台授权、真实数据同步、报表落盘导出。

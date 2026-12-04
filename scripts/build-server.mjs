/**
 * 把后端打成单文件 ESM（`server/dist/index.js`），供桌面端随包携带。
 *
 * 为什么不直接带 `server/src` + `node_modules`：
 * - 客户端机器没有 Node，桌面端用 Electron 自带的 Node 跑这个 bundle；
 * - `tsx` 只是开发依赖，不能作为交付依赖。
 *
 * `playwright-core` 走 external：它内部是 CJS，内联进 ESM 会丢 `__dirname`。
 * 它被拷到 `server/dist/playwright-core`（不是 node_modules —— electron-builder
 * 默认会过滤掉 extraResources 里的 node_modules），运行时由桌面端用
 * `PLAYWRIGHT_CORE_PATH` 指过去。
 */
import { build } from 'esbuild'
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const outDir = path.join(root, 'server', 'dist')
const outFile = path.join(outDir, 'index.js')

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

await build({
  entryPoints: [path.join(root, 'server', 'src', 'index.ts')],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: 'linked',
  logLevel: 'info',
  external: ['playwright-core'],
  // 打包后的 bundle 里，CJS 依赖需要真正的 require；用 banner 注入一份
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);",
  },
})

// 运行时读取的静态配置（候选路径见 auth/merchant.ts 与 writes/merchant.ts）
mkdirSync(path.join(outDir, 'merchant'), { recursive: true })
for (const file of ['selectors.json', 'write-endpoints.json']) {
  cpSync(path.join(root, 'server', 'src', 'merchant', file), path.join(outDir, 'merchant', file))
}

// playwright-core 单独放（目录名不能是 node_modules，否则会被打包工具过滤）
const playwright = path.join(root, 'server', 'node_modules', 'playwright-core')
if (!existsSync(playwright)) {
  throw new Error('找不到 server/node_modules/playwright-core：先执行 pnpm install')
}
// pnpm 的 node_modules 是符号链接，必须 dereference，否则打出来的包指向开发机的 .pnpm
cpSync(playwright, path.join(outDir, 'playwright-core'), { recursive: true, dereference: true })

console.log(`[build-server] 完成：${outFile}`)

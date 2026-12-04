/**
 * 真实写接口录制工具（probe:write）。
 *
 * 用法：
 *   pnpm probe:write
 *   → 打开有头浏览器（复用本机登录 profile / 已开的调试端口）
 *   → 在美团经营宝里做一次真实写操作（发一条回复、改一个价、切一次接单开关…）
 *   → 回到终端按 Ctrl+C
 * 产出：docs/probe/write-<时间戳>.json（已脱敏）
 *
 * 只记录 / 从不自动启用：
 *   工具只把候选请求打印出来并写进 docs/probe/，**不会**改 write-endpoints.json、
 *   也不会置 enabled:true —— 避免把探测流量当成正式写接口。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultDataDir, loadConfig } from '../config'
import { MerchantBrowser } from './browser'
import { redactText, redactUrl } from './redact'

/** 仓库根目录下的 docs/probe（脚本以 server/ 为 cwd 运行时也不会写错地方） */
const DEFAULT_OUT_DIR = fileURLToPath(new URL('../../../docs/probe', import.meta.url))

interface WriteCandidate {
  at: string
  method: string
  url: string
  resourceType: string
  contentType?: string
  body?: string
  /** 猜测对应的操作 id（仅供参考，人工确认后再填进 write-endpoints.json） */
  guessOp?: string
}

/** 只认经营宝的业务域：`e.dianping.com`（PC 后台）与 `e.meituan.com`（部分团购接口）。
 *  埋点/风控域（catfront.dianping.com、msp.meituan.com、epassport…）一律不收，避免噪声淹没真正的写接口。 */
const WRITE_HOST = /(^|\.)(e\.dianping\.com|e\.meituan\.com)$/i

function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname
  } catch {
    return ''
  }
}

function guessOp(url: string): string | undefined {
  const text = url.toLowerCase()
  if (/reply|response|comment\/add/.test(text)) return 'review.reply / review.batch-reply'
  if (/shop|store/.test(text) && /accept|business|status|open/.test(text)) return 'store.accepting'
  if (/deal|product|goods|package/.test(text)) return 'product.create / product.update'
  if (/price|amount|fee/.test(text)) return 'price.update / price.align'
  return undefined
}

function isJsonLike(text: string | undefined): boolean {
  if (!text) return false
  const trimmed = text.trim()
  return trimmed.startsWith('{') || trimmed.startsWith('[')
}

async function main(): Promise<void> {
  // 录制要用**真实通道**的 profile：后端 merchant-web 模式读的就是这个目录里的登录态，
  // 在 mock 目录下录一次等于让用户白登录一遍（cookie 不共享）。
  // 显式给了 DATA_DIR 时以它为准（CI/临时目录）。
  const base = loadConfig()
  const config = process.env.DATA_DIR
    ? base
    : { ...base, dataSource: 'merchant-web' as const, dataDir: defaultDataDir('merchant-web') }
  const browser = new MerchantBrowser({
    userDataDir: path.join(config.dataDir, 'merchant'),
    headless: false,
    channel: config.merchantChannel,
    storageStatePath: path.join(config.dataDir, 'accounts', 'default.json'),
    cdpUrl: config.merchantCdpUrl,
  })
  const context = await browser.ensure()
  const page = await browser.page()

  const candidates: WriteCandidate[] = []

  // 输出文件：默认 docs/probe/write-<时间戳>.json；PROBE_WRITE_OUT 可指定固定路径。
  // 每录到一条就写一次盘，这样即使录制进程被直接杀掉/收进后台，候选也不会丢。
  const outFile =
    process.env.PROBE_WRITE_OUT?.trim() ||
    path.join(DEFAULT_OUT_DIR, `write-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)

  const persist = (): void => {
    fs.mkdirSync(path.dirname(outFile), { recursive: true })
    fs.writeFileSync(
      outFile,
      JSON.stringify({ recordedAt: new Date().toISOString(), total: candidates.length, candidates }, null, 1),
    )
  }

  // 监听 context 里所有页面（登录后会新开页面）
  context.on('request', (request) => {
    try {
      const url = request.url()
      if (!WRITE_HOST.test(hostOf(url))) return
      const method = request.method().toUpperCase()
      if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return
      const resourceType = request.resourceType()
      if (resourceType !== 'xhr' && resourceType !== 'fetch') return
      const body = request.postData() ?? undefined
      const headers = request.headers()
      const contentType = headers['content-type'] ?? undefined
      // 只收 JSON 写入（表单类的接单开关也常见，这里一并记录但不强求）
      if (!isJsonLike(body) && !/x-www-form-urlencoded/.test(contentType ?? '')) return

      const candidate: WriteCandidate = {
        at: new Date().toISOString(),
        method,
        url: redactUrl(url),
        resourceType,
        contentType,
        body: redactText(body)?.slice(0, 4000),
        guessOp: guessOp(url),
      }
      candidates.push(candidate)
      persist()
      console.log(
        `\n[候选 ${candidates.length}] ${candidate.method} ${candidate.url}` +
          `${candidate.guessOp ? `\n  可能对应：${candidate.guessOp}` : ''}` +
          `${candidate.body ? `\n  body: ${candidate.body.slice(0, 300)}` : ''}` +
          `\n  已写入：${outFile}`,
      )
    } catch {
      // 单个请求解析失败不影响继续录制
    }
  })

  await page.goto(config.loginUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined)

  console.log('')
  console.log('浏览器已打开。这次只做「回复评价」这一个动作：')
  console.log('  1) 登录经营宝（若尚未登录）')
  console.log('  2) 进入评价管理 → 找到要回复的那条评价 → 回复 → 提交')
  console.log('提交后候选会立刻打印并写入文件；然后回这里按 Ctrl+C 结束录制。')
  console.log('')

  let saved = false
  const save = (): void => {
    if (saved) return
    saved = true
    persist()
    console.log(`\n已导出 ${candidates.length} 条写请求候选到：${outFile}`)
    console.log('下一步：把 method / path / body 填到 server/src/merchant/write-endpoints.json，')
    console.log('       把 body 里的真实 id 换成 {{reviewId}} / {{text}} 这类占位符，再置 enabled:true。')
    console.log('       能力清单会立刻反映 recordedUpstream 的变化。')
  }

  process.on('SIGINT', () => {
    save()
    void browser.close().finally(() => process.exit(0))
  })
  process.on('SIGTERM', () => {
    save()
    void browser.close().finally(() => process.exit(0))
  })
  page.on('close', () => save())
}

void main()

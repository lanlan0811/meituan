import { createApp } from './server'
import { startBackground } from './runtime'
import { logLine } from './logs'

async function main(): Promise<void> {
  const { app, ctx } = await createApp()
  const stopBackground = startBackground(ctx)

  const close = async () => {
    stopBackground()
    await app.close()
  }
  process.on('SIGINT', () => void close().then(() => process.exit(0)))
  process.on('SIGTERM', () => void close().then(() => process.exit(0)))

  // 桌面端会传 PARENT_PID：主进程被强杀（任务管理器/崩溃）时，后端要自己退出，
  // 否则会留下一个占着 8787 的孤儿进程，下次启动直接「端口被占用」。
  const parentPid = Number(process.env.PARENT_PID ?? 0)
  if (Number.isInteger(parentPid) && parentPid > 0) {
    const timer = setInterval(() => {
      try {
        process.kill(parentPid, 0)
      } catch {
        logLine('warn', '父进程已退出，后端自行退出', { parentPid })
        clearInterval(timer)
        void close().then(() => process.exit(0))
      }
    }, 5_000)
    timer.unref()
  }

  await app.listen({ host: ctx.config.host, port: ctx.config.port })
  logLine('info', '监听中', { url: `http://${ctx.config.host}:${ctx.config.port}` })
  console.log(
    `[dental-ops] 后端已启动 http://${ctx.config.host}:${ctx.config.port}  ` +
      `dataSource=${ctx.config.dataSource}  dataDir=${ctx.config.dataDir}`,
  )
  console.log('[dental-ops] 登录态持久化 + 保活已开启；Ctrl+C 退出')
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  logLine('error', '后端启动失败', { message, stack: error instanceof Error ? error.stack : undefined })
  console.error('[dental-ops] 后端启动失败：', error)
  process.exit(1)
})

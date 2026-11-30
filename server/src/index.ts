import { createApp } from './server'
import { startBackground } from './runtime'

async function main(): Promise<void> {
  const { app, ctx } = await createApp()
  const stopBackground = startBackground(ctx)

  const close = async () => {
    stopBackground()
    await app.close()
  }
  process.on('SIGINT', () => void close().then(() => process.exit(0)))
  process.on('SIGTERM', () => void close().then(() => process.exit(0)))

  await app.listen({ host: ctx.config.host, port: ctx.config.port })
  console.log(
    `[dental-ops] 后端已启动 http://${ctx.config.host}:${ctx.config.port}  ` +
      `dataSource=${ctx.config.dataSource}  dataDir=${ctx.config.dataDir}`,
  )
  console.log('[dental-ops] 登录态持久化 + 保活已开启；Ctrl+C 退出')
}

void main()

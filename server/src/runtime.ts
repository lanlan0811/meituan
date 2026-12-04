import type { AppContext } from './server'

/**
 * 常驻任务：
 * 1) 会话保活：每 keepAliveMin 分钟访问一次经营宝，刷新滑动会话；连续 3 次失败才判定失效。
 * 2) 定时同步：登录后每 syncIntervalMin 分钟采集一次。
 */
export function startBackground(ctx: AppContext): () => void {
  const keepAliveMs = Math.max(1, ctx.config.keepAliveMin) * 60_000
  const syncMs = Math.max(1, ctx.config.syncIntervalMin) * 60_000
  let keepAliveFailures = 0

  const keepAliveTimer = setInterval(() => {
    void (async () => {
      const result = await ctx.provider.keepAlive()
      if (result.ok) {
        keepAliveFailures = 0
        if (ctx.session.isActive()) {
          ctx.session.touch()
        } else if (ctx.provider.kind === 'merchant-web') {
          // 只有真实通道需要「Cookie 其实还在、但被误判失效」时自动恢复。
          // mock 的 keepAlive 恒为 ok，照做会把用户刚「退出登录」的演示会话又登回去
          // （而且恢复出来的账号没有名字/店数，界面上是一个空账号）。
          ctx.session.login(ctx.session.account() ?? { name: '美团经营宝', storeCount: 0 })
        }
        return
      }
      if (!ctx.session.isActive()) return
      keepAliveFailures += 1
      if (keepAliveFailures >= 3) {
        ctx.session.markExpired()
        keepAliveFailures = 0
      }
    })()
  }, keepAliveMs)

  const syncTimer = setInterval(() => {
    if (!ctx.session.isActive() || ctx.sync.isRunning()) return
    ctx.sync.start()
  }, syncMs)

  return () => {
    clearInterval(keepAliveTimer)
    clearInterval(syncTimer)
  }
}

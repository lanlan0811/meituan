import type { SyncModuleResult } from '../../shared/domain'

export interface SyncRunSummaryInput {
  status: string
  modules: Array<Pick<SyncModuleResult, 'module' | 'status' | 'error' | 'warnings'>>
}

/**
 * 把「最近一次同步」翻译成给用户看的告警：
 * - 失败模块的错误原样转出（采集器未实现、登录失效、超时…）
 * - 结构改版等 warning 去重后带出
 * - 失败但没有任何模块信息时给一条兜底文案
 */
export function summarizeSyncWarnings(run: SyncRunSummaryInput | null | undefined): string[] {
  if (!run) return []
  const out: string[] = []
  for (const module of run.modules) {
    if (module.status === 'failed' && module.error && !out.includes(module.error)) {
      out.push(module.error)
    }
  }
  for (const module of run.modules) {
    // 跳过模块只提示一句「未接入」，不要把每个模块的噪音堆到告警条
    if (module.status === 'skipped') continue
    for (const warning of module.warnings ?? []) {
      if (!out.includes(warning)) out.push(warning)
    }
  }
  if (run.status === 'failed' && out.length === 0) out.push('最近一次同步失败，请查看同步记录')
  return out
}

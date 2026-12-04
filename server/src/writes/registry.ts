import type { WriteCapabilitiesResponse, WriteCapability } from '../../../shared/domain'
import { recordedUpstreamCount, totalUpstreamCount, unrecordedReason, writeEndpoint } from './merchant'
import { priceOps } from './prices'
import { productOps } from './products'
import { reviewOps } from './reviews'
import { storeOps } from './stores'
import type { WriteContext, WriteOpDefinition } from './types'

/** 全部业务写操作（顺序即界面上能力清单的顺序） */
export const writeOps: WriteOpDefinition[] = [...reviewOps, ...storeOps, ...productOps, ...priceOps]

export function findWriteOp(id: string): WriteOpDefinition | undefined {
  return writeOps.find((op) => op.id === id)
}

/**
 * 能力清单：
 * - mock：全部可用，执行后可撤销；
 * - 真实通道：未录制的一律禁用并给出原因（不猜接口），价格类还依赖 `prices` 快照。
 */
export function buildCapabilities(ctx: WriteContext): WriteCapabilitiesResponse {
  const dataSource = ctx.config.dataSource
  const items: WriteCapability[] = writeOps.map((op) => {
    let disabledReason: string | undefined
    if (dataSource === 'merchant-web') {
      disabledReason = writeEndpoint(op.id) ? op.disabledReason?.(ctx) : unrecordedReason(op.id)
    }
    return {
      id: op.id,
      module: op.module,
      label: op.label,
      description: op.description,
      kind: op.kind,
      risk: op.risk,
      enabled: !disabledReason,
      disabledReason,
      reversible: dataSource === 'mock',
    }
  })

  return {
    dataSource,
    recordedUpstream: recordedUpstreamCount(),
    totalUpstream: totalUpstreamCount(),
    items,
  }
}

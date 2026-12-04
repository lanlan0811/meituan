import { z } from 'zod'
import type { StoreRow } from '../../../shared/domain'
import { ApiError } from '../api-error'
import { replayWrite } from './merchant'
import type { WriteContext, WriteOpDefinition, WritePlan } from './types'
import { requireSnapshot } from './util'

const acceptingSchema = z.object({
  storeId: z.string().trim().min(1, '缺少门店 id').max(64),
  accepting: z.boolean(),
})

export type AcceptingInput = z.infer<typeof acceptingSchema>

export function planAccepting(ctx: WriteContext, input: AcceptingInput): WritePlan {
  const stores = requireSnapshot(ctx, 'stores', '还没有门店清单，请先同步一次再操作')
  const index = stores.findIndex((row) => row.id === input.storeId)
  if (index < 0) throw new ApiError('BAD_REQUEST', '门店不存在或已下线')
  const store = stores[index]!
  if (store.accepting === input.accepting) {
    throw new ApiError('BAD_REQUEST', `「${store.name}」接单状态已经是${input.accepting ? '开启' : '暂停'}`)
  }

  const after: StoreRow[] = stores.map((row, i) => (i === index ? { ...row, accepting: input.accepting } : row))
  return {
    patches: [{ key: 'stores', before: stores, after }],
    summary: `${input.accepting ? '开启' : '暂停'}「${store.name}」接单`,
    target: store.name,
  }
}

export const storeOps: WriteOpDefinition[] = [
  {
    id: 'store.accepting',
    module: 'stores',
    label: '接单开关',
    description: '暂停或恢复单店接单（会影响门店在美团的可预约状态）',
    kind: 'upstream',
    risk: 'high',
    schema: acceptingSchema,
    plan: (ctx, input) => planAccepting(ctx, input as AcceptingInput),
    submit: (ctx, input) => replayWrite(ctx, 'store.accepting', input as AcceptingInput),
  },
]

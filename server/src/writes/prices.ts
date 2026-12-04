import { z } from 'zod'
import type { PriceRow } from '../../../shared/domain'
import { formatPrice } from '../../../shared/seed'
import { ApiError } from '../api-error'
import { replayWrite } from './merchant'
import { syncCoverage } from './products'
import type { SnapshotPatch } from './types'
import type { WriteContext, WriteOpDefinition, WritePlan } from './types'
import { optionalSnapshot, requireSnapshot } from './util'

const priceSchema = z.object({
  rowId: z.string().trim().min(1, '缺少价格行 id').max(64),
  /** 门店名称（价格矩阵列名） */
  store: z.string().trim().min(1, '缺少门店').max(64),
  /** null = 未上架 */
  price: z.number().int().min(0, '价格不能为负').max(1_000_000, '价格超出上限').nullable(),
})

const alignSchema = z.object({
  /** 省略 = 全部列；传基准店会被拒绝 */
  store: z.string().trim().min(1).max(64).optional(),
})

export type PriceUpdateInput = z.infer<typeof priceSchema>
export type PriceAlignInput = z.infer<typeof alignSchema>

function readPrices(ctx: WriteContext) {
  return requireSnapshot(
    ctx,
    'prices',
    '真实通道尚未采集门店价格矩阵，改价功能暂不可用',
  )
}

function rowIndexOrThrow(rows: PriceRow[], rowId: string): number {
  const index = rows.findIndex((row) => row.id === rowId)
  if (index < 0) throw new ApiError('BAD_REQUEST', '价格行不存在或已下线')
  return index
}

export function planPriceUpdate(ctx: WriteContext, input: PriceUpdateInput): WritePlan {
  const prices = readPrices(ctx)
  const products = optionalSnapshot(ctx, 'products')
  const index = rowIndexOrThrow(prices.rows, input.rowId)
  const row = prices.rows[index]!
  const storeIndex = prices.stores.indexOf(input.store)
  if (storeIndex < 0) throw new ApiError('BAD_REQUEST', '门店不在价格矩阵里')
  if (storeIndex === 0 && input.price === null) {
    throw new ApiError('BAD_REQUEST', '基准店（南山旗舰店）不能下架，请先在其它门店下架后再调整基准价')
  }
  if (row.stores[storeIndex] === input.price) {
    throw new ApiError('BAD_REQUEST', '价格没有变化')
  }

  const nextRow: PriceRow = {
    ...row,
    stores: row.stores.map((price, i) => (i === storeIndex ? input.price : price)),
    ...(storeIndex === 0 && input.price !== null
      ? { basePrice: input.price, meta: `基准 ${formatPrice(input.price)}` }
      : {}),
  }
  const nextRows = prices.rows.map((item, i) => (i === index ? nextRow : item))

  const patches: SnapshotPatch[] = [
    { key: 'prices', before: prices, after: { ...prices, rows: nextRows } },
  ]
  const coverage = syncCoverage(products, nextRow)
  if (coverage) patches.push(coverage)

  const beforeLabel = row.stores[storeIndex] === null ? '未上架' : formatPrice(row.stores[storeIndex]!)
  const afterLabel = input.price === null ? '未上架' : formatPrice(input.price)
  return {
    patches,
    summary: `改价「${row.name}」· ${input.store}：${beforeLabel} → ${afterLabel}`,
    target: `${row.name} · ${input.store}`,
  }
}

export function planPriceAlign(ctx: WriteContext, input: PriceAlignInput): WritePlan {
  const prices = readPrices(ctx)
  if (!prices.rows.length) throw new ApiError('BAD_REQUEST', '价格矩阵还没有数据')

  let columns: number[]
  if (input.store) {
    const index = prices.stores.indexOf(input.store)
    if (index < 0) throw new ApiError('BAD_REQUEST', '门店不在价格矩阵里')
    if (index === 0) throw new ApiError('BAD_REQUEST', '基准店不需要对齐')
    columns = [index]
  } else {
    columns = prices.stores.map((_store, index) => index).filter((index) => index !== 0)
  }

  let changed = 0
  const nextRows = prices.rows.map((row) => ({
    ...row,
    stores: row.stores.map((price, index) => {
      if (!columns.includes(index)) return price
      if (price === null || price === row.basePrice) return price
      changed += 1
      return row.basePrice
    }),
  }))

  if (changed === 0) {
    throw new ApiError('BAD_REQUEST', '当前没有需要对齐的价格差异')
  }

  return {
    patches: [{ key: 'prices', before: prices, after: { ...prices, rows: nextRows } }],
    summary: `以基准店对齐${input.store ? `「${input.store}」` : '全部门店'} ${changed} 处价格`,
    target: input.store ?? '全部门店',
  }
}

export const priceOps: WriteOpDefinition[] = [
  {
    id: 'price.update',
    module: 'prices',
    label: '改价',
    description: '修改单个门店的团购售价，或设为未上架',
    kind: 'upstream',
    risk: 'high',
    schema: priceSchema,
    plan: (ctx, input) => planPriceUpdate(ctx, input as PriceUpdateInput),
    submit: (ctx, input) => replayWrite(ctx, 'price.update', input as PriceUpdateInput),
    disabledReason: (ctx) => (optionalSnapshot(ctx, 'prices') ? undefined : '真实通道尚未采集门店价格矩阵'),
  },
  {
    id: 'price.align',
    module: 'prices',
    label: '以基准店对齐',
    description: '把有差异的门店价改回基准店价格（未上架的门店不动）',
    kind: 'upstream',
    risk: 'high',
    schema: alignSchema,
    plan: (ctx, input) => planPriceAlign(ctx, input as PriceAlignInput),
    submit: (ctx, input) => replayWrite(ctx, 'price.align', input as PriceAlignInput),
    disabledReason: (ctx) => (optionalSnapshot(ctx, 'prices') ? undefined : '真实通道尚未采集门店价格矩阵'),
  },
]

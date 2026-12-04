import { z } from 'zod'
import type { PriceRow, ProductItem } from '../../../shared/domain'
import { formatPrice } from '../../../shared/seed'
import { ApiError } from '../api-error'
import { replayWrite } from './merchant'
import type { SnapshotPatch } from './types'
import type { WriteContext, WriteOpDefinition, WritePlan } from './types'
import { nextId, optionalSnapshot, requireSnapshot, storesOf } from './util'

const LOW_STOCK = 10

const createSchema = z.object({
  name: z.string().trim().min(1, '套餐名称不能为空').max(60, '套餐名称最多 60 字'),
  description: z.string().trim().max(120, '描述最多 120 字').optional(),
  price: z.number().int().min(0, '售价不能为负').max(1_000_000, '售价超出上限'),
  stock: z.number().int().min(0, '库存不能为负').max(1_000_000, '库存超出上限').nullable().optional(),
  storeIds: z.array(z.string().trim().min(1)).max(50).optional(),
})

const updateSchema = z.object({
  productId: z.string().trim().min(1, '缺少套餐 id').max(64),
  name: z.string().trim().min(1, '套餐名称不能为空').max(60, '套餐名称最多 60 字').optional(),
  description: z.string().trim().max(120, '描述最多 120 字').optional(),
  price: z.number().int().min(0, '售价不能为负').max(1_000_000, '售价超出上限').optional(),
  stock: z.number().int().min(0, '库存不能为负').max(1_000_000, '库存超出上限').nullable().optional(),
})

export type CreateProductInput = z.infer<typeof createSchema>
export type UpdateProductInput = z.infer<typeof updateSchema>

function statusFor(stock: number | null): ProductItem['status'] {
  return stock !== null && stock < LOW_STOCK ? 'low' : 'on'
}

function countCoverage(row: PriceRow): number {
  return row.stores.filter((price) => price !== null).length
}

export function planCreateProduct(ctx: WriteContext, input: CreateProductInput): WritePlan {
  const products = requireSnapshot(ctx, 'products', '还没有商品数据，请先同步一次再操作')
  const prices = optionalSnapshot(ctx, 'prices')

  const selectedIds = input.storeIds && input.storeIds.length ? input.storeIds : undefined
  if (selectedIds) {
    const known = new Set(storesOf(ctx).map((row) => row.id))
    const unknown = selectedIds.filter((id) => !known.has(id))
    if (unknown.length) throw new ApiError('BAD_REQUEST', `门店不存在：${unknown.join('、')}`)
  }

  const stock = input.stock ?? null
  const productId = nextId('p', products.map((item) => item.id))
  const storeNames = selectedIds
    ? storesOf(ctx)
        .filter((row) => selectedIds.includes(row.id))
        .map((row) => row.name)
    : (prices?.stores ?? [])

  const product: ProductItem = {
    id: productId,
    name: input.name,
    meta: input.description?.trim() || '新增套餐',
    price: input.price,
    sold: 0,
    stock,
    coverage: storeNames.length,
    status: statusFor(stock),
  }

  const patches: SnapshotPatch[] = [
    { key: 'products', before: products, after: [...products, product] },
  ]

  if (prices) {
    const priceRow: PriceRow = {
      id: nextId('m', prices.rows.map((row) => row.id)),
      name: input.name,
      meta: `基准 ${formatPrice(input.price)}`,
      basePrice: input.price,
      stores: prices.stores.map((name) => (storeNames.includes(name) ? input.price : null)),
    }
    patches.push({
      key: 'prices',
      before: prices,
      after: { ...prices, rows: [...prices.rows, priceRow] },
    })
  }

  return {
    patches,
    summary: `新建套餐「${input.name}」（${formatPrice(input.price)}）`,
    target: input.name,
  }
}

export function planUpdateProduct(ctx: WriteContext, input: UpdateProductInput): WritePlan {
  const products = requireSnapshot(ctx, 'products', '还没有商品数据，请先同步一次再操作')
  const prices = optionalSnapshot(ctx, 'prices')
  const index = products.findIndex((item) => item.id === input.productId)
  if (index < 0) throw new ApiError('BAD_REQUEST', '套餐不存在或已下架')

  const before = products[index]!
  const stock = input.stock === undefined ? before.stock : input.stock
  const next: ProductItem = {
    ...before,
    name: input.name ?? before.name,
    meta: input.description === undefined ? before.meta : input.description || before.meta,
    price: input.price ?? before.price,
    stock,
    status: statusFor(stock),
  }

  const patches: SnapshotPatch[] = [
    {
      key: 'products',
      before: products,
      after: products.map((item, i) => (i === index ? next : item)),
    },
  ]

  const row = prices?.rows.find((item) => item.name === before.name)
  if (prices && row && next.name !== before.name) {
    patches.push({
      key: 'prices',
      before: prices,
      after: {
        ...prices,
        rows: prices.rows.map((item) => (item.id === row.id ? { ...item, name: next.name } : item)),
      },
    })
  }

  return {
    patches,
    summary: `更新套餐「${before.name}」${next.name !== before.name ? ` → 「${next.name}」` : ''}`,
    target: next.name,
  }
}

/** 价格行覆盖率：上架门店数（price.update / 对齐后重算 products[].coverage） */
export function syncCoverage(
  products: ProductItem[] | undefined,
  row: PriceRow,
): { key: 'products'; before: ProductItem[]; after: ProductItem[] } | undefined {
  if (!products) return undefined
  const coverage = countCoverage(row)
  const hit = products.find((item) => item.name === row.name)
  if (!hit || hit.coverage === coverage) return undefined
  return {
    key: 'products',
    before: products,
    after: products.map((item) => (item.id === hit.id ? { ...item, coverage } : item)),
  }
}

export const productOps: WriteOpDefinition[] = [
  {
    id: 'product.create',
    module: 'products',
    label: '新建套餐',
    description: '新增一个团购套餐，并在价格矩阵里加一行',
    kind: 'upstream',
    risk: 'high',
    schema: createSchema,
    plan: (ctx, input) => planCreateProduct(ctx, input as CreateProductInput),
    submit: (ctx, input) => replayWrite(ctx, 'product.create', input as CreateProductInput),
  },
  {
    id: 'product.update',
    module: 'products',
    label: '编辑套餐',
    description: '修改套餐名称、描述、售价与库存（改名同步价格矩阵）',
    kind: 'upstream',
    risk: 'medium',
    schema: updateSchema,
    plan: (ctx, input) => planUpdateProduct(ctx, input as UpdateProductInput),
    submit: (ctx, input) => replayWrite(ctx, 'product.update', input as UpdateProductInput),
  },
]

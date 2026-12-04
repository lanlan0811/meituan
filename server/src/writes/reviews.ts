import { z } from 'zod'
import type { ReviewItem } from '../../../shared/domain'
import { ApiError } from '../api-error'
import type { SnapshotPatch } from './types'
import type { WriteContext, WriteOpDefinition, WritePlan } from './types'
import { replayWrite } from './merchant'
import {
  bumpReplyMeta,
  optionalSnapshot,
  requireSnapshot,
  reviewStoreId,
  shortStamp,
  storesOf,
} from './util'

export const REPLY_TEXT_MAX = 1000
export const BATCH_MAX = 50

const replySchema = z.object({
  reviewId: z.string().trim().min(1, '缺少评价 id').max(64, '评价 id 太长'),
  text: z.string().trim().min(1, '回复内容不能为空').max(REPLY_TEXT_MAX, `回复最多 ${REPLY_TEXT_MAX} 字`),
})

const batchSchema = z.object({
  reviewIds: z
    .array(z.string().trim().min(1).max(64))
    .min(1, '请先勾选要回复的评价')
    .max(BATCH_MAX, `一次最多回复 ${BATCH_MAX} 条`),
  text: z.string().trim().min(1, '回复内容不能为空').max(REPLY_TEXT_MAX, `回复最多 ${REPLY_TEXT_MAX} 字`),
})

export type ReplyInput = z.infer<typeof replySchema>
export type BatchReplyInput = z.infer<typeof batchSchema>

interface ReviewLists {
  pending: ReviewItem[]
  replied: ReviewItem[]
}

function readLists(ctx: WriteContext): ReviewLists {
  const pending = requireSnapshot(ctx, 'reviews:pending', '还没有待回复评价，请先同步一次再操作')
  const replied = optionalSnapshot(ctx, 'reviews:replied') ?? []
  return { pending, replied }
}

/** 单条回复的补丁计算（mock 直接用；真实批量回复逐条复用它） */
export function planReply(ctx: WriteContext, input: ReplyInput): WritePlan {
  const { pending, replied } = readLists(ctx)
  const review = pending.find((item) => item.id === input.reviewId)
  if (!review) {
    if (replied.some((item) => item.id === input.reviewId)) {
      throw new ApiError('CONFLICT', '这条评价已经回复过了')
    }
    throw new ApiError('BAD_REQUEST', '评价不存在或已下线')
  }

  const repliedItem: ReviewItem = {
    ...review,
    reply: { who: `商家回复 · ${shortStamp()}`, text: input.text },
  }
  const patches: SnapshotPatch[] = [
    {
      key: 'reviews:pending',
      before: pending,
      after: pending.filter((item) => item.id !== review.id),
    },
    { key: 'reviews:replied', before: replied, after: [repliedItem, ...replied] },
  ]

  const meta = optionalSnapshot(ctx, 'reviews:meta')
  const afterMeta = bumpReplyMeta(meta, reviewStoreId(ctx, review))
  if (meta && afterMeta) patches.push({ key: 'reviews:meta', before: meta, after: afterMeta })

  return {
    patches,
    summary: `回复「${review.store}」的 ${review.rating} 星评价`,
    target: review.store,
  }
}

/** 批量回复：mock 一次原子写（1 条审计）；真实通道由 service 逐条提交 */
export function planBatchReply(ctx: WriteContext, input: BatchReplyInput): WritePlan {
  const { pending, replied } = readLists(ctx)
  const ids = input.reviewIds
  if (new Set(ids).size !== ids.length) {
    throw new ApiError('BAD_REQUEST', '批量回复里有重复的评价')
  }

  const targets: ReviewItem[] = []
  for (const id of ids) {
    const review = pending.find((item) => item.id === id)
    if (!review) {
      if (replied.some((item) => item.id === id)) {
        throw new ApiError('CONFLICT', `评价 ${id} 已经回复过了，请刷新后重试`)
      }
      throw new ApiError('BAD_REQUEST', `评价 ${id} 不存在或已下线`)
    }
    targets.push(review)
  }

  const stamp = shortStamp()
  const idSet = new Set(ids)
  const patches: SnapshotPatch[] = [
    {
      key: 'reviews:pending',
      before: pending,
      after: pending.filter((item) => !idSet.has(item.id)),
    },
    {
      key: 'reviews:replied',
      before: replied,
      after: [
        ...targets.map<ReviewItem>((review) => ({
          ...review,
          reply: { who: `商家回复 · ${stamp}`, text: input.text },
        })),
        ...replied,
      ],
    },
  ]

  const meta = optionalSnapshot(ctx, 'reviews:meta')
  let afterMeta = meta
  for (const review of targets) {
    afterMeta = bumpReplyMeta(afterMeta, reviewStoreId(ctx, review))
  }
  if (meta && afterMeta) patches.push({ key: 'reviews:meta', before: meta, after: afterMeta })

  return {
    patches,
    summary: `批量回复 ${targets.length} 条评价`,
    target: `${targets.length} 条评价`,
  }
}

/**
 * 真实通道回放用的参数（模板占位符就是这些 key）。
 *
 * 单条回复只带 `{ reviewId, text }`，但经营宝的回复接口还要 `shopIdStr`，
 * 所以这里补上评价所属门店的 id / 名称 / 星级 —— 值来自**当前快照**（补丁是在提交成功后才落）。
 */
export function replyParams(
  ctx: WriteContext,
  input: { reviewId?: string; text?: string },
): Record<string, unknown> {
  const pending = optionalSnapshot(ctx, 'reviews:pending') ?? []
  const replied = optionalSnapshot(ctx, 'reviews:replied') ?? []
  const review =
    pending.find((item) => item.id === input.reviewId) ?? replied.find((item) => item.id === input.reviewId)
  return {
    reviewId: input.reviewId ?? '',
    text: input.text ?? '',
    storeId: review ? (reviewStoreId(ctx, review) ?? review.store) : '',
    storeName: review?.store ?? '',
    storeNo: review ? (storesOf(ctx).find((row) => row.id === (review.storeId ?? ''))?.storeNo ?? '') : '',
    rating: review?.rating ?? '',
    orderNo: review?.orderNo ?? '',
  }
}

export const reviewOps: WriteOpDefinition[] = [
  {
    id: 'review.reply',
    module: 'reviews',
    label: '发布回复',
    description: '回复一条待回复评价；发布后公开显示在门店页',
    kind: 'upstream',
    risk: 'medium',
    schema: replySchema,
    plan: (ctx, input) => planReply(ctx, input as ReplyInput),
    submit: (ctx, input) => replayWrite(ctx, 'review.reply', replyParams(ctx, input as ReplyInput)),
  },
  {
    id: 'review.batch-reply',
    module: 'reviews',
    label: '批量回复',
    description: '一次回复多条待回复评价（mock 原子化，真实通道逐条提交）',
    kind: 'upstream',
    risk: 'high',
    schema: batchSchema,
    plan: (ctx, input) => planBatchReply(ctx, input as BatchReplyInput),
    submit: (ctx, input) =>
      replayWrite(ctx, 'review.batch-reply', replyParams(ctx, input as { reviewId?: string; text?: string })),
  },
]

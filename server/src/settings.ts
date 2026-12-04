import type {
  ReplyTemplate,
  ReviewDraft,
  ReviewNoticeSettings,
  SettingsResponse,
  StoreSettings,
} from '../../shared/domain'
import { REPLY_TEMPLATES } from '../../shared/seed'
import { ApiError } from './api-error'
import type { Db } from './db'
import type { Snapshots } from './snapshots'

/**
 * 本地配置（营业设置 / 评价提醒 / 回复模板 / 回复草稿）。
 *
 * 单独用 kv key `settings:ops`，**不写进 `snapshot:*`**：
 * 采集器每次同步都会重写 `stores:settings`，和快照放一起会被覆盖掉。
 * 首次读取时用快照与种子初始化，之后以本地值为准。
 */
const KEY = 'settings:ops'

export const MAX_TEMPLATES = 20
export const MAX_TEMPLATE_LABEL = 20
export const MAX_TEMPLATE_TEXT = 500
export const MAX_DRAFTS = 50
export const MAX_DRAFT_TEXT = 2000

const DEFAULT_STORES: StoreSettings = {
  businessHours: '09:00 – 20:00',
  cutOffMinutes: 60,
  alertBadReview: true,
  followBasePrice: false,
}

const DEFAULT_NOTICE: ReviewNoticeSettings = {
  enabled: true,
  newReview: true,
  badReview: true,
  dailyDigest: false,
}

interface StoredSettings {
  stores?: Partial<StoreSettings>
  reviews?: {
    notice?: Partial<ReviewNoticeSettings>
    templates?: ReplyTemplate[]
    drafts?: ReviewDraft[]
  }
}

export interface SettingsPatchStores {
  businessHours?: string
  cutOffMinutes?: number
  alertBadReview?: boolean
  followBasePrice?: boolean
}

export class SettingsStore {
  constructor(
    private readonly db: Db,
    private readonly snapshots: Snapshots,
  ) {}

  private read(): StoredSettings {
    return this.db.getRaw<StoredSettings>(KEY)?.value ?? {}
  }

  private write(next: StoredSettings): void {
    this.db.setRaw(KEY, next)
  }

  /** 快照里的门店设置（真实通道由采集器写入）/ 内置默认值 */
  private defaults(): StoreSettings {
    const fromSnapshot = this.snapshots.get('stores:settings')?.value
    return { ...DEFAULT_STORES, ...(fromSnapshot ?? {}) }
  }

  get(): SettingsResponse {
    const stored = this.read()
    return {
      stores: { ...this.defaults(), ...(stored.stores ?? {}) },
      reviews: {
        notice: { ...DEFAULT_NOTICE, ...(stored.reviews?.notice ?? {}) },
        templates: clone(stored.reviews?.templates ?? defaultTemplates()),
        drafts: clone(stored.reviews?.drafts ?? []),
      },
    }
  }

  putStores(patch: SettingsPatchStores): SettingsResponse {
    const stored = this.read()
    const next: SettingsPatchStores = {}
    if (patch.businessHours !== undefined) {
      const text = patch.businessHours.trim()
      if (!text || text.length > 40) throw new ApiError('BAD_REQUEST', '营业时间需要 1–40 个字符')
      next.businessHours = text
    }
    if (patch.cutOffMinutes !== undefined) {
      if (!Number.isInteger(patch.cutOffMinutes) || patch.cutOffMinutes < 0 || patch.cutOffMinutes > 240) {
        throw new ApiError('BAD_REQUEST', '打烊前停止接单需要 0–240 分钟')
      }
      next.cutOffMinutes = patch.cutOffMinutes
    }
    if (patch.alertBadReview !== undefined) next.alertBadReview = Boolean(patch.alertBadReview)
    if (patch.followBasePrice !== undefined) next.followBasePrice = Boolean(patch.followBasePrice)
    this.write({ ...stored, stores: { ...(stored.stores ?? {}), ...next } })
    return this.get()
  }

  putNotice(patch: Partial<ReviewNoticeSettings>): SettingsResponse {
    const stored = this.read()
    const next: Partial<ReviewNoticeSettings> = {}
    for (const key of ['enabled', 'newReview', 'badReview', 'dailyDigest'] as const) {
      if (patch[key] !== undefined) next[key] = Boolean(patch[key])
    }
    this.write({
      ...stored,
      reviews: { ...(stored.reviews ?? {}), notice: { ...(stored.reviews?.notice ?? {}), ...next } },
    })
    return this.get()
  }

  putTemplates(items: ReplyTemplate[]): SettingsResponse {
    if (!Array.isArray(items)) throw new ApiError('BAD_REQUEST', '模板列表格式不对')
    if (items.length > MAX_TEMPLATES) {
      throw new ApiError('BAD_REQUEST', `模板最多 ${MAX_TEMPLATES} 条`)
    }
    const seen = new Set<string>()
    const normalized: ReplyTemplate[] = items.map((item, index) => {
      const label = String(item?.label ?? '').trim()
      const text = String(item?.text ?? '').trim()
      if (!label) throw new ApiError('BAD_REQUEST', `第 ${index + 1} 条模板缺少名称`)
      if (label.length > MAX_TEMPLATE_LABEL) {
        throw new ApiError('BAD_REQUEST', `模板名称最多 ${MAX_TEMPLATE_LABEL} 字`)
      }
      if (!text) throw new ApiError('BAD_REQUEST', `第 ${index + 1} 条模板缺少内容`)
      if (text.length > MAX_TEMPLATE_TEXT) {
        throw new ApiError('BAD_REQUEST', `模板内容最多 ${MAX_TEMPLATE_TEXT} 字`)
      }
      let id = String(item?.id ?? '').trim()
      if (!id || seen.has(id)) id = `tpl-${Date.now().toString(36)}-${index}`
      seen.add(id)
      return { id, label, text }
    })
    const stored = this.read()
    this.write({ ...stored, reviews: { ...(stored.reviews ?? {}), templates: normalized } })
    return this.get()
  }

  putDraft(reviewId: string, text: string): SettingsResponse {
    const id = reviewId.trim()
    if (!id) throw new ApiError('BAD_REQUEST', '缺少评价 id')
    const body = text ?? ''
    if (body.length > MAX_DRAFT_TEXT) {
      throw new ApiError('BAD_REQUEST', `草稿最多 ${MAX_DRAFT_TEXT} 字`)
    }
    if (!this.reviewExists(id)) {
      throw new ApiError('BAD_REQUEST', '评价不存在或已下线，无法保存草稿')
    }
    if (!body.trim()) return this.removeDraft(id)

    const stored = this.read()
    const drafts = (stored.reviews?.drafts ?? []).filter((item) => item.reviewId !== id)
    drafts.unshift({ reviewId: id, text: body, updatedAt: new Date().toISOString() })
    this.write({
      ...stored,
      reviews: { ...(stored.reviews ?? {}), drafts: drafts.slice(0, MAX_DRAFTS) },
    })
    return this.get()
  }

  removeDraft(reviewId: string): SettingsResponse {
    const stored = this.read()
    const drafts = (stored.reviews?.drafts ?? []).filter((item) => item.reviewId !== reviewId)
    this.write({ ...stored, reviews: { ...(stored.reviews ?? {}), drafts } })
    return this.get()
  }

  reset(): void {
    this.db.setRaw(KEY, {} satisfies StoredSettings)
  }

  private reviewExists(reviewId: string): boolean {
    const pending = this.snapshots.get('reviews:pending')?.value ?? []
    const replied = this.snapshots.get('reviews:replied')?.value ?? []
    return pending.some((item) => item.id === reviewId) || replied.some((item) => item.id === reviewId)
  }
}

function defaultTemplates(): ReplyTemplate[] {
  return REPLY_TEMPLATES.map((item) => ({ ...item }))
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

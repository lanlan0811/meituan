import { ApiError } from '../api-error'
import type { SyncModule } from '../sync'
import type { Collector } from './types'
import { reviewsCollector } from './reviews'
import { storesCollector } from './stores'
import { productsCollector } from './products'
import { overviewCollector } from './overview'
import { trendCollector } from './trend'

export interface CollectorMeta {
  module: SyncModule
  pagePath: string
  description: string
  implemented: boolean
}

/**
 * 采集器注册表。M0 之前全部是「未实现」的占位：同步时会明确报错，
 * 不会静默返回空数据或假数据。M0 抓包后逐个补 collect()。
 */
const DEFINITIONS: CollectorMeta[] = [
  {
    module: 'stores',
    pagePath: '/app/merchant-platform（门店/店铺管理）',
    description: '门店名、店号、商圈、评分、授权到期、接单状态',
    implemented: false,
  },
  {
    module: 'overview',
    pagePath: '/app/merchant-platform（交易分析 / 首页概览）',
    description: '核销额、到店核销、新客占比、曝光、点击率、到店数、环比',
    implemented: false,
  },
  {
    module: 'trend',
    pagePath: '/app/merchant-platform（交易分析 - 按日核销）',
    description: '近 14/30 天按日核销额',
    implemented: false,
  },
  {
    module: 'schedule',
    pagePath: '/app/merchant-platform（预约 / 预订管理）',
    description: '时段产能、待确认预约、取消原因',
    implemented: false,
  },
  {
    module: 'reviews',
    pagePath: '/app/merchant-platform（评价管理）',
    description: '待回复 / 已回复评价、星级分布、差评归因',
    implemented: false,
  },
  {
    module: 'products',
    pagePath: '/app/merchant-platform 或 e.meituan.com（商品管理）',
    description: '套餐名、售价、销量、库存、覆盖门店、状态',
    implemented: false,
  },
  {
    module: 'prices',
    pagePath: '/app/merchant-platform 或 e.meituan.com（门店价格）',
    description: '每个套餐 × 5 店的售价与是否上架',
    implemented: false,
  },
]

/** 已实现的采集器（其余仍是占位，同步时明确报「未实现」） */
const IMPLEMENTED: Partial<Record<SyncModule, Collector>> = {
  stores: storesCollector,
  overview: overviewCollector,
  trend: trendCollector,
  reviews: reviewsCollector,
  products: productsCollector,
}

export function listCollectors(): CollectorMeta[] {
  return DEFINITIONS.map((item) => ({
    ...item,
    implemented: Boolean(IMPLEMENTED[item.module]),
  }))
}

export function getCollector(module: SyncModule): Collector | undefined {
  const implemented = IMPLEMENTED[module]
  if (implemented) return implemented
  const meta = DEFINITIONS.find((item) => item.module === module)
  if (!meta) return undefined
  return {
    ...meta,
    implemented: false,
    async collect() {
      throw new ApiError(
        'NOT_SUPPORTED',
        `${module}：采集器尚未实现。先跑 pnpm probe:merchant 抓一次真实接口，再按 docs/merchant-map.md 补 collect()`,
      )
    },
  }
}

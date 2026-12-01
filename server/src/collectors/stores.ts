import type { StoreRow, StoreSettings, SyncLogEntry } from '../../../shared/domain'
import { ApiError } from '../api-error'
import { MerchantApi } from '../merchant/api'
import type { Collector, CollectorContext, RawCapture } from './types'
import { fetchMerchantShops } from './reviews'

interface DataListResponse {
  data?: {
    dataList?: Array<{ dpShopId?: number | string; shopName?: string; shopScore?: string }>
  }
}

/**
 * 门店采集器：纯 API。
 * - 门店清单：POST /gateway/merchant/general/shopinfo
 * - 门店评分：POST /gateway/merchant/review/shop/dataList
 * 交易额/曝光等指标属于交易分析模块，待后续接口接入后补充。
 */
export const storesCollector: Collector = {
  module: 'stores',
  pagePath: '/merchant/portal/common/cityshop（门店清单）',
  description: '门店清单 + 评分（纯 API，覆盖账号下全部门店）',
  implemented: true,
  async collect({ page, now }: CollectorContext) {
    const api = new MerchantApi(page, 'stores')
    const shops = await fetchMerchantShops(api)
    // 接口异常会返回空列表：此时不能把已有门店快照覆盖成 0 家，直接失败保住旧数据
    if (shops.length === 0) {
      throw new ApiError(
        'UPSTREAM_FAILED',
        'shopinfo 没有返回任何门店（通常是登录态失效或页面停在登录域），本次不同步门店数据',
      )
    }
    const ids = shops.map((shop) => Number(shop.id)).filter((id) => Number.isFinite(id) && id > 0)

    const dataList = await api.call<DataListResponse>('/gateway/merchant/review/shop/dataList', {
      method: 'POST',
      body: { platform: 1, dateType: 2, sort: 'desc', sortType: 1, shopIds: ids, pageNo: 1, pageSize: 20 },
    })
    const scoreById = new Map(
      (dataList.data?.dataList ?? []).map((item) => [
        String(item.dpShopId ?? ''),
        Number.parseFloat(String(item.shopScore ?? '0')) || 0,
      ]),
    )

    const items: StoreRow[] = shops.map((shop) => ({
      id: shop.id,
      name: shop.name,
      district: (shop.address ?? '').replace(/^.{0,6}(省|市)/, '').slice(0, 18),
      storeNo: shop.mtShopId ?? shop.id,
      rating: scoreById.get(shop.id) ?? 0,
      // 交易类指标等「交易分析」采集器接入后再填，先留 0 并在前端标注未接入
      revenue: 0,
      exposure: 0,
      ctr: 0,
      visits: 0,
      mom: 0,
      authExpiresAt: '',
      authExpiringSoon: false,
      accepting: true,
    }))

    const settings: StoreSettings = {
      businessHours: '09:00 – 20:00',
      cutOffMinutes: 0,
      alertBadReview: false,
      followBasePrice: false,
    }

    const log: SyncLogEntry[] = [
      {
        at: now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
        text: `已同步 ${items.length} 家门店（门店清单/评分）`,
        ok: true,
      },
    ]

    const warnings: string[] = []
    if (!items.length) warnings.push('shopinfo 接口没有返回门店')
    warnings.push('交易额/曝光/客流等指标尚未接入（等交易分析采集器）')

    return {
      snapshots: [
        { key: 'stores', value: items },
        { key: 'stores:settings', value: settings },
        { key: 'stores:log', value: log },
      ],
      raw: api.takeRaw() as RawCapture[],
      warnings,
    }
  },
}

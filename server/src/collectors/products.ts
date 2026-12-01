import type { ProductItem } from '../../../shared/domain'
import { ApiError } from '../api-error'
import { MerchantApi } from '../merchant/api'
import type { Collector, CollectorContext, RawCapture } from './types'

interface ProductSku {
  price?: string
  marketPrice?: string
  count?: number | null
}

interface ProductSales {
  salesInfoVoList?: Array<{ platform?: number; sales?: number }>
}

interface ProductVo {
  dpProductId?: number | string
  mtProductId?: number | string
  productName?: string
  skuInfoList?: ProductSku[]
  productSalesInfoVo?: ProductSales
  nonGenericExtraInfo?: { sys_serviceType?: string }
  shopInfos?: unknown[]
  poiIds?: unknown[]
  stockInfoVO?: { totalStock?: number; stock?: number } | null
  productShowFlag?: { flagName?: string | null }
}

interface ProductListResponse {
  data?: {
    pageParam?: { totalSize?: number; pageSize?: number }
    productInfoVOList?: ProductVo[]
  }
}

interface DealCountResponse {
  data?: {
    onlineCount?: number
    offlineCount?: number
    draftCount?: number
    approvingCount?: number
    rejectedCount?: number
  }
}

function toProductItem(product: ProductVo, index: number): ProductItem {
  const sku = product.skuInfoList?.[0]
  const sales = (product.productSalesInfoVo?.salesInfoVoList ?? []).reduce(
    (sum, item) => sum + Number(item.sales ?? 0),
    0,
  )
  const stock = product.stockInfoVO?.totalStock ?? product.stockInfoVO?.stock ?? null
  return {
    id: String(product.dpProductId ?? product.mtProductId ?? `product-${index}`),
    name: String(product.productName ?? '未命名商品'),
    meta: `${product.nonGenericExtraInfo?.sys_serviceType ?? '团购'} · ${product.skuInfoList?.length ?? 0} 个规格`,
    price: Number.parseFloat(String(sku?.price ?? '0')) || 0,
    sold: sales,
    stock: typeof stock === 'number' ? stock : null,
    coverage: Array.isArray(product.shopInfos)
      ? product.shopInfos.length
      : Array.isArray(product.poiIds)
        ? product.poiIds.length
        : 0,
    status: typeof stock === 'number' && stock > 0 && stock < 10 ? 'low' : 'on',
  }
}

/**
 * 团购商品采集器（纯 API）：
 *  - POST /gateway/v1/scp/dzbiz/api/merchant/united/product/list
 *  - POST /gateway/v1/scp/dzbiz/api/merchant/united/dealgroup/queryDealCount
 * showStatus=101 表示「已上架」；目前只采上架商品，下架/草稿数量在 warnings 里提示。
 */
export const productsCollector: Collector = {
  module: 'products',
  pagePath: '/sc-react-apps/display-web/DealList',
  description: '团购商品：上架套餐名/售价/销量/库存/覆盖门店（纯 API）',
  implemented: true,
  async collect({ page }: CollectorContext) {
    const api = new MerchantApi(page, 'products')
    const all: ProductVo[] = []
    let total = 0

    for (let pageNo = 1; pageNo <= 10; pageNo += 1) {
      const pageData = await api.call<ProductListResponse>(
        '/gateway/v1/scp/dzbiz/api/merchant/united/product/list',
        {
          method: 'POST',
          body: {
            pageNo,
            pageSize: 10,
            productType: 0,
            showStatus: 101,
            dpShopIds: ['0'],
            sortFieldVo: { fields: 'create_time', sortType: 'desc' },
          },
        },
      )
      const list = pageData.data?.productInfoVOList ?? []
      total = Number(pageData.data?.pageParam?.totalSize ?? list.length)
      all.push(...list)
      if (all.length >= total || list.length === 0) break
    }

    // 状态统计接口不稳定（偶发 605），只当附加信息，失败不影响商品数据
    const counts = await api
      .call<DealCountResponse>('/gateway/v1/scp/dzbiz/api/merchant/united/dealgroup/queryDealCount', {
        method: 'POST',
        body: { shopIds: ['0'] },
      })
      .catch(() => null)

    const items = all.map(toProductItem)
    if (items.length === 0) {
      // 空列表通常是接口打到错误域名/登录态失效：不要覆盖已有商品快照
      throw new ApiError('UPSTREAM_FAILED', 'product/list 没有返回上架商品（可能是登录态失效），本次不同步商品')
    }
    const warnings: string[] = []
    const countsData = counts?.data
    if (countsData) {
      warnings.push(
        `商品状态：上架 ${countsData.onlineCount ?? items.length} / 下架 ${countsData.offlineCount ?? 0} / 草稿 ${countsData.draftCount ?? 0}（当前只采上架）`,
      )
    }

    return {
      snapshots: [{ key: 'products', value: items }],
      raw: api.takeRaw() as RawCapture[],
      warnings,
    }
  },
}

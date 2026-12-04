/**
 * 演示数据（mock 数据源的唯一来源）。
 *
 * - 后端 mock 适配器用它初始化 SQLite 快照；
 * - 前端 `src/data/mock.ts` 只是 re-export，页面 import 不用改；
 * - 接真实经营宝数据后，这份数据只用于本地开发/离线兜底，不参与生产展示。
 */
import type {
  CapacityRow,
  CellLevel,
  DayOffset,
  KpiItem,
  PendingAppointment,
  PriceRow,
  ProductItem,
  RangeKey,
  ReplyTemplate,
  ReviewItem,
  StoreRow,
} from './domain'

export const RANGE_META: Record<RangeKey, { label: string; sub: string }> = {
  today: { label: '今日', sub: '11月30日 · 5 家门店 · 数据每 5 分钟同步' },
  '7d': { label: '近 7 天', sub: '11月24日 – 11月30日 · 5 家门店 · 数据每 5 分钟同步' },
  '30d': { label: '近 30 天', sub: '11月1日 – 11月30日 · 5 家门店 · 数据每 5 分钟同步' },
}

export const KPIS: Record<RangeKey, KpiItem[]> = {
  today: [
    { label: '核销额', value: '¥32,180', delta: '8.6%', tone: 'up', showArrow: true, note: '较昨日' },
    { label: '到店核销', value: '96', unit: '单', delta: '5.2%', tone: 'up', showArrow: true, note: '较昨日' },
    { label: '新客占比', value: '68.2', unit: '%', delta: '1.4pt', tone: 'up', showArrow: true, note: '较昨日' },
    { label: '5 店均分', value: '4.69', delta: '+0.01', tone: 'up', note: '较昨日 · 128 条评价' },
  ],
  '7d': [
    { label: '核销额', value: '¥218,240', delta: '12.4%', tone: 'up', showArrow: true, note: '较上周' },
    { label: '到店核销', value: '642', unit: '单', delta: '9.1%', tone: 'up', showArrow: true, note: '较上周' },
    { label: '新客占比', value: '65.8', unit: '%', delta: '2.1pt', tone: 'up', showArrow: true, note: '较上周' },
    { label: '5 店均分', value: '4.69', delta: '+0.03', tone: 'up', note: '较上周 · 128 条评价' },
  ],
  '30d': [
    { label: '核销额', value: '¥892,460', delta: '14.8%', tone: 'up', showArrow: true, note: '较上月' },
    { label: '到店核销', value: '2,684', unit: '单', delta: '11.2%', tone: 'up', showArrow: true, note: '较上月' },
    { label: '新客占比', value: '63.4', unit: '%', delta: '0.9pt', tone: 'up', showArrow: true, note: '较上月' },
    { label: '5 店均分', value: '4.71', delta: '+0.05', tone: 'up', note: '较上月 · 512 条评价' },
  ],
}

/** 按核销额降序，概览与门店页共用同一份口径 */
export const STORES: StoreRow[] = [
  {
    id: 'nanshan',
    name: '南山旗舰店',
    district: '南山 · 海岸城',
    storeNo: '88421093',
    rating: 4.81,
    revenue: 68420,
    exposure: 58420,
    ctr: 6.8,
    visits: 192,
    mom: 9.4,
    redeemedCount: 180,
    pendingCount: 22,
    refundedCount: 3,
    authExpiresAt: '12/19',
    authExpiringSoon: false,
    accepting: true,
  },
  {
    id: 'futian',
    name: '福田中心店',
    district: '福田 · 车公庙',
    storeNo: '88421776',
    rating: 4.76,
    revenue: 52180,
    exposure: 49180,
    ctr: 6.1,
    visits: 158,
    mom: 15.2,
    redeemedCount: 148,
    pendingCount: 18,
    refundedCount: 2,
    authExpiresAt: '12/06',
    authExpiringSoon: true,
    accepting: true,
  },
  {
    id: 'baoan',
    name: '宝安壹方城店',
    district: '宝安 · 新湖路',
    storeNo: '88423088',
    rating: 4.7,
    revenue: 41260,
    exposure: 42060,
    ctr: 5.4,
    visits: 132,
    mom: 6.1,
    redeemedCount: 124,
    pendingCount: 15,
    refundedCount: 2,
    authExpiresAt: '12/04',
    authExpiringSoon: true,
    accepting: true,
  },
  {
    id: 'luohu',
    name: '罗湖口岸店',
    district: '罗湖 · 人民南',
    storeNo: '88422415',
    rating: 4.62,
    revenue: 34900,
    exposure: 38940,
    ctr: 4.9,
    visits: 108,
    mom: -3.8,
    redeemedCount: 100,
    pendingCount: 12,
    refundedCount: 1,
    authExpiresAt: '12/03',
    authExpiringSoon: true,
    accepting: true,
  },
  {
    id: 'longhua',
    name: '龙华壹城店',
    district: '龙华 · 民治',
    storeNo: '88423619',
    rating: 4.55,
    revenue: 21480,
    exposure: 31270,
    ctr: 3.7,
    visits: 94,
    mom: 18.6,
    redeemedCount: 90,
    pendingCount: 10,
    refundedCount: 1,
    authExpiresAt: '2027/01/12',
    authExpiringSoon: false,
    accepting: true,
  },
]

export const STORE_TOTALS = {
  rating: 4.69,
  exposure: 219870,
  ctr: 5.6,
  visits: 684,
  revenue: 218240,
}

export const SLOT_LABELS = ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00']

const CAPACITY_TODAY: CapacityRow[] = [
  {
    store: '南山旗舰店',
    slots: [[3, 5], [5, 5], [4, 5], [2, 5], [3, 5], [5, 5], [5, 5], [4, 5], [3, 5], [4, 5], [2, 5]],
  },
  {
    store: '福田中心店',
    slots: [[2, 4], [4, 4], [4, 4], [1, 4], [2, 4], [4, 4], [3, 4], [4, 4], [2, 4], [3, 4], [1, 4]],
  },
  {
    store: '宝安壹方城店',
    slots: [[2, 4], [3, 4], [3, 4], [1, 4], [2, 4], [4, 4], [3, 4], [3, 4], [2, 4], [2, 4], [1, 4]],
  },
  {
    store: '罗湖口岸店',
    slots: [[1, 3], [2, 3], [2, 3], [1, 3], [1, 3], [3, 3], [2, 3], [2, 3], [1, 3], [2, 3], [1, 3]],
  },
  {
    store: '龙华壹城店',
    slots: [[1, 3], [2, 3], [1, 3], [0, 3], [1, 3], [2, 3], [2, 3], [1, 3], [1, 3], [2, 3], [0, 3]],
  },
]

export const DAY_META: Record<DayOffset, { label: string; weekday: string; pending: number }> = {
  '-1': { label: '11月29日', weekday: '周日', pending: 0 },
  '0': { label: '11月30日', weekday: '周一', pending: 21 },
  '1': { label: '12月01日', weekday: '周二', pending: 3 },
}

/** 昨天更满、明天更空：用同一份排班推导，避免出现「换日期数据不变」的假交互 */
export function capacityFor(offset: DayOffset): CapacityRow[] {
  if (offset === 0) return CAPACITY_TODAY
  return CAPACITY_TODAY.map((row) => ({
    store: row.store,
    slots: row.slots.map(([used, cap]): [number, number] => {
      const next = offset < 0 ? Math.min(cap, used + (used < cap ? 1 : 0)) : Math.max(0, used - 3)
      return [next, cap]
    }),
  }))
}

export function capacityStats(rows: CapacityRow[]) {
  let used = 0
  let total = 0
  let fullSlots = 0
  for (const row of rows) {
    for (const [u, c] of row.slots) {
      used += u
      total += c
      if (c > 0 && u === c) fullSlots += 1
    }
  }
  return { used, total, fullSlots }
}

export function cellLevel(used: number, cap: number): CellLevel {
  if (used === 0) return '0'
  if (used >= cap) return 'full'
  const ratio = used / cap
  if (ratio <= 0.5) return '1'
  if (ratio <= 0.7) return '2'
  return '3'
}

export const PENDING_TODAY: PendingAppointment[] = [
  { id: 'a1', time: '14:00', store: '南山旗舰店', project: '超声波洁牙', source: '团购 · 昨晚 20:41 下单', patient: '李**' },
  { id: 'a2', time: '14:30', store: '福田中心店', project: '3M 树脂补牙', source: '团购 · 今天 09:12 下单', patient: '王**' },
  { id: 'a3', time: '15:00', store: '南山旗舰店', project: '儿童全口涂氟', source: '到店咨询 · 前台登记', patient: '张**' },
  { id: 'a4', time: '15:30', store: '宝安壹方城店', project: '种植术后复查', source: '电话预约 · 吴医生', patient: '陈**' },
  { id: 'a5', time: '16:00', store: '罗湖口岸店', project: '正畸复诊', source: '团购 · 11/27 下单', patient: '黄**' },
]

export const CANCEL_REASONS = [
  { label: '时间冲突', value: 3 },
  { label: '价格原因', value: 2 },
  { label: '等待过久', value: 2 },
  { label: '其他', value: 1 },
]

export const REVIEWS_PENDING: ReviewItem[] = [
  {
    id: 'r1',
    rating: 2,
    store: '南山旗舰店',
    storeId: 'nanshan',
    project: '超声波洁牙 · 新客',
    time: '11-30 10:24',
    patient: '张**',
    orderNo: '88421093-0387',
    reason: '等待时长',
    body: '约的是十点，十点四十才叫到号。洗牙本身还行，但等待太久，前台也没说还要等多久，下次不敢约周末了。',
  },
  {
    id: 'r2',
    rating: 3,
    store: '罗湖口岸店',
    storeId: 'luohu',
    project: '3M 树脂补牙',
    time: '11-29 16:40',
    patient: '王**',
    orderNo: '88422415-0142',
    reason: '价格沟通',
    body: '团购页写 280 元补一颗，结账多收了 88 元材料费，问前台才说是进口树脂差价。价格能不能提前写在团购页上？',
  },
  {
    id: 'r3',
    rating: 1,
    store: '龙华壹城店',
    storeId: 'longhua',
    project: '超声波洁牙',
    time: '11-28 09:15',
    patient: '陈**',
    orderNo: '88423619-0076',
    reason: '环境',
    body: '门店正在装修，进门一股油漆味，孩子在等候区一直咳。治疗没问题，但环境确实影响体验，希望提前告知。',
  },
]

export const REVIEWS_REPLIED: ReviewItem[] = [
  {
    id: 'r4',
    rating: 5,
    store: '福田中心店',
    storeId: 'futian',
    project: '种植咨询',
    time: '11-29 18:02',
    body: '陈医生把种植方案讲得很清楚，片子也拍了，费用一项项说明，没有推销。',
    reply: {
      who: '商家回复 · 11-29 19:10',
      text: '感谢您把体验写下来。陈医生每周三、周六出诊，复查可以直接在美团上预约，我们把方案与费用清单也留了一份在您的病历里。',
    },
  },
  {
    id: 'r5',
    rating: 5,
    store: '宝安壹方城店',
    storeId: 'baoan',
    project: '儿童全口涂氟',
    time: '11-28 16:10',
    body: '带三岁小孩涂氟，医生很有耐心，全程哄着做完，还教了刷牙方法。',
    reply: {
      who: '商家回复 · 11-28 17:02',
      text: '谢谢您的信任。孩子第一次配合得这么好，下次半年来复查就可以，我们会在日历里帮您记着。',
    },
  },
]

export const RATING_DIST = [
  { star: 5, count: 107 },
  { star: 4, count: 11 },
  { star: 3, count: 4 },
  { star: 2, count: 3 },
  { star: 1, count: 3 },
]

export const RATING_SUMMARY = { score: 4.69, total: 128, bad: 6, replied: 119, replyRate: 97 }

export const REVIEW_REASONS = [
  { label: '等待时长', value: 3 },
  { label: '价格沟通', value: 2 },
  { label: '环境', value: 1 },
]

/**
 * 按门店的评价汇总种子：各店星级分布相加必须等于 RATING_DIST（128 条），
 * 已回复数相加为 RATING_SUMMARY.replied（119 条），差评归因相加为 REVIEW_REASONS。
 * 仅 mock 数据源使用；真实通道由 reviews 采集器按门店排行/评价列表生成。
 */
export const STORE_RATING_DIST: Record<string, Array<{ star: number; count: number }>> = {
  nanshan: [
    { star: 5, count: 30 },
    { star: 4, count: 3 },
    { star: 3, count: 1 },
    { star: 2, count: 1 },
    { star: 1, count: 1 },
  ],
  futian: [
    { star: 5, count: 25 },
    { star: 4, count: 2 },
    { star: 3, count: 1 },
    { star: 2, count: 1 },
    { star: 1, count: 0 },
  ],
  baoan: [
    { star: 5, count: 20 },
    { star: 4, count: 2 },
    { star: 3, count: 1 },
    { star: 2, count: 1 },
    { star: 1, count: 1 },
  ],
  luohu: [
    { star: 5, count: 18 },
    { star: 4, count: 2 },
    { star: 3, count: 1 },
    { star: 2, count: 0 },
    { star: 1, count: 1 },
  ],
  longhua: [
    { star: 5, count: 14 },
    { star: 4, count: 2 },
    { star: 3, count: 0 },
    { star: 2, count: 0 },
    { star: 1, count: 0 },
  ],
}

export const STORE_REVIEW_REPLIED: Record<string, number> = {
  nanshan: 33,
  futian: 27,
  baoan: 23,
  luohu: 20,
  longhua: 16,
}

export const STORE_REVIEW_REASONS: Record<string, Array<{ label: string; value: number }>> = {
  nanshan: [{ label: '等待时长', value: 2 }],
  futian: [{ label: '等待时长', value: 1 }],
  baoan: [{ label: '价格沟通', value: 1 }],
  luohu: [{ label: '价格沟通', value: 1 }],
  longhua: [{ label: '环境', value: 1 }],
}

export const REPLY_TEMPLATES: ReplyTemplate[] = [
  {
    id: 'apology',
    label: '歉意 + 补偿',
    text: '很抱歉让您等了这么久。周末上午是我们的高峰，10:00 的号确实排到了 10:40。我们已把周末新客改约到 09:00 或 13:00，并让前台提前告知预计等待时间。下次您来，凭这条评价可以直接找店长优先安排。',
  },
  {
    id: 'wait',
    label: '说明等待',
    text: '感谢您的反馈。洗牙项目按预约到店，周末上午 3 台椅位同时运转，等位时间会比工作日长。我们已加开 09:00 时段并设置叫号提示，方便您按号到店。',
  },
  {
    id: 'revisit',
    label: '邀请复诊',
    text: '谢谢您愿意把真实感受写下来。等待问题我们会在本周内调整排班，前台也会在您到店时先说明预计时长。欢迎您再来一次，我让店长亲自接待。',
  },
]

export const PRODUCTS: ProductItem[] = [
  { id: 'p1', name: '单人超声波洁牙', meta: '洁牙 · 含抛光 · 30 分钟', price: 99, sold: 428, stock: 120, coverage: 5, status: 'on' },
  { id: 'p2', name: '双人洁牙 + 喷砂', meta: '洁牙 · 双人 · 45 分钟', price: 199, sold: 186, stock: 48, coverage: 5, status: 'on' },
  { id: 'p3', name: '3M 树脂补牙（首颗）', meta: '补牙 · 含检查 · 40 分钟', price: 280, sold: 143, stock: 9, coverage: 5, status: 'low' },
  { id: 'p4', name: '儿童全口涂氟', meta: '儿牙 · 3–12 岁 · 20 分钟', price: 128, sold: 92, stock: 85, coverage: 4, status: 'on' },
  { id: 'p5', name: '隐形矫正初诊方案', meta: '正畸 · 预约金 · 到店补差价', price: 0, sold: 61, stock: null, coverage: 5, status: 'on' },
  { id: 'p6', name: '韩国进口种植牙（1 颗）', meta: '种植 · 含植体 · 需面诊', price: 3980, sold: 24, stock: 6, coverage: 3, status: 'low' },
]

/** 价格矩阵的列顺序，第一列是基准店 */
export const PRICE_STORES = ['南山旗舰店', '福田中心店', '宝安壹方城店', '罗湖口岸店', '龙华壹城店']
export const PRICE_STORE_NOS = ['88421093', '88421776', '88423088', '88422415', '88423619']

export const PRICE_ROWS: PriceRow[] = [
  { id: 'm1', name: '单人超声波洁牙', meta: '基准 ¥99', basePrice: 99, stores: [99, 99, 109, 99, 89] },
  { id: 'm2', name: '双人洁牙 + 喷砂', meta: '基准 ¥199', basePrice: 199, stores: [199, 199, 199, 189, 179] },
  { id: 'm3', name: '3M 树脂补牙（首颗）', meta: '基准 ¥280', basePrice: 280, stores: [280, 280, 268, 280, 290] },
  { id: 'm4', name: '儿童全口涂氟', meta: '基准 ¥128', basePrice: 128, stores: [128, 138, 128, 128, null] },
  { id: 'm5', name: '隐形矫正初诊方案', meta: '基准 ¥0 预约金', basePrice: 0, stores: [0, 0, 0, 0, 0] },
  { id: 'm6', name: '韩国进口种植牙（1 颗）', meta: '基准 ¥3,980', basePrice: 3980, stores: [3980, null, 3880, null, null] },
]

export function countPriceDiffs(rows: PriceRow[] = PRICE_ROWS) {
  let n = 0
  for (const row of rows) {
    for (const price of row.stores) {
      if (price !== null && price !== row.basePrice) n += 1
    }
  }
  return n
}

export function maxPriceGap(rows: PriceRow[] = PRICE_ROWS) {
  let max = 0
  for (const row of rows) {
    for (const price of row.stores) {
      if (price !== null) max = Math.max(max, Math.abs(price - row.basePrice))
    }
  }
  return max
}

export function formatPrice(value: number) {
  return `¥${value.toLocaleString('zh-CN')}`
}

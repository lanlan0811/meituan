import type { TrendSeries } from '../data/types'

interface TrendChartProps {
  series: TrendSeries
  /** 用于 aria-label 的说明 */
  title?: string
}

const W = 720
const H = 210
const LEFT = 44
const RIGHT = 8
const TOP = 16
const BOTTOM = 46

const kFormat = (value: number) => `${Math.round(value / 1000)}k`
const shortDate = (iso: string) => {
  const [, month, day] = iso.split('-')
  return `${month}/${day}`
}

/**
 * 核销额趋势：数据驱动折线（替代原来的静态 SVG 路径）。
 * 视觉参数（网格、周末底纹、末点标注）沿用画布原型的比例。
 */
export function TrendChart({ series, title = '核销额趋势' }: TrendChartProps) {
  const points = series.points
  if (points.length < 2) {
    return <div className="ms-chart-empty">还没有足够的趋势数据</div>
  }

  const values = points.map((point) => point.value)
  const rawMax = Math.max(...values)
  const rawMin = Math.min(...values)
  const step = 5000
  const max = Math.ceil(rawMax / step) * step
  const min = Math.floor(rawMin / step) * step
  const span = Math.max(1, max - min)
  const plotW = W - LEFT - RIGHT
  const plotH = H - TOP - BOTTOM

  const x = (index: number) => LEFT + (index / (points.length - 1)) * plotW
  const y = (value: number) => TOP + (1 - (value - min) / span) * plotH

  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)} ${y(point.value).toFixed(1)}`).join(' ')
  const area = `${line} L${x(points.length - 1).toFixed(1)} ${(TOP + plotH).toFixed(1)} L${LEFT} ${(TOP + plotH).toFixed(1)} Z`

  const gridValues = [max, min + span / 2, min]
  const weekendIndex = points.map((point, index) => (series.weekendDates.includes(point.date) ? index : -1)).filter((index) => index >= 0)
  const bandWidth = plotW / Math.max(1, points.length - 1)
  const labelIndexes = [0, Math.round((points.length - 1) / 4), Math.round((points.length - 1) / 2), Math.round(((points.length - 1) * 3) / 4), points.length - 1]
  const last = points[points.length - 1]

  return (
    <div className="ms-chart-wrap">
      <svg
        className="ms-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${title}：最近 ${points.length} 天，最后一天 ${new Date(last.date).getMonth() + 1}月${new Date(last.date).getDate()}日 ${Math.round(last.value / 100) / 10} 万元`}
      >
        <defs>
          <linearGradient id="ms-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--ts-color-action-primary)" stopOpacity="0.16" />
            <stop offset="1" stopColor="var(--ts-color-action-primary)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {weekendIndex.map((index) => (
          <rect
            key={index}
            x={Math.max(LEFT, x(index) - bandWidth / 2)}
            y={TOP}
            width={bandWidth}
            height={plotH}
            fill="var(--ts-color-bg-sunken)"
          />
        ))}

        <g stroke="var(--ts-color-border-subtle)" strokeWidth="1">
          {gridValues.map((value) => (
            <line key={value} x1={LEFT} y1={y(value)} x2={W - RIGHT} y2={y(value)} />
          ))}
        </g>

        <g fill="var(--ts-color-text-muted)" fontFamily="var(--ts-font-mono)" fontSize="10" textAnchor="end">
          {gridValues.map((value) => (
            <text key={value} x={LEFT - 8} y={y(value) + 4}>
              {kFormat(value)}
            </text>
          ))}
        </g>

        <path d={area} fill="url(#ms-fill)" />
        <path d={line} fill="none" stroke="var(--ts-color-action-primary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={x(points.length - 1)} cy={y(last.value)} r="3.5" fill="var(--ts-color-action-primary)" />
        <text
          x={x(points.length - 1) - 6}
          y={y(last.value) - 10}
          textAnchor="end"
          fontFamily="var(--ts-font-mono)"
          fontSize="10"
          fill="var(--ts-color-text-primary)"
        >
          {kFormat(last.value)}
        </text>

        <g fill="var(--ts-color-text-muted)" fontFamily="var(--ts-font-mono)" fontSize="10">
          {labelIndexes.map((index, order) => (
            <text
              key={`${index}-${order}`}
              x={x(index)}
              y={H - 14}
              textAnchor={order === 0 ? 'start' : order === labelIndexes.length - 1 ? 'end' : 'middle'}
              fill={order === labelIndexes.length - 1 ? 'var(--ts-color-text-primary)' : undefined}
            >
              {order === labelIndexes.length - 1 ? '今日' : shortDate(points[index]!.date)}
            </text>
          ))}
        </g>
      </svg>
    </div>
  )
}

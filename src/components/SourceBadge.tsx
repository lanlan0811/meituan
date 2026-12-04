import type { DataSource } from '../data/types'

/**
 * 数据源徽标：让「这次写操作到底改了什么」一眼可见。
 * mock = 只改本机快照、可撤销；真实通道 = 提交到美团、不可撤销。
 */
export function SourceBadge({ dataSource, className }: { dataSource: DataSource; className?: string }) {
  const mock = dataSource === 'mock'
  return (
    <span
      className={`ts-badge ${mock ? 'ts-badge--info' : 'ts-badge--warning'} ms-source${
        className ? ` ${className}` : ''
      }`}
      title={mock ? '写操作只改本机快照，可撤销' : '写操作会提交到美团，不可撤销'}
    >
      {mock ? '模拟数据 · 可撤销' : '真实数据 · 不可撤销'}
    </span>
  )
}

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { useSchedule } from '../data/hooks'
import { cellLevel, SLOT_LABELS } from '../data/mock'
import type { DayOffset } from '../data/types'
import { useToast } from '../store/ToastStore'

const ARROW_RIGHT = <path d="M4 12h16M14 6l6 6-6 6" />
const CHEVRON_LEFT = <path d="M15 6l-6 6 6 6" />
const CHEVRON_RIGHT = <path d="M9 6l6 6-6 6" />

const OFFSETS: DayOffset[] = [-1, 0, 1]

export function SchedulePage() {
  const { showToast } = useToast()
  const [offset, setOffset] = useState<DayOffset>(0)
  const query = useSchedule(offset)
  const data = query.data

  if (query.isLoading) return <PageSkeleton rows={4} />
  if (query.isError || !data) {
    return <PageError error={query.error} onRetry={() => void query.refetch()} />
  }

  const isToday = offset === 0
  const rows = data.capacity
  const maxReason = Math.max(1, ...data.cancelReasons.map((item) => item.value))
  const cancelTotal = data.cancelReasons.reduce((sum, item) => sum + item.value, 0)

  const shift = (delta: number) => {
    const index = OFFSETS.indexOf(offset)
    const next = OFFSETS[index + delta]
    if (next === undefined) {
      showToast('目前只同步昨天 / 今天 / 明天三天的排期')
      return
    }
    setOffset(next)
  }

  const loadOf = (slots: Array<[number, number]>) => {
    const used = slots.reduce((sum, [u]) => sum + u, 0)
    const total = slots.reduce((sum, [, c]) => sum + c, 0)
    return total === 0 ? 0 : Math.round((used / total) * 100)
  }

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">预约排期</h1>
          <p className="ms-sub">5 家门店{isToday ? '今日' : data.label}到店安排 · 每 30 分钟刷新一次空闲时段</p>
        </div>
        <div className="ms-top__actions">
          <div className="ms-datenav">
            <button type="button" className="ts-icon-btn" aria-label="前一天" onClick={() => shift(-1)}>
              <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                {CHEVRON_LEFT}
              </svg>
            </button>
            <span className="ms-datenav__label">
              {data.label} <span>{data.weekday}</span>
            </span>
            <button type="button" className="ts-icon-btn" aria-label="后一天" onClick={() => shift(1)}>
              <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                {CHEVRON_RIGHT}
              </svg>
            </button>
          </div>
          <button type="button" className="ts-btn ts-btn--secondary" onClick={() => setOffset(0)}>
            今天
          </button>
          <button
            type="button"
            className="ts-btn ts-btn--primary"
            onClick={() => showToast('只读模式：新建预约不会提交到美团')}
          >
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span>新建预约</span>
          </button>
        </div>
      </div>

      <div className="ms-body">
        <section className="ms-stats" aria-label="当日排期概览">
          <div className="ms-stat">
            <span className="ms-stat__value">{data.stats.used}</span>
            <span className="ms-stat__label">已排 / {data.stats.total} 个时段</span>
          </div>
          <div className="ms-stat">
            <span className="ms-stat__value">{data.pendingTotal}</span>
            <span className="ms-stat__label">待前台确认</span>
          </div>
          <div className="ms-stat">
            <span className="ms-stat__value">{data.stats.fullSlots}</span>
            <span className="ms-stat__label">已满时段</span>
          </div>
          <div className="ms-stat">
            <span className="ms-stat__value">{data.stats.arrivalRate}%</span>
            <span className="ms-stat__label">昨日到店率</span>
          </div>
        </section>

        <section className="ms-card">
          <div className="ms-card__head">
            <div>
              <h2 className="ms-card__title">今日时段产能</h2>
              <p className="ms-card__meta">
                已约 / 可约 · 按门店分行
                <DataStamp updatedAt={data.updatedAt} />
              </p>
            </div>
            <Link className="ms-link" to="/stores">
              门店设置
              <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                {ARROW_RIGHT}
              </svg>
            </Link>
          </div>
          <div className="ms-card__body ms-scroll">
            <table className="ms-grid">
              <caption className="ms-sr">
                5 家门店 {SLOT_LABELS[0]} 至 {SLOT_LABELS[SLOT_LABELS.length - 1]} 每个时段的已约与可约数量
              </caption>
              <thead>
                <tr>
                  <th scope="col">门店 / 负荷</th>
                  {SLOT_LABELS.map((label) => (
                    <th key={label} scope="col" className={isToday && label === '17:00' ? 'ms-now' : undefined}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={SLOT_LABELS.length + 1} className="ms-empty">
                      经营宝暂未提供预约排期数据（该模块未接入）
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={row.store}>
                      <th scope="row">
                        <span className="ms-grid__store">
                          <span className="ms-grid__name">{row.store}</span>
                          <span className="ms-num">{loadOf(row.slots)}%</span>
                        </span>
                      </th>
                      {row.slots.map(([used, cap], index) => (
                        <td key={`${row.store}-${SLOT_LABELS[index]}`}>
                          <span className={`ms-cell ms-cell--${cellLevel(used, cap)}`}>
                            {used}/{cap}
                          </span>
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            <div className="ms-legend">
              <span className="ms-legend__item"><i className="ms-swatch ms-swatch--0" />空档</span>
              <span className="ms-legend__item"><i className="ms-swatch ms-swatch--1" />1–4 成</span>
              <span className="ms-legend__item"><i className="ms-swatch ms-swatch--2" />5–7 成</span>
              <span className="ms-legend__item"><i className="ms-swatch ms-swatch--3" />8–9 成</span>
              <span className="ms-legend__item"><i className="ms-swatch ms-swatch--full" />满号</span>
              <span style={{ marginLeft: 'auto' }}>浅色格可继续放号，深色格建议改约</span>
            </div>
          </div>
        </section>

        <div className="ms-split ms-split--detail">
          <section className="ms-card">
            <div className="ms-card__head">
              <div>
                <h2 className="ms-card__title">待确认预约</h2>
                <p className="ms-card__meta">{data.pendingTotal} 条 · 需在到店前 2 小时确认</p>
              </div>
              <button
                type="button"
                className="ms-link ms-link--btn"
                onClick={() => showToast('只读模式：暂不支持查看全部待确认预约')}
              >
                查看全部
                <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  {ARROW_RIGHT}
                </svg>
              </button>
            </div>
            <div className="ms-card__body ms-scroll" style={{ paddingLeft: '0', paddingRight: '0', paddingBottom: '0' }}>
              <table className="ms-table">
                <thead>
                  <tr>
                    <th scope="col">时段</th>
                    <th scope="col">门店</th>
                    <th scope="col">项目</th>
                    <th scope="col">患者</th>
                    <th scope="col" style={{ textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pending.length > 0 ? (
                    data.pending.map((item) => (
                      <tr key={item.id}>
                        <td className="ms-time">{item.time}</td>
                        <td>{item.store}</td>
                        <td>
                          <span className="ms-proj">
                            {item.project}
                            <span className="ms-proj__meta">{item.source}</span>
                          </span>
                        </td>
                        <td>{item.patient}</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="ts-btn ts-btn--sm ts-btn--secondary"
                            onClick={() => showToast('只读模式：确认预约不会提交到美团')}
                          >
                            确认
                          </button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="ms-empty">
                        {isToday ? '今天的预约都已确认' : '该日期暂无待确认预约'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="ms-card">
            <div className="ms-card__head">
              <div>
                <h2 className="ms-card__title">
                  {isToday ? '今日' : data.label}取消 {cancelTotal} 单
                </h2>
                <p className="ms-card__meta">按取消原因</p>
              </div>
            </div>
            <div className="ms-card__body">
              <div className="ms-reasons">
                {data.cancelReasons.length ? (
                  data.cancelReasons.map((reason) => (
                    <div className="ms-reason" key={reason.label}>
                      <span className="ms-reason__label">{reason.label}</span>
                      <span className="ms-reason__track">
                        <span
                          className="ms-reason__bar"
                          style={{ width: `${Math.round((reason.value / maxReason) * 100)}%` }}
                        />
                      </span>
                      <span className="ms-reason__num">{reason.value}</span>
                    </div>
                  ))
                ) : (
                  <p className="ms-empty">当天没有取消记录</p>
                )}
              </div>
              <p className="ms-tip">
                <strong>14:00–16:00 是 5 店共同高峰。</strong>复查与洁牙类预约建议引导到 09:00–11:00，能少排 40 分钟等位。
              </p>
            </div>
          </section>
        </div>

        <p className="ms-foot">
          <span>产能来自各门店当日排班，医生临时请假时整段会变为不可约。</span>
          <span>数据来自美团经营宝</span>
        </p>
      </div>
    </>
  )
}

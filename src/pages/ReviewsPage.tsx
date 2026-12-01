import { useMemo, useState } from 'react'
import { Drawer } from '../components/Drawer'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { Tabs } from '../components/Tabs'
import { REPLY_TEMPLATES } from '../data/mock'
import type { ReviewItem } from '../data/types'
import { useReviews, useStores } from '../data/hooks'
import { useToast } from '../store/ToastStore'

type TabKey = 'pending' | 'replied'

const ALL_STORES = '全部门店'

const starLevel = (rating: number) => {
  if (rating >= 4.5) return 'high'
  if (rating <= 2) return 'low'
  return 'mid'
}

function Stars({ rating }: { rating: number }) {
  return (
    <span className={`ms-stars ms-stars--${starLevel(rating)}`}>
      <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.7l6.2-.9z" />
      </svg>
      {rating.toFixed(1)}
    </span>
  )
}

export function ReviewsPage() {
  const { showToast } = useToast()
  const [tab, setTab] = useState<TabKey>('pending')
  const [storeFilter, setStoreFilter] = useState(ALL_STORES)
  const [target, setTarget] = useState<ReviewItem | null>(null)
  const [text, setText] = useState('')

  const storeParam = storeFilter === ALL_STORES ? undefined : storeFilter
  const listQuery = useReviews(tab, storeParam)
  const pendingQuery = useReviews('pending', storeParam)
  const storesQuery = useStores()

  const data = listQuery.data
  const summary = data?.summary
  const replyRate = summary?.replyRate ?? 0
  const maxDist = Math.max(1, ...(data?.dist.map((item) => item.count) ?? [1]))
  const maxReason = Math.max(1, ...(data?.reasons.map((item) => item.value) ?? [1]))

  const storeOptions = useMemo(
    () => storesQuery.data?.items.map((store) => store.name) ?? [],
    [storesQuery.data],
  )

  if (listQuery.isLoading) return <PageSkeleton rows={3} />
  if (listQuery.isError || !data || !summary) {
    return <PageError error={listQuery.error} onRetry={() => void listQuery.refetch()} />
  }

  const pendingCount = pendingQuery.data?.items.length ?? 0

  const openReply = (review: ReviewItem) => {
    setTarget(review)
    setText('')
  }

  const closeReply = () => {
    setTarget(null)
    setText('')
  }

  const publish = () => {
    if (!target) return
    if (!text.trim()) {
      showToast('回复内容不能为空')
      return
    }
    showToast('只读模式：回复已生成草稿，不会提交到美团')
    closeReply()
  }

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">评价管理</h1>
          <p className="ms-sub">
            近 30 天 {summary.total} 条评价 · {storeOptions.length} 家门店汇总 · 待回复 {pendingCount} 条
          </p>
        </div>
        <div className="ms-top__actions">
          <button
            type="button"
            className="ts-btn ts-btn--secondary"
            onClick={() => showToast('只读模式：提醒设置不会提交到美团')}
          >
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 16V10a6 6 0 0 1 12 0v6l2 2H4z" />
              <path d="M10 21h4" />
            </svg>
            <span>提醒设置</span>
          </button>
          <button
            type="button"
            className="ts-btn ts-btn--primary"
            onClick={() => showToast('只读模式：批量回复不会提交到美团')}
          >
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 3L3 10.5l7 2.5 2.5 7z" />
              <path d="M21 3l-9 9" />
            </svg>
            <span>批量回复</span>
          </button>
        </div>
      </div>

      <div className="ms-body">
        <div className="ms-split ms-split--reviews">
          <section className="ms-card ms-tabs-card">
            <div className="ts-i-tabs">
              <div style={{ padding: '0 var(--ts-space-5)' }}>
                <Tabs<TabKey>
                  value={tab}
                  onChange={setTab}
                  ariaLabel="评价状态"
                  tabs={[
                    { value: 'pending', label: `待回复 ${pendingCount}` },
                    { value: 'replied', label: `已回复 ${summary.replied}` },
                  ]}
                />
              </div>

              <section className="ts-i-tabs__panel" role="tabpanel">
                <div className="ms-toolbar">
                  <span className="ms-toolbar__count">
                    {tab === 'pending'
                      ? '按时间倒序 · 超 24 小时会在店铺页降权'
                      : `最近回复 ${data.items.length} 条 · 总体回复率 ${replyRate}%`}
                  </span>
                  <select
                    className="ts-select ms-select-sm"
                    aria-label="按门店筛选"
                    value={storeFilter}
                    onChange={(event) => setStoreFilter(event.target.value)}
                  >
                    <option value={ALL_STORES}>{ALL_STORES}</option>
                    {storeOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>

                {data.items.length === 0 ? (
                  <p className="ms-empty">
                    {tab === 'pending'
                      ? `${storeFilter === ALL_STORES ? '所有门店' : storeFilter}没有待回复的评价`
                      : `${storeFilter === ALL_STORES ? '所有门店' : storeFilter}暂无已回复评价`}
                  </p>
                ) : (
                  data.items.map((review) => (
                    <article className="ms-review" key={review.id}>
                      <div className="ms-review__head">
                        <Stars rating={review.rating} />
                        <span className="ms-review__store">{review.store}</span>
                        <span className="ms-review__meta">{review.project}</span>
                        <time className="ms-review__time">{review.time}</time>
                      </div>
                      <p className="ms-review__body">{review.body}</p>

                      {review.reply ? (
                        <div className="ms-reply">
                          <span className="ms-reply__who">{review.reply.who}</span>
                          {review.reply.text}
                        </div>
                      ) : (
                        <div className="ms-review__foot">
                          <span className="ms-review__meta">
                            {review.patient ? `患者 ${review.patient} · ` : ''}
                            订单 {review.orderNo} · 归因：{review.reason}
                          </span>
                          <button
                            type="button"
                            className="ts-btn ts-btn--sm ts-btn--secondary"
                            onClick={() => openReply(review)}
                          >
                            回复这条
                          </button>
                        </div>
                      )}
                    </article>
                  ))
                )}
              </section>
            </div>
          </section>

          <div className="ms-col">
            <section className="ms-card">
              <div className="ms-card__head">
                <div>
                  <h2 className="ms-card__title">口碑概览</h2>
                  <p className="ms-card__meta">
                    近 30 天 · 5 店合并
                    <DataStamp updatedAt={data.updatedAt} />
                  </p>
                </div>
              </div>
              <div className="ms-card__body">
                <div className="ms-score">
                  <span className="ms-score__value">{summary.score}</span>
                  <span className="ms-score__meta">
                    {summary.total} 条评价
                    <br />
                    差评 {summary.bad} 条 · 回复率 {replyRate}%
                  </span>
                </div>
                <div className="ms-dist">
                  {data.dist.map((item) => (
                    <div
                      className={item.star <= 2 ? 'ms-dist__row ms-dist__row--low' : 'ms-dist__row'}
                      key={item.star}
                    >
                      <span>{item.star} 星</span>
                      <span className="ms-dist__track">
                        <span
                          className="ms-dist__bar"
                          style={{ width: `${Math.round((item.count / maxDist) * 100)}%` }}
                        />
                      </span>
                      <span className="ms-dist__num">{item.count}</span>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="ms-card">
              <div className="ms-card__head">
                <div>
                  <h2 className="ms-card__title">差评归因</h2>
                  <p className="ms-card__meta">{summary.bad} 条 · 近 30 天</p>
                </div>
              </div>
              <div className="ms-card__body">
                <div className="ms-reasons">
                  {data.reasons.map((reason) => (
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
                  ))}
                </div>
              </div>
            </section>

            <section className="ms-card">
              <div className="ms-card__head">
                <div>
                  <h2 className="ms-card__title">口碑提醒</h2>
                  <p className="ms-card__meta">本周</p>
                </div>
              </div>
              <div className="ms-card__body">
                <div className="ms-insight">
                  <div className="ms-insight__item">
                    <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 7v6M12 16.5v.5" />
                    </svg>
                    <span>
                      近 30 天共 <strong>{summary.total}</strong> 条评价，平均分 <strong>{summary.score}</strong>。
                    </span>
                  </div>
                  <div className="ms-insight__item">
                    <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 7v5l3.5 2" />
                    </svg>
                    <span>
                      待回复 <strong>{pendingCount}</strong> 条；差评 <strong>{summary.bad}</strong> 条，差评回复率{' '}
                      <strong>{summary.replyRate}%</strong>。
                    </span>
                  </div>
                  <div className="ms-insight__item">
                    <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M7.5 12.5l3 3 6-6" />
                    </svg>
                    <span>
                      {storeOptions.length} 家门店，5 星评价{' '}
                      <strong>{data.dist.find((item) => item.star === 5)?.count ?? 0}</strong> 条。
                    </span>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>

        <p className="ms-foot">
          <span>回复会公开显示在门店页，发布后不可删除，只能追评。</span>
          <span>{data.updatedAt ? '数据来自美团经营宝' : '示例数据'}</span>
        </p>
      </div>

      <Drawer
        open={target !== null}
        onClose={closeReply}
        title="回复评价"
        footer={
          <>
            <button
              type="button"
              className="ts-btn ts-btn--secondary"
              onClick={() => {
                showToast('只读模式：草稿已保存到本机')
                closeReply()
              }}
            >
              保存草稿
            </button>
            <button type="button" className="ts-btn ts-btn--primary" onClick={publish}>
              发布回复
            </button>
          </>
        }
      >
        {target && (
          <>
            <blockquote className="ms-quote">
              <span className="ms-quote__meta">
                {target.store} · {target.rating.toFixed(1)} 分
              </span>
              <span>{target.body}</span>
            </blockquote>

            <div className="ms-field">
              <span className="ts-field__label">快捷模板</span>
              <div className="ms-templates">
                {REPLY_TEMPLATES.map((template) => (
                  <button
                    type="button"
                    className="ts-btn ts-btn--sm ts-btn--secondary"
                    key={template.id}
                    onClick={() => setText(template.text)}
                  >
                    {template.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="ts-field" htmlFor="reply-text" style={{ marginTop: 'var(--ts-space-3)' }}>
              <span className="ts-field__label">回复内容</span>
              <textarea
                className="ts-input ms-textarea"
                id="reply-text"
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder="写清发生了什么、我们怎么改，不用道歉套话。"
              />
            </label>
            <p className="ms-hint">回复会公开显示在门店页；当前为只读模式，不会真的发布。</p>
          </>
        )}
      </Drawer>
    </>
  )
}

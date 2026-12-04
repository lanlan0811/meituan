import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Drawer } from '../components/Drawer'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Modal } from '../components/Modal'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { Switch } from '../components/Switch'
import { Tabs } from '../components/Tabs'
import { api } from '../data/api'
import { describeError } from '../data/client'
import { useReviews, useSettings, useWriteCapabilities } from '../data/hooks'
import { useWriteAction } from '../data/writes'
import type { ReplyTemplate, ReviewItem, ReviewNoticeSettings } from '../data/types'
import { useScopedStore } from '../store/StoreScopeStore'
import { useToast } from '../store/ToastStore'

type TabKey = 'pending' | 'replied'
type ConfirmKind = 'reply' | 'batch' | null

const MAX_BATCH = 50
const MAX_REPLY = 1000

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

const stampLabel = (iso: string) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(
    date.getHours(),
  ).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function ReviewsPage() {
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const write = useWriteAction()
  const scope = useScopedStore()

  const [tab, setTab] = useState<TabKey>('pending')
  const [target, setTarget] = useState<ReviewItem | null>(null)
  const [text, setText] = useState('')
  const [confirmKind, setConfirmKind] = useState<ConfirmKind>(null)
  const [busy, setBusy] = useState(false)

  const [batchOpen, setBatchOpen] = useState(false)
  const [batchSelected, setBatchSelected] = useState<string[]>([])
  const [batchText, setBatchText] = useState('')

  const [noticeOpen, setNoticeOpen] = useState(false)
  const [noticeForm, setNoticeForm] = useState<ReviewNoticeSettings | null>(null)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [templateDraft, setTemplateDraft] = useState<ReplyTemplate[]>([])

  const listQuery = useReviews(tab, scope.activeId)
  const pendingQuery = useReviews('pending', scope.activeId)
  const settingsQuery = useSettings()
  const capabilitiesQuery = useWriteCapabilities()

  const settings = settingsQuery.data
  const notice = settings?.reviews.notice
  const templates = settings?.reviews.templates ?? []
  const drafts = settings?.reviews.drafts ?? []

  const data = listQuery.data
  const summary = data?.summary
  const replyRate = summary?.replyRate ?? 0
  const maxDist = Math.max(1, ...(data?.dist.map((item) => item.count) ?? [1]))
  const maxReason = Math.max(1, ...(data?.reasons.map((item) => item.value) ?? [1]))
  const scopeLabel = scope.store?.name ?? '全部门店'

  useEffect(() => {
    if (notice && !noticeForm) setNoticeForm(notice)
  }, [notice, noticeForm])

  const pendingItems = pendingQuery.data?.items ?? []
  const lowRatingPending = useMemo(
    () => pendingItems.filter((item) => item.rating <= 2),
    [pendingItems],
  )

  if (listQuery.isLoading || scope.loading || settingsQuery.isLoading || capabilitiesQuery.isLoading) {
    return <PageSkeleton rows={3} />
  }
  if (listQuery.isError || !data || !summary) {
    return <PageError error={listQuery.error} onRetry={() => void listQuery.refetch()} />
  }

  const pendingCount = pendingItems.length
  const dataSource = capabilitiesQuery.data?.dataSource ?? 'mock'
  const irreversible = dataSource === 'merchant-web'
  const replyCapability = capabilitiesQuery.data?.items.find((item) => item.id === 'review.reply')
  const batchCapability = capabilitiesQuery.data?.items.find((item) => item.id === 'review.batch-reply')
  const replyDisabled = Boolean(capabilitiesQuery.data && !replyCapability?.enabled)
  const batchDisabled = Boolean(capabilitiesQuery.data && !batchCapability?.enabled)

  const draftOf = (reviewId: string) => drafts.find((item) => item.reviewId === reviewId)

  const openReply = (review: ReviewItem) => {
    const draft = draftOf(review.id)
    setTarget(review)
    setText(draft?.text ?? '')
  }

  const closeReply = () => {
    setTarget(null)
    setText('')
  }

  const submitReply = async () => {
    if (!target || busy) return
    if (!text.trim()) {
      showToast('回复内容不能为空')
      return
    }
    setBusy(true)
    const response = await write('review.reply', { reviewId: target.id, text })
    setBusy(false)
    setConfirmKind(null)
    if (response) closeReply()
  }

  const saveDraft = async () => {
    if (!target) return
    try {
      await api.putDraft(target.id, text)
      await queryClient.invalidateQueries({ queryKey: ['settings'] })
      showToast('草稿已保存到本机')
      closeReply()
    } catch (error) {
      showToast(describeError(error, '草稿保存失败'))
    }
  }

  const removeDraft = async () => {
    if (!target) return
    try {
      await api.deleteDraft(target.id)
      await queryClient.invalidateQueries({ queryKey: ['settings'] })
      showToast('草稿已删除')
    } catch (error) {
      showToast(describeError(error, '删除草稿失败'))
    }
  }

  const openBatch = () => {
    setBatchSelected([])
    setBatchText('')
    setBatchOpen(true)
  }

  const toggleBatch = (reviewId: string) => {
    setBatchSelected((previous) =>
      previous.includes(reviewId)
        ? previous.filter((id) => id !== reviewId)
        : previous.length >= MAX_BATCH
          ? previous
          : [...previous, reviewId],
    )
  }

  const submitBatch = async () => {
    if (busy) return
    if (!batchSelected.length) {
      showToast('请先勾选要回复的评价')
      return
    }
    setBusy(true)
    const response = await write('review.batch-reply', {
      reviewIds: batchSelected,
      text: batchText,
    })
    setBusy(false)
    setConfirmKind(null)
    if (response) {
      setBatchOpen(false)
      setBatchSelected([])
      setBatchText('')
    }
  }

  const saveNotice = async () => {
    if (!noticeForm) return
    try {
      await api.putSettingsNotice(noticeForm)
      await queryClient.invalidateQueries({ queryKey: ['settings'] })
      showToast('提醒设置已保存到本机')
      setNoticeOpen(false)
    } catch (error) {
      showToast(describeError(error, '保存失败'))
    }
  }

  const openTemplates = () => {
    setTemplateDraft(templates.map((item) => ({ ...item })))
    setTemplatesOpen(true)
  }

  const saveTemplates = async () => {
    try {
      await api.putSettingsTemplates(templateDraft.filter((item) => item.label.trim() && item.text.trim()))
      await queryClient.invalidateQueries({ queryKey: ['settings'] })
      showToast('回复模板已保存到本机')
      setTemplatesOpen(false)
    } catch (error) {
      showToast(describeError(error, '模板保存失败'))
    }
  }

  const alertBadReview = settings?.stores.alertBadReview !== false

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">评价管理</h1>
          <p className="ms-sub">
            {scope.store
              ? `${scope.store.name} · ${summary.total} 条评价 · 待回复 ${pendingCount} 条`
              : `近 30 天 ${summary.total} 条评价 · ${scope.stores.length} 家门店汇总 · 待回复 ${pendingCount} 条`}
          </p>
        </div>
        <div className="ms-top__actions">
          <button type="button" className="ts-btn ts-btn--secondary" onClick={() => setNoticeOpen(true)}>
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 16V10a6 6 0 0 1 12 0v6l2 2H4z" />
              <path d="M10 21h4" />
            </svg>
            <span>提醒设置</span>
          </button>
          <button
            type="button"
            className="ts-btn ts-btn--primary"
            onClick={openBatch}
            disabled={batchDisabled}
            title={batchDisabled ? batchCapability?.disabledReason : undefined}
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
        {alertBadReview && lowRatingPending.length > 0 ? (
          <div className="ms-notice ms-notice--danger" role="status">
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v6M12 16.5v.5" />
            </svg>
            <div className="ms-notice__text">
              <span className="ms-notice__title">
                有 {lowRatingPending.length} 条 1–2 星差评还没回复
              </span>
              <span className="ms-notice__hint">
                {lowRatingPending.map((item) => item.store).join('、')} · 越早回复越不容易掉权重
              </span>
            </div>
            <div className="ms-notice__actions">
              <button
                type="button"
                className="ts-btn ts-btn--sm ts-btn--secondary"
                onClick={() => {
                  setTab('pending')
                  openReply(lowRatingPending[0]!)
                }}
              >
                去回复
              </button>
            </div>
          </div>
        ) : null}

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
                  <span className="ts-badge" title="在左侧「当前店铺」切换筛选">
                    范围：{scopeLabel}
                  </span>
                </div>

                {data.items.length === 0 ? (
                  <p className="ms-empty">
                    {tab === 'pending'
                      ? `${scope.store?.name ?? '所有门店'}没有待回复的评价`
                      : `${scope.store?.name ?? '所有门店'}暂无已回复评价`}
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
                            {draftOf(review.id) ? ' · 有草稿' : ''}
                          </span>
                          <button
                            type="button"
                            className="ts-btn ts-btn--sm ts-btn--secondary"
                            onClick={() => openReply(review)}
                            disabled={replyDisabled}
                            title={replyDisabled ? replyCapability?.disabledReason : undefined}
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
                    {scope.store ? `${scope.store.name} · 门店口径` : `近 30 天 · ${scope.stores.length} 店合并`}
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
                  <p className="ms-card__meta">
                    {summary.bad} 条 · {scope.store ? '门店口径' : '近 30 天'}
                  </p>
                </div>
              </div>
              <div className="ms-card__body">
                {data.reasons.length === 0 ? (
                  <p className="ms-empty">该门店暂无差评归因数据</p>
                ) : (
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
                )}
              </div>
            </section>

            <section className="ms-card">
              <div className="ms-card__head">
                <div>
                  <h2 className="ms-card__title">快捷模板</h2>
                  <p className="ms-card__meta">保存在本机，回复抽屉里一键带入</p>
                </div>
                <button type="button" className="ms-link ms-link--btn" onClick={openTemplates}>
                  管理模板
                </button>
              </div>
              <div className="ms-card__body">
                {templates.length === 0 ? (
                  <p className="ms-empty">还没有模板，点「管理模板」新增一条</p>
                ) : (
                  <div className="ms-template-list">
                    {templates.map((template) => (
                      <div className="ms-template" key={template.id}>
                        <span className="ms-template__label">{template.label}</span>
                        <span className="ms-template__text">{template.text}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="ms-card">
              <div className="ms-card__head">
                <div>
                  <h2 className="ms-card__title">口碑提醒</h2>
                  <p className="ms-card__meta">
                    {notice?.enabled === false ? '提醒已关闭' : '本周'}
                  </p>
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
                      {scope.store ? `${scope.store.name} · 门店口径` : '近 30 天'}共{' '}
                      <strong>{summary.total}</strong> 条评价，平均分 <strong>{summary.score}</strong>。
                    </span>
                  </div>
                  <div className="ms-insight__item">
                    <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 7v5l3.5 2" />
                    </svg>
                    <span>
                      待回复 <strong>{pendingCount}</strong> 条；差评 <strong>{summary.bad}</strong> 条，
                      {scope.store ? '回复率' : '差评回复率'} <strong>{summary.replyRate}%</strong>。
                    </span>
                  </div>
                  <div className="ms-insight__item">
                    <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M7.5 12.5l3 3 6-6" />
                    </svg>
                    <span>
                      {scope.store ? scope.store.name : `${scope.stores.length} 家门店`}，5 星评价{' '}
                      <strong>{data.dist.find((item) => item.star === 5)?.count ?? 0}</strong> 条。
                    </span>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>

        <p className="ms-foot">
          <span>
            {irreversible
              ? '真实通道：回复会直接发布到美团，发布后不可撤销。'
              : '模拟通道：回复只改本机快照，可在操作记录里撤销。'}
          </span>
          <span>{data.updatedAt ? '数据来自美团经营宝' : '示例数据'}</span>
        </p>
      </div>

      <Drawer
        open={target !== null}
        onClose={closeReply}
        title="回复评价"
        footer={
          <>
            {target && draftOf(target.id) ? (
              <button type="button" className="ts-btn ts-btn--ghost" onClick={() => void removeDraft()}>
                删除草稿
              </button>
            ) : null}
            <button type="button" className="ts-btn ts-btn--secondary" onClick={() => void saveDraft()}>
              保存草稿
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--primary"
              onClick={() => setConfirmKind('reply')}
              disabled={busy}
            >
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

            {draftOf(target.id) ? (
              <p className="ms-hint ms-hint--inline">
                已自动载入 {stampLabel(draftOf(target.id)!.updatedAt)} 保存的草稿。
              </p>
            ) : null}

            <div className="ms-field">
              <span className="ts-field__label">快捷模板</span>
              <div className="ms-templates">
                {templates.map((template) => (
                  <button
                    type="button"
                    className="ts-btn ts-btn--sm ts-btn--secondary"
                    key={template.id}
                    onClick={() => setText(template.text)}
                  >
                    {template.label}
                  </button>
                ))}
                {templates.length === 0 ? <span className="ms-hint ms-hint--inline">还没有模板</span> : null}
              </div>
            </div>

            <label className="ts-field" htmlFor="reply-text" style={{ marginTop: 'var(--ts-space-3)' }}>
              <span className="ts-field__label">回复内容（{text.length}/{MAX_REPLY}）</span>
              <textarea
                className="ts-input ms-textarea"
                id="reply-text"
                value={text}
                maxLength={MAX_REPLY}
                onChange={(event) => setText(event.target.value)}
                placeholder="写清发生了什么、我们怎么改，不用道歉套话。"
              />
            </label>
            <p className="ms-hint">
              {irreversible
                ? '真实通道：回复会公开显示在门店页，发布后不可删除，只能追评。'
                : '模拟通道：发布后可在操作记录里撤销，不会影响美团。'}
            </p>
          </>
        )}
      </Drawer>

      <Drawer
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        title="批量回复"
        footer={
          <>
            <span className="ms-hint ms-hint--inline">
              已选 {batchSelected.length}/{MAX_BATCH}
            </span>
            <button type="button" className="ts-btn ts-btn--secondary" onClick={() => setBatchOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--primary"
              onClick={() => setConfirmKind('batch')}
              disabled={busy || batchSelected.length === 0}
            >
              发布 {batchSelected.length || ''} 条回复
            </button>
          </>
        }
      >
        <p className="ms-hint ms-hint--inline">勾选待回复的评价（最多 {MAX_BATCH} 条），同一段文案会回复给每一条。</p>
        <div className="ms-batch-list">
          {pendingItems.length === 0 ? (
            <p className="ms-empty">当前筛选下没有待回复评价</p>
          ) : (
            pendingItems.map((review) => (
              <label className="ms-batch-item" key={review.id}>
                <input
                  type="checkbox"
                  checked={batchSelected.includes(review.id)}
                  onChange={() => toggleBatch(review.id)}
                />
                <span className="ms-batch-item__main">
                  <span className="ms-batch-item__head">
                    <Stars rating={review.rating} />
                    <span>{review.store}</span>
                    <span className="ms-review__meta">{review.time}</span>
                  </span>
                  <span className="ms-batch-item__body">{review.body}</span>
                </span>
              </label>
            ))
          )}
        </div>
        <div className="ms-field" style={{ marginTop: 'var(--ts-space-4)' }}>
          <span className="ts-field__label">回复内容（{batchText.length}/{MAX_REPLY}）</span>
          <textarea
            className="ts-input ms-textarea"
            value={batchText}
            maxLength={MAX_REPLY}
            onChange={(event) => setBatchText(event.target.value)}
            placeholder="同一段文案会回复给勾选的每一条评价。"
          />
        </div>
        <div className="ms-templates" style={{ marginTop: 'var(--ts-space-2)' }}>
          {templates.map((template) => (
            <button
              type="button"
              className="ts-btn ts-btn--sm ts-btn--secondary"
              key={`batch-${template.id}`}
              onClick={() => setBatchText(template.text)}
            >
              {template.label}
            </button>
          ))}
        </div>
      </Drawer>

      <ConfirmDialog
        open={confirmKind === 'reply'}
        title="发布这条回复？"
        irreversible={irreversible}
        busy={busy}
        confirmLabel="确认发布"
        description={
          target ? `回复「${target.store}」的 ${target.rating.toFixed(1)} 分评价，内容 ${text.length} 字。` : undefined
        }
        onClose={() => setConfirmKind(null)}
        onConfirm={() => void submitReply()}
      >
        <p className="ms-confirm__quote">{text}</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmKind === 'batch'}
        title={`批量回复 ${batchSelected.length} 条评价？`}
        irreversible={irreversible}
        busy={busy}
        confirmLabel="确认批量发布"
        description="勾选的评价会依次提交；模拟通道一次生效并可一键撤销，真实通道逐条提交且不可撤销。"
        onClose={() => setConfirmKind(null)}
        onConfirm={() => void submitBatch()}
      >
        <p className="ms-confirm__quote">{batchText}</p>
      </ConfirmDialog>

      <Modal
        open={noticeOpen}
        onClose={() => setNoticeOpen(false)}
        title="评价提醒设置"
        footer={
          <>
            <button type="button" className="ts-btn ts-btn--secondary" onClick={() => setNoticeOpen(false)}>
              取消
            </button>
            <button type="button" className="ts-btn ts-btn--primary" onClick={() => void saveNotice()}>
              保存设置
            </button>
          </>
        }
      >
        {noticeForm ? (
          <div className="ms-form">
            <div className="ms-setting">
              <div className="ms-setting__main">
                <span className="ms-setting__name">开启提醒</span>
                <span className="ms-setting__hint">总开关，关掉后下面三项都不生效</span>
              </div>
              <Switch
                checked={noticeForm.enabled}
                onChange={(checked) => setNoticeForm({ ...noticeForm, enabled: checked })}
                label="开启提醒"
              />
            </div>
            <div className="ms-setting">
              <div className="ms-setting__main">
                <span className="ms-setting__name">新评价提醒</span>
                <span className="ms-setting__hint">有新评价时在评价页提示</span>
              </div>
              <Switch
                checked={noticeForm.newReview}
                onChange={(checked) => setNoticeForm({ ...noticeForm, newReview: checked })}
                label="新评价提醒"
              />
            </div>
            <div className="ms-setting">
              <div className="ms-setting__main">
                <span className="ms-setting__name">差评优先提醒</span>
                <span className="ms-setting__hint">1–2 星评价待回复时顶部出提示条</span>
              </div>
              <Switch
                checked={noticeForm.badReview}
                onChange={(checked) => setNoticeForm({ ...noticeForm, badReview: checked })}
                label="差评优先提醒"
              />
            </div>
            <div className="ms-setting">
              <div className="ms-setting__main">
                <span className="ms-setting__name">每日摘要</span>
                <span className="ms-setting__hint">每天汇总待回复数量（本机提示）</span>
              </div>
              <Switch
                checked={noticeForm.dailyDigest}
                onChange={(checked) => setNoticeForm({ ...noticeForm, dailyDigest: checked })}
                label="每日摘要"
              />
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        title="管理回复模板"
        footer={
          <>
            <button
              type="button"
              className="ts-btn ts-btn--secondary"
              onClick={() =>
                setTemplateDraft((previous) => [
                  ...previous,
                  { id: `tpl-${Date.now().toString(36)}`, label: '', text: '' },
                ])
              }
            >
              新增一条
            </button>
            <button type="button" className="ts-btn ts-btn--ghost" onClick={() => setTemplatesOpen(false)}>
              取消
            </button>
            <button type="button" className="ts-btn ts-btn--primary" onClick={() => void saveTemplates()}>
              保存模板
            </button>
          </>
        }
      >
        <div className="ms-form">
          {templateDraft.length === 0 ? <p className="ms-empty">还没有模板，点「新增一条」开始</p> : null}
          {templateDraft.map((template, index) => (
            <div className="ms-template-edit" key={template.id}>
              <label className="ts-field">
                <span className="ts-field__label">模板名称（≤20 字）</span>
                <input
                  className="ts-input ts-input--sm"
                  value={template.label}
                  maxLength={20}
                  onChange={(event) =>
                    setTemplateDraft((previous) =>
                      previous.map((item, i) => (i === index ? { ...item, label: event.target.value } : item)),
                    )
                  }
                />
              </label>
              <label className="ts-field">
                <span className="ts-field__label">模板内容（≤500 字）</span>
                <textarea
                  className="ts-input ms-textarea ms-textarea--sm"
                  value={template.text}
                  maxLength={500}
                  onChange={(event) =>
                    setTemplateDraft((previous) =>
                      previous.map((item, i) => (i === index ? { ...item, text: event.target.value } : item)),
                    )
                  }
                />
              </label>
              <button
                type="button"
                className="ts-btn ts-btn--ghost ts-btn--sm"
                onClick={() => setTemplateDraft((previous) => previous.filter((_item, i) => i !== index))}
              >
                删除
              </button>
            </div>
          ))}
        </div>
      </Modal>
    </>
  )
}

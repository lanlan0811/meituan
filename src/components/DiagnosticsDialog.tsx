import { useEffect, useState } from 'react'
import { Modal } from './Modal'
import { Switch } from './Switch'
import { useDiagnostics } from '../data/hooks'
import { describeError } from '../data/client'
import { useToast } from '../store/ToastStore'
import type { DiagnosticsInfo } from '../data/api'

interface DiagnosticsDialogProps {
  open: boolean
  onClose: () => void
}

const SOURCE_LABEL: Record<string, string> = {
  'merchant-web': '真实经营宝',
  mock: '演示数据',
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatUptime(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60))
  if (minutes < 60) return `${minutes} 分钟`
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
}

function syncLabel(run: DiagnosticsInfo['lastSyncRun']): string {
  if (!run) return '还没有同步记录'
  const status =
    run.status === 'done' ? '成功' : run.status === 'failed' ? '失败' : run.status === 'running' ? '进行中' : run.status
  return `${status} · ${formatTime(run.finishedAt)}`
}

function sessionLabel(session: DiagnosticsInfo['session']): string {
  if (session.loggedIn) return '已登录'
  return session.status === 'expired' ? '登录已过期' : '未登录'
}

/**
 * 「诊断」面板：交付后甲方说不清问题时的自检入口。
 * 结构：结论（徽标 + 四项总览）→ 运行状态 → 数据与写操作 → 文件位置 → 启动与偏好。
 * 路径一律给复制按钮，底部只留一个主动作（复制诊断信息）。
 */
export function DiagnosticsDialog({ open, onClose }: DiagnosticsDialogProps) {
  const { showToast } = useToast()
  const query = useDiagnostics(open)
  const [autoStart, setAutoStart] = useState<boolean | null>(null)
  const desktop = window.desktop
  const data = query.data

  useEffect(() => {
    if (!open) return
    let cancelled = false
    desktop
      ?.setAutoStart?.()
      .then((enabled) => {
        if (!cancelled) setAutoStart(Boolean(enabled))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [open, desktop])

  const copy = async (value: string, message: string) => {
    try {
      await navigator.clipboard.writeText(value)
      showToast(message)
    } catch {
      showToast('复制失败：请手动选中文本复制')
    }
  }

  const copyAll = () => {
    if (!data) return
    void copy(JSON.stringify(data, null, 2), '诊断信息已复制')
  }

  const healthy = Boolean(data?.session.loggedIn) && data?.lastSyncRun?.status !== 'failed'
  const badge = !data ? null : healthy ? (
    <span className="ts-badge ts-badge--success">运行正常</span>
  ) : (
    <span className="ts-badge ts-badge--warning">{data.session.loggedIn ? '同步异常' : '待登录'}</span>
  )

  const pathRow = (label: string, value: string | null, fallback = '—') => (
    <div className="ms-diag-row ms-diag-row--path">
      <span className="ms-diag-row__k">{label}</span>
      {value ? (
        <>
          <code className="ms-diag-path" title={value}>
            {value}
          </code>
          <button
            type="button"
            className="ms-diag-copy"
            aria-label={`复制${label}`}
            title="复制"
            onClick={() => void copy(value, `已复制${label}`)}
          >
            <svg
              className="ts-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15V6a2 2 0 0 1 2-2h9" />
            </svg>
          </button>
        </>
      ) : (
        <>
          <span className="ms-diag-row__v ms-diag-row__v--muted">{fallback}</span>
          <span />
        </>
      )}
    </div>
  )

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="诊断信息"
      className="ms-diag-dialog"
      closeButton
      titleExtra={badge}
      subtitle="本机运行状态与文件位置。遇到问题时，把这些信息连同日志一起发给开发。"
      footer={
        <div className="ms-diag-foot">
          <div className="ms-diag-foot__group">
            {desktop?.openLogs ? (
              <button type="button" className="ts-btn ts-btn--secondary ts-btn--sm" onClick={() => void desktop.openLogs?.()}>
                <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                </svg>
                <span>打开日志目录</span>
              </button>
            ) : null}
            {desktop?.openDataDir ? (
              <button type="button" className="ts-btn ts-btn--secondary ts-btn--sm" onClick={() => void desktop.openDataDir?.()}>
                <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                </svg>
                <span>打开数据目录</span>
              </button>
            ) : null}
          </div>
          <div className="ms-diag-foot__group">
            <button type="button" className="ts-btn ts-btn--ghost ts-btn--sm" onClick={onClose}>
              关闭
            </button>
            <button type="button" className="ts-btn ts-btn--primary ts-btn--sm" onClick={copyAll} disabled={!data}>
              <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="9" width="11" height="11" rx="2" />
                <path d="M5 15V6a2 2 0 0 1 2-2h9" />
              </svg>
              <span>复制诊断信息</span>
            </button>
          </div>
        </div>
      }
    >
      {query.isLoading ? <p className="ms-diag-note">正在读取诊断信息…</p> : null}
      {query.isError ? <p className="ms-diag-note">{describeError(query.error, '诊断信息读取失败')}</p> : null}

      {data ? (
        <>
          <div className="ms-diag-sum">
            <div className="ms-diag-sum__cell">
              <span className="ms-diag-sum__k">数据源</span>
              <span className="ms-diag-sum__v">{SOURCE_LABEL[data.dataSource] ?? data.dataSource}</span>
            </div>
            <div className="ms-diag-sum__cell">
              <span className="ms-diag-sum__k">登录会话</span>
              <span className="ms-diag-sum__v">
                <i className={data.session.loggedIn ? 'ms-diag-dot' : 'ms-diag-dot ms-diag-dot--idle'} />
                {sessionLabel(data.session)}
              </span>
            </div>
            <div className="ms-diag-sum__cell">
              <span className="ms-diag-sum__k">门店 / 快照</span>
              <span className="ms-diag-sum__v">
                {data.storeCount} / {data.snapshotKeys.length}
              </span>
            </div>
            <div className="ms-diag-sum__cell">
              <span className="ms-diag-sum__k">写能力</span>
              <span className="ms-diag-sum__v">
                {data.capabilities.recordedUpstream} / {data.capabilities.totalUpstream}
                <span className="ms-diag-sum__hint">已录制</span>
              </span>
            </div>
          </div>

          <section className="ms-diag-sec">
            <div className="ms-diag-sec__title">运行状态</div>
            <div className="ms-diag-row">
              <span className="ms-diag-row__k">后端进程</span>
              <span className="ms-diag-row__v">
                pid {data.process.pid} · Node {data.process.node} · {data.process.platform}
              </span>
            </div>
            <div className="ms-diag-row">
              <span className="ms-diag-row__k">已运行</span>
              <span className="ms-diag-row__v">{formatUptime(data.process.uptimeSec)}</span>
            </div>
            <div className="ms-diag-row">
              <span className="ms-diag-row__k">最近同步</span>
              <span className="ms-diag-row__v">
                <i
                  className={
                    data.lastSyncRun?.status === 'failed'
                      ? 'ms-diag-dot ms-diag-dot--danger'
                      : 'ms-diag-dot ms-diag-dot--idle'
                  }
                />
                {syncLabel(data.lastSyncRun)}
              </span>
            </div>
          </section>

          <section className="ms-diag-sec">
            <div className="ms-diag-sec__title">数据与写操作</div>
            <div className="ms-diag-row">
              <span className="ms-diag-row__k">写操作审计</span>
              <span className="ms-diag-row__v">
                <span className="ms-diag-num">共 {data.mutations.total} 条</span>
                <span className="ms-diag-row__muted">
                  已生效 {data.mutations.applied} · 已撤销 {data.mutations.undone} · 失败 {data.mutations.failed}
                </span>
              </span>
            </div>
            <div className="ms-diag-row">
              <span className="ms-diag-row__k">已录制写接口</span>
              <span className="ms-diag-row__v">
                <span className="ms-diag-num">{data.capabilities.recordedUpstream} / {data.capabilities.totalUpstream}</span>
                <span className="ms-diag-row__muted">
                  {data.capabilities.enabled.length ? data.capabilities.enabled.join('、') : '尚未录制'}
                </span>
              </span>
            </div>
          </section>

          <section className="ms-diag-sec">
            <div className="ms-diag-sec__title">文件位置</div>
            {pathRow('数据库', data.dbPath)}
            {pathRow('数据目录', data.dataDir)}
            {pathRow('日志目录', data.logDir)}
            {pathRow('当前日志', data.logFile, '尚未初始化')}
          </section>

          {desktop?.setAutoStart && autoStart !== null ? (
            <section className="ms-diag-sec ms-diag-sec--last">
              <div className="ms-diag-sec__title">启动与偏好</div>
              <div className="ms-diag-row ms-diag-row--setting">
                <span className="ms-diag-row__k">开机自启</span>
                <span className="ms-diag-row__v">
                  登录 Windows 后自动启动本程序
                  <span className="ms-diag-row__muted">托盘菜单里也能改</span>
                </span>
                <Switch
                  checked={autoStart}
                  onChange={(checked) => {
                    setAutoStart(checked)
                    void desktop
                      .setAutoStart?.(checked)
                      .then((actual) => {
                        setAutoStart(Boolean(actual))
                        showToast(actual ? '已开启开机自启' : '已关闭开机自启')
                      })
                      .catch(() => showToast('设置开机自启失败，详见日志'))
                  }}
                  label="开机自启"
                />
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </Modal>
  )
}

import { useEffect, useState } from 'react'
import { Modal } from './Modal'
import { Switch } from './Switch'
import { useDiagnostics } from '../data/hooks'
import { describeError } from '../data/client'
import { useToast } from '../store/ToastStore'

interface DiagnosticsDialogProps {
  open: boolean
  onClose: () => void
}

/**
 * 「诊断」入口：交付后甲方说不清问题时，让 ta 打开这里——
 * 能看到数据目录/日志路径、会话状态、审计条数、已录制写接口，一键复制或直接打开日志目录。
 */
export function DiagnosticsDialog({ open, onClose }: DiagnosticsDialogProps) {
  const { showToast } = useToast()
  const query = useDiagnostics(open)
  const [autoStart, setAutoStart] = useState<boolean | null>(null)
  const desktop = window.desktop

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

  const data = query.data

  const copy = async () => {
    if (!data) return
    try {
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2))
      showToast('诊断信息已复制到剪贴板')
    } catch {
      showToast('复制失败：请手动选中文本复制')
    }
  }

  const rows: Array<{ label: string; value: string; code?: boolean }> = data
    ? [
        { label: '版本 / 数据源', value: `${data.version} · ${data.dataSource}` },
        {
          label: '登录会话',
          value: `${data.session.status}${data.session.account ? ` · ${data.session.account}` : ''}`,
        },
        { label: '门店数 / 快照', value: `${data.storeCount} 家 · ${data.snapshotKeys.length} 个快照` },
        {
          label: '写操作审计',
          value: `共 ${data.mutations.total} 条（已生效 ${data.mutations.applied} · 已撤销 ${data.mutations.undone} · 失败 ${data.mutations.failed}）`,
        },
        {
          label: '已录制写接口',
          value: `${data.capabilities.recordedUpstream}/${data.capabilities.totalUpstream}${data.capabilities.enabled.length ? ` · 可用：${data.capabilities.enabled.join('、')}` : ''}`,
        },
        {
          label: '最近同步',
          value: data.lastSyncRun
            ? `${data.lastSyncRun.status} · ${data.lastSyncRun.finishedAt ?? '—'}`
            : '还没有同步记录',
        },
        { label: '数据库', value: data.dbPath, code: true },
        { label: '数据目录', value: data.dataDir, code: true },
        { label: '日志目录', value: data.logDir, code: true },
        { label: '当前日志文件', value: data.logFile ?? '（尚未初始化）', code: true },
        {
          label: '后端进程',
          value: `pid ${data.process.pid} · Node ${data.process.node} · ${data.process.platform} · 已运行 ${Math.round(data.process.uptimeSec / 60)} 分钟`,
        },
      ]
    : []

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="诊断信息"
      footer={
        <>
          {desktop?.openLogs ? (
            <button type="button" className="ts-btn ts-btn--secondary" onClick={() => void desktop.openLogs?.()}>
              打开日志目录
            </button>
          ) : null}
          {desktop?.openDataDir ? (
            <button type="button" className="ts-btn ts-btn--secondary" onClick={() => void desktop.openDataDir?.()}>
              打开数据目录
            </button>
          ) : null}
          <button type="button" className="ts-btn ts-btn--secondary" onClick={() => void copy()} disabled={!data}>
            复制诊断信息
          </button>
          <button type="button" className="ts-btn ts-btn--primary" onClick={onClose}>
            关闭
          </button>
        </>
      }
    >
      {query.isLoading ? <p className="ms-hint ms-hint--inline">正在读取诊断信息…</p> : null}
      {query.isError ? (
        <p className="ms-hint ms-hint--inline">{describeError(query.error, '诊断信息读取失败')}</p>
      ) : null}

      {data ? (
        <div className="ms-diag">
          {rows.map((row) => (
            <div className="ms-diag__row" key={row.label}>
              <span className="ms-diag__label">{row.label}</span>
              <span className={row.code ? 'ms-diag__value ms-diag__value--code' : 'ms-diag__value'}>
                {row.value}
              </span>
            </div>
          ))}

          {desktop?.setAutoStart && autoStart !== null ? (
            <div className="ms-setting">
              <div className="ms-setting__main">
                <span className="ms-setting__name">开机自启</span>
                <span className="ms-setting__hint">登录 Windows 后自动启动本程序（托盘菜单里也能改）</span>
              </div>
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
          ) : null}
        </div>
      ) : null}
    </Modal>
  )
}

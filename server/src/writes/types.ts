import type { z } from 'zod'
import type { WriteKind, WriteModule, WriteOpId } from '../../../shared/domain'
import type { AuthProvider } from '../auth/provider'
import type { SessionStore } from '../auth/session'
import type { ServerConfig } from '../config'
import type { SettingsStore } from '../settings'
import type { SnapshotKey, Snapshots } from '../snapshots'

/**
 * 补丁 = 某个快照 key 的「前值 / 后值」整份快照。
 *
 * 存整份而不是细粒度 diff：撤销就是把 before 原样写回，冲突判定就是深比较 after 与当前值。
 * mock 快照本来就不大（几 KB），换来的是撤销逻辑永远可逆、不会算漏。
 */
export interface SnapshotPatch {
  key: SnapshotKey
  before: unknown
  after: unknown
}

/** plan() 的结果：补丁 + 给用户看的摘要（写进审计与 toast） */
export interface WritePlan {
  patches: SnapshotPatch[]
  summary: string
  target?: string
}

/** 操作定义拿到的上下文（纯只读依赖，不含 service 自身，避免循环引用） */
export interface WriteContext {
  config: ServerConfig
  snapshots: Snapshots
  settings: SettingsStore
  session: SessionStore
  provider: AuthProvider
}

export interface WriteOpDefinition {
  id: WriteOpId
  module: WriteModule
  label: string
  description: string
  kind: WriteKind
  risk: 'low' | 'medium' | 'high'
  /** 入参校验：失败直接 400，且不产生审计 */
  schema: z.ZodTypeAny
  /** 纯计算：读取当前快照，算出 before/after；目标不存在等业务校验也在这里抛 400/409 */
  plan(ctx: WriteContext, input: unknown): WritePlan | Promise<WritePlan>
  /** 真实通道提交（回放录制的接口）；未录制时不会走到这里 */
  submit?(ctx: WriteContext, input: unknown): Promise<unknown>
  /** 真实通道下的禁用原因（返回 undefined 表示可用） */
  disabledReason?(ctx: WriteContext): string | undefined
}

import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import type { WriteResponse } from './types'
import { api } from './api'
import { describeError } from './client'
import { useToast } from '../store/ToastStore'

/**
 * 写操作统一收口：
 * - 执行 → 统一失效缓存（评价/商品/价格/门店/设置/审计）；
 * - toast 文案统一（mock 记录带「撤销」动作，真实记录没有）。
 * 失败不抛给页面：返回 undefined，页面自己决定要不要关抽屉。
 */
export async function invalidateWriteState(queryClient: QueryClient): Promise<void> {
  await Promise.all(
    [
      ['writes'],
      ['write-capabilities'],
      ['reviews'],
      ['products'],
      ['prices'],
      ['stores'],
      ['overview'],
      ['settings'],
      ['meta'],
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  )
}

export function useUndoAction() {
  const queryClient = useQueryClient()
  const { showToast } = useToast()

  return useCallback(
    async (id: string) => {
      try {
        const result = await api.undoWrite(id)
        await invalidateWriteState(queryClient)
        showToast(`已撤销：${result.original.summary}`)
        return result
      } catch (error) {
        await invalidateWriteState(queryClient)
        showToast(describeError(error, '撤销失败'))
        return undefined
      }
    },
    [queryClient, showToast],
  )
}

export interface WriteActionOptions {
  /** 自定义成功提示；默认用后端返回的摘要 */
  success?: string
  /** 是否在 toast 上给「撤销」入口（mock 默认给） */
  withUndo?: boolean
}

export function useWriteAction() {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const undo = useUndoAction()

  return useCallback(
    async (op: string, body: unknown, options: WriteActionOptions = {}) => {
      try {
        const response: WriteResponse = await api.writeOp(op, body)
        await invalidateWriteState(queryClient)
        const record = response.records.find((item) => item.undoable) ?? response.records[0]
        const message = options.success ?? record?.summary ?? '已提交'
        const action =
          options.withUndo !== false && record?.undoable
            ? {
                label: '撤销',
                onClick: () => {
                  void undo(record.id)
                },
              }
            : undefined
        showToast(message, action ? { action } : undefined)
        return response
      } catch (error) {
        showToast(describeError(error, '提交失败'))
        return undefined
      }
    },
    [queryClient, showToast, undo],
  )
}

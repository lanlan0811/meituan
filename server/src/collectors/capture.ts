import type { Page, Response } from 'playwright-core'
import { sha256, schemaHash } from './schema'
import { CaptureTimeoutError, type CaptureSpec, type RawCapture } from './types'
import type { SyncModule } from '../sync'

/**
 * 在真实页面上「等一个 JSON 响应」：先挂监听，再执行动作（切 tab / 选日期），
 * 命中 urlPattern 后读出 JSON。mtgsig 等签名由页面自己生成，我们只被动接收。
 */
export async function captureJson(
  page: Page,
  module: SyncModule,
  spec: CaptureSpec,
): Promise<RawCapture> {
  const timeoutMs = spec.timeoutMs ?? 20_000
  const collectedAt = new Date().toISOString()

  const waiter = new Promise<RawCapture>((resolve, reject) => {
    const onResponse = (response: Response) => {
      if (!spec.urlPattern.test(response.url())) return
      const contentType = response.headers()['content-type'] ?? ''
      if (!contentType.includes('json')) return
      void response
        .json()
        .then((body) => {
          cleanup()
          const text = JSON.stringify(body)
          resolve({
            module,
            url: response.url(),
            method: response.request().method(),
            status: response.status(),
            body: text,
            sha256: sha256(text),
            schemaHash: schemaHash(body),
            collectedAt,
          })
        })
        .catch((error: unknown) => {
          cleanup()
          reject(error instanceof Error ? error : new Error(String(error)))
        })
    }

    const timer = setTimeout(() => {
      cleanup()
      reject(new CaptureTimeoutError(spec.urlPattern, timeoutMs))
    }, timeoutMs)

    const cleanup = () => {
      clearTimeout(timer)
      page.off('response', onResponse)
    }

    page.on('response', onResponse)
  })

  if (spec.action) await spec.action()
  return waiter
}

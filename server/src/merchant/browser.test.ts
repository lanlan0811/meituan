import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { shouldRestoreCookies } from './browser'

const dirs: string[] = []
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dental-cookie-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
  dirs.length = 0
})

describe('登录备份恢复', () => {
  it('有备份、没有退出标记 → 恢复', () => {
    const dir = tempDir()
    const state = path.join(dir, 'default.json')
    fs.writeFileSync(state, '{"cookies":[]}')
    expect(shouldRestoreCookies(state)).toBe(true)
  })

  it('用户退出后写了 logged-out 标记 → 不恢复', () => {
    const dir = tempDir()
    const state = path.join(dir, 'default.json')
    fs.writeFileSync(state, '{"cookies":[]}')
    fs.writeFileSync(path.join(dir, 'logged-out'), new Date().toISOString())
    expect(shouldRestoreCookies(state)).toBe(false)
  })

  it('没有备份文件 → 不恢复', () => {
    const dir = tempDir()
    expect(shouldRestoreCookies(path.join(dir, 'default.json'))).toBe(false)
  })
})

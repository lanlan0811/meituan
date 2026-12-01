import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultDataDir, loadConfig } from './config'

/**
 * 数据目录隔离的意义：mock 的定时同步会整表重建快照，
 * 如果和真实采集共用一个库，就会把真实数据盖掉（真实发生过一次）。
 * 这里把这个约束钉成测试，防止以后有人「顺手」把两个目录合回去。
 */

const ORIGINAL = {
  DATA_DIR: process.env.DATA_DIR,
  DATA_SOURCE: process.env.DATA_SOURCE,
  PORT: process.env.PORT,
  SYNC_INTERVAL_MIN: process.env.SYNC_INTERVAL_MIN,
}

function restoreEnv(): void {
  for (const key of ['DATA_DIR', 'DATA_SOURCE', 'PORT', 'SYNC_INTERVAL_MIN'] as const) {
    const value = ORIGINAL[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

afterEach(restoreEnv)

describe('数据目录按数据源隔离', () => {
  it('mock 与 merchant-web 的默认目录不同，且 mock 是 merchant 目录下的子目录', () => {
    const mock = defaultDataDir('mock')
    const real = defaultDataDir('merchant-web')
    expect(mock).not.toBe(real)
    expect(path.dirname(mock)).toBe(real)
    expect(path.basename(mock)).toBe('mock')
  })

  it('未设置 DATA_SOURCE 时默认走 mock，用它自己的子目录', () => {
    delete process.env.DATA_SOURCE
    delete process.env.DATA_DIR
    const config = loadConfig()
    expect(config.dataSource).toBe('mock')
    expect(config.dataDir).toBe(defaultDataDir('mock'))
  })

  it('DATA_SOURCE=merchant-web 时用根目录（浏览器 profile 与登录态在这里）', () => {
    process.env.DATA_SOURCE = 'merchant-web'
    delete process.env.DATA_DIR
    const config = loadConfig()
    expect(config.dataSource).toBe('merchant-web')
    expect(config.dataDir).toBe(defaultDataDir('merchant-web'))
    expect(config.dataDir).not.toBe(defaultDataDir('mock'))
  })

  it('显式 DATA_DIR 优先于按数据源推导的默认值（验收脚本靠这个隔离）', () => {
    process.env.DATA_SOURCE = 'mock'
    process.env.DATA_DIR = path.join('C:', 'tmp', 'dental-ops-test')
    expect(loadConfig().dataDir).toBe(process.env.DATA_DIR)
  })

  it('空字符串环境变量当成没设置（`DATA_DIR=` 不会让后端拿着 "" 去 mkdir 崩掉）', () => {
    process.env.DATA_SOURCE = 'merchant-web'
    process.env.DATA_DIR = ''
    const config = loadConfig()
    expect(config.dataSource).toBe('merchant-web')
    expect(config.dataDir).toBe(defaultDataDir('merchant-web'))
  })

  it('端口/间隔写错或留空时回落默认值，不产生 NaN', () => {
    process.env.PORT = ''
    process.env.SYNC_INTERVAL_MIN = 'abc'
    const config = loadConfig()
    expect(config.port).toBe(8787)
    expect(config.syncIntervalMin).toBe(15)
  })
})

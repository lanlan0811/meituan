import { describe, expect, it } from 'vitest'
import { detectLoginStage } from './login-detect'

describe('登录阶段识别', () => {
  it('登录页静止状态', () => {
    expect(detectLoginStage('账号登录 验证码登录 微信登录 免费注册')).toBe('waiting_scan')
    expect(detectLoginStage('使用微信扫一扫登录')).toBe('waiting_scan')
  })

  it('扫码成功后等待手机确认', () => {
    expect(detectLoginStage('扫描成功，请在手机上确认登录')).toBe('scanned')
    expect(detectLoginStage('已扫码，请在手机确认')).toBe('scanned')
    expect(detectLoginStage('扫描成功')).toBe('scanned')
  })

  it('二维码过期', () => {
    expect(detectLoginStage('二维码已过期，请点击刷新')).toBe('expired')
    expect(detectLoginStage('二维码失效')).toBe('expired')
  })

  it('滑块验证单独识别', () => {
    expect(detectLoginStage('请拖动滑块完成安全验证')).toBe('slider')
  })

  it('已登录', () => {
    expect(detectLoginStage('登录成功，正在进入经营宝')).toBe('confirmed')
  })

  it('空文本不误判', () => {
    expect(detectLoginStage('')).toBe('unknown')
  })
})

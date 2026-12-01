import { describe, expect, it } from 'vitest'
import { isValidWechatQr } from './qr-source'

describe('微信登录码校验', () => {
  it('合法：open.weixin.qq.com 的 /connect/qrcode 160px 二维码', () => {
    expect(
      isValidWechatQr({ host: 'open.weixin.qq.com', src: '/connect/qrcode/091kCjEo4sB1Ha1m', naturalWidth: 160 }),
    ).toBe(true)
  })

  it('拒绝经营宝登录页的「下载 App」二维码（80px）', () => {
    expect(
      isValidWechatQr({
        host: 'ecom.meituan.com',
        src: '//awp-assets.meituan.net/nibfe/epassport-html/img/qrcode.0107a4da.png',
        naturalWidth: 80,
      }),
    ).toBe(false)
  })

  it('拒绝同域名但尺寸不对的图', () => {
    expect(
      isValidWechatQr({ host: 'open.weixin.qq.com', src: '/connect/qrcode/x', naturalWidth: 80 }),
    ).toBe(false)
  })

  it('拒绝非 /connect/qrcode 路径和空值', () => {
    expect(isValidWechatQr({ host: 'open.weixin.qq.com', src: '/other/qr.png', naturalWidth: 160 })).toBe(false)
    expect(isValidWechatQr({ host: '', src: '', naturalWidth: 0 })).toBe(false)
    expect(isValidWechatQr(undefined as never)).toBe(false)
  })
})

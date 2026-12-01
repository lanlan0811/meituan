# 经营宝登录流程（2026-12-01 实测）

## 真实页面结构

```
e.dianping.com/app/merchant-platform
  └─ 302 → ecom.meituan.com/bizaccount/login.html
       └─ iframe: epassport.meituan.com/portal/login
            登录方式：账号登录 / 验证码登录 / 微信登录
            （PC 端没有「美团 App 扫码」）
```

- 页面上的 `.QRCode` 是「下载经营宝 App」的静态二维码，不是登录码。
- 点「微信登录」会新开弹窗 `open.weixin.qq.com/connect/qrconnect?...`，二维码是
  `img[src*='/connect/qrcode']`（160×160），这才是可扫的登录码。
- 扫码后手机出现微信授权页；确认后弹窗跳到 `epassport.meituan.com/wechat/transfer`，
  再回到 `biz-choice` → `e.dianping.com/app/merchant-platform`。

## 我们的实现

`server/src/auth/merchant.ts`：

| 阶段 | 行为 |
| --- | --- |
| `startQr()` | 新开登录页 → 等 epassport iframe → 点「微信登录」→ 捕获弹窗 → 截图二维码 → 返回 dataURL（TTL 180s） |
| `pollQr()` | 已登录（`e.dianping.com/app/merchant-platform` + `dper` cookie）→ confirmed；页面出现「扫描成功/已扫码/请在手机」→ scanned；过期/弹窗关闭 → expired/failed；其余 pending |
| `password()` | 在 epassport iframe 里找账号/密码框，提交后识别验证码/滑块/错误 |
| `isLoggedIn()` | 只认 URL + `dper/dper2/dper3` cookie，不再用「经营宝」文本兜底（登录页也有这三个字，会误判） |

选择器全部在 `server/src/merchant/selectors.json`，改版只改这个文件。

## 演示模式

`DATA_SOURCE=mock` 时二维码是算法画的占位图，**不能扫码**。登录页会显示黄色提示
「当前是演示数据源，二维码不是真实登录码」，并且不渲染二维码图片，只保留
「模拟扫码成功（演示数据源）」按钮。自动化测试依赖这个按钮，不要改文案。

## 怎么跑真实登录

```bash
# 开发（前端 + 真实后端）
pnpm dev:real

# 只跑真实后端
pnpm api:real

# 复用已开调试端口的 Edge（免登录/免扫码时最方便）
MERCHANT_CDP_URL=http://127.0.0.1:9222 MERCHANT_AUTO_ADOPT=1 pnpm api:real
```

首次使用会在 `%LOCALAPPDATA%\dental-ops\merchant\chromium-profile` 建独立 profile；
扫码登录一次后，Cookie/profile 常驻，重启后端仍保持登录（保活每 5 分钟一次）。

## 状态与提示

| 服务端状态 | 前端展示 |
| --- | --- |
| `pending` | 二维码 + 「请用微信扫一扫」+ 倒计时 |
| `scanned` | 二维码上覆盖「已扫码，请在手机上确认登录」 |
| `expired` | 「二维码已过期」+ 刷新按钮 |
| `failed` | 服务端 message（弹窗关闭/滑块等）+ 刷新 |
| `confirmed` | 直接进入系统并刷新会话 |

## 已知限制

- 不做滑块自动化；触发滑块时提示改用微信扫码。
- 微信授权页由微信提供，我们只被动轮询登录结果。
- 若经营宝后续出现「美团 App 扫码」入口，只需在 `selectors.json` 增加 `qr`/`wechatTab` 选择器。

## 2026-12-01 修复：二维码只认 open.weixin.qq.com

**事故**：用户微信扫码后跳到「下载美团经营宝」页面。

**原因**：后端默认 headless 启动；微信登录弹窗在 headless 下经常不弹（或弹窗里二维码图片 `naturalWidth=0`），
旧逻辑会退回登录页主框架去找 `img[src*='qrcode']`——那是“下载经营宝 App”的 80×80 静态码，被截图放大显示。

**现在的规则**：

1. 二维码只从 `open.weixin.qq.com` 弹窗里取，选择器只保留 `img[src^='/connect/qrcode']`；
2. `isValidWechatQr()` 三重校验：host 必须是 `open.weixin.qq.com`、src 必须以 `/connect/qrcode` 开头、`naturalWidth >= 120`；
3. 校验失败返回 `QR_SOURCE_INVALID`，**不显示任何二维码**，提示改用窗口登录；
4. `MERCHANT_HEADFUL` 默认改为开启（`=0` 可关），保证弹窗和二维码正常渲染；
5. 新增兜底：`POST /api/auth/browser/open` 打开可见浏览器窗口，用户在里面登录（账号/短信/微信均可），
   后端轮询 `edper` Cookie，登录后自动进入系统；登录页有「在浏览器窗口中登录」按钮。

**如果扫正确的微信码后手机仍然跳到下载页**：说明美团对该账号关闭了微信网页登录，
用「在浏览器窗口中登录」即可（窗口里用账号密码/短信完成一次，之后本机记住）。

## 退出登录（2026-12-01 修复）

点「退出登录」现在会：

1. 清空浏览器 Cookie（`context.clearCookies()`）；
2. 删除 `%LOCALAPPDATA%\dental-ops\accounts\default.json` 登录备份；
3. 写入 `accounts/logged-out` 标记，启动时的 Cookie 恢复逻辑会跳过它（防止退出后被备份顶回登录态）；
4. 会话置为 `none` 并关闭登录浏览器；
5. 前端无论成功失败都会 reload，回到登录页。

重新登录成功后会自动删除 `logged-out` 标记并重建备份，重启免登录恢复。

> 之前退不出去的原因：logout 只清了 Cookie，没删 `default.json`；回到登录页后 `restoreCookies()`
> 又把 `edper` 加回 profile，`startQr()` 检测到已登录直接 `confirmed`，等于自动登回去了。



import { MockAuthProvider } from './mock'
import { MerchantAuthProvider } from './merchant'
import { MerchantBrowser } from '../merchant/browser'
import type { AuthProvider } from './provider'
import type { ServerConfig } from '../config'
import path from 'node:path'

export function createAuthProvider(config: ServerConfig): AuthProvider {
  if (config.dataSource === 'merchant-web') {
    const browser = new MerchantBrowser({
      userDataDir: path.join(config.dataDir, 'merchant'),
      headless: !config.merchantHeadful,
      channel: config.merchantChannel,
      storageStatePath: path.join(config.dataDir, 'merchant', 'accounts', 'default.json'),
      cdpUrl: config.merchantCdpUrl,
    })
    return new MerchantAuthProvider(browser, { loginUrl: config.loginUrl, dataDir: config.dataDir })
  }
  return new MockAuthProvider()
}

import type { BlockedNavigation, BrowserDriver, ObservedNode } from '../../src/tools/browser/driver.js'

export interface FakeDriver extends BrowserDriver {
  readonly calls: string[]
  readonly closed: boolean
}

export type FakeDriverOverrides = Partial<BrowserDriver>

/**
 * 测试用驱动端口：默认全部成功，便于聚焦工具层的边界、取证与清理分支。
 * 需要状态变化的用例覆盖对应方法即可。
 */
export function createFakeDriver(overrides: FakeDriverOverrides = {}): FakeDriver {
  let currentUrl = 'about:blank'
  let closed = false
  const calls: string[] = []
  const blocked: BlockedNavigation[] = []

  const base: BrowserDriver = {
    async goto(url) {
      calls.push(`goto:${url}`)
      currentUrl = url
    },
    url() {
      return currentUrl
    },
    async title() {
      return 'fake'
    },
    async observe(): Promise<readonly ObservedNode[]> {
      return []
    },
    async click(handle) {
      calls.push(`click:${handle}`)
    },
    async fill(handle, value) {
      calls.push(`fill:${handle}=${value}`)
    },
    async select(handle, value) {
      calls.push(`select:${handle}=${value}`)
    },
    async isVisible() {
      return true
    },
    async bodyText() {
      return ''
    },
    async screenshot() {
      return new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    },
    async startTrace() {
      calls.push('startTrace')
    },
    async stopTrace(targetPath) {
      calls.push(`stopTrace:${targetPath ?? ''}`)
    },
    async close() {
      closed = true
      calls.push('close')
    },
    takeBlockedNavigations() {
      return blocked.splice(0, blocked.length)
    },
  }

  const driver = Object.assign(base, overrides) as FakeDriver
  Object.defineProperty(driver, 'calls', { value: calls, enumerable: true })
  Object.defineProperty(driver, 'closed', { get: () => closed, enumerable: true })
  return driver
}

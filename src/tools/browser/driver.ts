/** 浏览器工具的操作端口：工具层只依赖这些能力，具体实现由 Playwright 适配器提供。 */

export interface ObservedNode {
  /** 本次观察内稳定的元素句柄，由适配器在页面上标注。 */
  readonly handle: string
  readonly role: string
  readonly name: string
  readonly tag: string
  readonly value?: string
}

/** 顶层页面导航在请求发出前被适配器拦截时记录的目标。 */
export interface BlockedNavigation {
  readonly url: string
  readonly at: number
}

/** 浏览器适配器契约；工具层负责 origin、快照 ref 与证据编排。 */
export interface BrowserDriver {
  goto(url: string): Promise<void>
  url(): string
  title(): Promise<string>
  observe(): Promise<readonly ObservedNode[]>
  click(handle: string): Promise<void>
  fill(handle: string, value: string): Promise<void>
  select(handle: string, value: string): Promise<void>
  isVisible(handle: string): Promise<boolean>
  bodyText(): Promise<string>
  screenshot(): Promise<Uint8Array>
  startTrace(): Promise<void>
  /** 不传路径时丢弃当前 trace。 */
  stopTrace(targetPath?: string): Promise<void>
  /** 取出并清除自上次调用以来被拦截的顶层导航（请求未发出）。 */
  takeBlockedNavigations(): readonly BlockedNavigation[]
  close(): Promise<void>
}

import type { BlockedNavigation } from './driver.js'

/** 适配器从拦截层拿到的一次请求；只需判断资源类型与所属 frame。 */
export interface GuardRequest {
  readonly url: string
  readonly resourceType: string
  readonly frameId?: string
}

export type GuardDecision =
  | { readonly action: 'continue' }
  | { readonly action: 'block'; readonly blocked: BlockedNavigation }

export interface NavigationGuardOptions {
  readonly allowedOrigin: string
  readonly mainFrameId: string
  readonly now?: () => number
}

export interface NavigationGuard {
  /** 逐跳判定：只拦截当前会话页面主文档的越界请求，其他请求保持原生行为。 */
  decide(request: GuardRequest): GuardDecision
  /** 取走自上次调用以来被拦截的导航记录。 */
  takeBlocked(): readonly BlockedNavigation[]
}

export function isWithinOrigin(url: string, allowedOrigin: string): boolean {
  if (url === 'about:blank') return true
  try {
    return new URL(url).origin === allowedOrigin
  } catch {
    return false
  }
}

/**
 * 顶层文档导航的逐跳守卫。
 *
 * 每次请求（包括重定向后的每一跳）都单独判定：允许 origin 的请求交回浏览器原生
 * 处理；越界请求在发送前拦截。无法确定 frame 的文档请求按失败关闭处理，避免出现
 * 不受策略约束的导航。子 frame、弹窗（独立 target）与非文档请求不在本策略内。
 */
export function createNavigationGuard(options: NavigationGuardOptions): NavigationGuard {
  const now = options.now ?? Date.now
  const blocked: BlockedNavigation[] = []

  return {
    decide(request) {
      if (request.resourceType.toLowerCase() !== 'document') {
        return { action: 'continue' }
      }
      if (request.frameId !== undefined && request.frameId !== options.mainFrameId) {
        return { action: 'continue' }
      }
      if (isWithinOrigin(request.url, options.allowedOrigin)) {
        return { action: 'continue' }
      }

      const entry: BlockedNavigation = { url: request.url, at: now() }
      blocked.push(entry)
      return { action: 'block', blocked: entry }
    },
    takeBlocked() {
      return blocked.splice(0, blocked.length)
    },
  }
}

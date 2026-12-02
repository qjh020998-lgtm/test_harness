import type { CDPSession, Page } from 'playwright'

import type { BlockedNavigation, BrowserDriver, ObservedNode } from '../../tools/browser/driver.js'
import { createNavigationGuard } from '../../tools/browser/navigation-guard.js'

const HANDLE_ATTRIBUTE = 'data-harness-ref'

export interface PlaywrightDriverOptions {
  readonly allowedOrigin: string
  readonly now?: () => number
}

interface PausedRequest {
  readonly requestId: string
  readonly request: { readonly url: string }
  readonly resourceType: string
  readonly frameId?: string
}

/**
 * 把 Playwright 页面适配成浏览器工具的操作端口。
 *
 * 顶层文档导航在 Chromium DevTools `Fetch` 域按请求逐跳拦截：每个重定向后的请求
 * 都会再次暂停并单独判定，越界请求在发出前 `failRequest`；允许的请求原样
 * `continueRequest`，因此浏览器仍按原生重定向、Cookie、缓存与方法语义处理。
 * 服务 Worker 默认关闭，避免导航被 SW 接管而绕过页面级拦截。
 */
export async function createPlaywrightDriver(
  page: Page,
  options: PlaywrightDriverOptions,
): Promise<BrowserDriver> {
  const locator = (handle: string) => page.locator(`[${HANDLE_ATTRIBUTE}="${handle}"]`)
  const client: CDPSession = await page.context().newCDPSession(page)

  let mainFrameId = ''
  try {
    const frameTree = await client.send('Page.getFrameTree')
    mainFrameId = frameTree.frameTree.frame.id
  } catch (cause) {
    await client.detach().catch(() => undefined)
    throw cause
  }

  const guard = createNavigationGuard({
    allowedOrigin: options.allowedOrigin,
    mainFrameId,
    now: options.now,
  })

  const handlePaused = async (paused: PausedRequest): Promise<void> => {
    const decision = guard.decide({
      url: paused.request.url,
      resourceType: paused.resourceType,
      frameId: paused.frameId,
    })
    try {
      if (decision.action === 'block') {
        await client.send('Fetch.failRequest', {
          requestId: paused.requestId,
          errorReason: 'BlockedByClient',
        })
      } else {
        await client.send('Fetch.continueRequest', { requestId: paused.requestId })
      }
    } catch {
      // 页面或目标已关闭时无需再响应暂停的请求。
    }
  }

  client.on('Fetch.requestPaused', (event) => {
    void handlePaused(event as unknown as PausedRequest)
  })

  try {
    await client.send('Fetch.enable', {
      patterns: [{ urlPattern: '*', requestStage: 'Request' }],
    })
  } catch (cause) {
    await client.detach().catch(() => undefined)
    throw cause
  }

  return {
    async goto(url) {
      await page.goto(url)
    },
    url() {
      return page.url()
    },
    async title() {
      return page.title()
    },
    async observe() {
      return page.evaluate((attribute) => {
        for (const node of Array.from(document.querySelectorAll(`[${attribute}]`))) {
          node.removeAttribute(attribute)
        }

        const candidates = Array.from(
          document.querySelectorAll<HTMLElement>('a, button, input, select, textarea, [role]'),
        )

        const nameOf = (element: HTMLElement): string => {
          const label = element.getAttribute('aria-label')
          if (label && label.trim().length > 0) return label.trim()
          const text = element.textContent?.trim()
          if (text && text.length > 0) return text
          const placeholder = element.getAttribute('placeholder')
          if (placeholder && placeholder.trim().length > 0) return placeholder.trim()
          const value = element.getAttribute('value')
          return value?.trim() ?? ''
        }

        const roleOf = (element: HTMLElement, tag: string): string => {
          const declared = element.getAttribute('role')
          if (declared) return declared
          if (tag === 'a') return 'link'
          if (tag === 'button') return 'button'
          if (tag === 'select') return 'combobox'
          if (tag === 'textarea') return 'textbox'
          if (tag === 'input') {
            const type = element.getAttribute('type') ?? 'text'
            if (type === 'submit' || type === 'button' || type === 'reset') return 'button'
            if (type === 'checkbox') return 'checkbox'
            if (type === 'radio') return 'radio'
            if (type === 'hidden') return 'hidden'
            return 'textbox'
          }
          return 'generic'
        }

        return candidates.map((element, index) => {
          element.setAttribute(attribute, String(index))
          const tag = element.tagName.toLowerCase()
          const value =
            tag === 'input' || tag === 'textarea' || tag === 'select'
              ? (
                  element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
                ).value
              : undefined
          return {
            handle: String(index),
            role: roleOf(element, tag),
            name: nameOf(element),
            tag,
            ...(value === undefined ? {} : { value }),
          }
        })
      }, HANDLE_ATTRIBUTE)
    },
    async click(handle) {
      await locator(handle).click()
    },
    async fill(handle, value) {
      await locator(handle).fill(value)
    },
    async select(handle, value) {
      await locator(handle).selectOption(value)
    },
    async isVisible(handle) {
      return locator(handle).isVisible()
    },
    async bodyText() {
      return page.evaluate(() => document.body.innerText)
    },
    async screenshot() {
      return page.screenshot()
    },
    async startTrace() {
      await page.context().tracing.start({ screenshots: true, snapshots: true })
    },
    async stopTrace(targetPath) {
      await page.context().tracing.stop(targetPath === undefined ? {} : { path: targetPath })
    },
    takeBlockedNavigations() {
      return guard.takeBlocked()
    },
    async close() {
      try {
        await client.send('Fetch.disable')
      } catch {
        // 目标已关闭时 Fetch 域可能不可用。
      }
      await client.detach().catch(() => undefined)
      await page.close()
    },
  }
}

export type { ObservedNode }

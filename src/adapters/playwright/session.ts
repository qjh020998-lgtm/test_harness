import { chromium, type BrowserContext } from 'playwright'

import type { EvidenceStore } from '../../tools/browser/evidence.js'
import { createBrowserSession, type BrowserSession } from '../../tools/browser/session.js'
import { createPlaywrightDriver } from './driver.js'

export interface PlaywrightBrowserSessionOptions {
  readonly origin: string
  readonly evidence: EvidenceStore
  readonly trace?: boolean
  readonly headless?: boolean
  /** 默认阻止 Service Worker，保证顶层导航不会被 SW 接管而绕过拦截。 */
  readonly serviceWorkers?: 'allow' | 'block'
}

export interface OpenedBrowserSession {
  readonly session: BrowserSession
  close(): Promise<void>
}

function describeFailure(value: unknown): string {
  return value instanceof Error ? value.message : String(value)
}

/**
 * 启动独立的 Chromium 上下文（每个测试身份一个），并接上浏览器工具层。
 * 初始化任一步失败都会先关闭已创建的资源；清理时逐项尝试，避免一步失败泄漏其余资源。
 */
export async function openPlaywrightBrowserSession(
  options: PlaywrightBrowserSessionOptions,
): Promise<OpenedBrowserSession> {
  const allowedOrigin = new URL(options.origin).origin
  const browser = await chromium.launch({ headless: options.headless ?? true })

  let context: BrowserContext | undefined
  try {
    context = await browser.newContext({ serviceWorkers: options.serviceWorkers ?? 'block' })
    const activeContext = context
    const page = await activeContext.newPage()
    const session = await createBrowserSession({
      origin: allowedOrigin,
      driver: await createPlaywrightDriver(page, { allowedOrigin }),
      evidence: options.evidence,
      trace: options.trace,
    })

    let closing: Promise<void> | undefined
    const doClose = async (): Promise<void> => {
      const failures: unknown[] = []
      try {
        await session.close()
      } catch (cause) {
        failures.push(cause)
      }
      try {
        await activeContext.close()
      } catch (cause) {
        failures.push(cause)
      }
      try {
        await browser.close()
      } catch (cause) {
        failures.push(cause)
      }

      if (failures.length === 0) return
      if (failures.length === 1) throw failures[0]
      throw new AggregateError(
        failures,
        `browser cleanup failed: ${failures.map(describeFailure).join('; ')}`,
      )
    }

    return {
      session,
      close() {
        // 并发关闭共享同一次清理，避免第二次在资源仍未释放时提前返回。
        closing ??= doClose()
        return closing
      },
    }
  } catch (cause) {
    if (context !== undefined) {
      try {
        await context.close()
      } catch {
        // 初始化失败时以原始错误为准，清理异常不再覆盖它。
      }
    }
    try {
      await browser.close()
    } catch {
      // 同上：保留最初的初始化失败原因。
    }
    throw cause
  }
}

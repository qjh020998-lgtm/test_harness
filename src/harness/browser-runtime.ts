import type { RunContext } from '../domain/context.js'
import type { ToolCallResult } from '../domain/call.js'
import type { ToolCallEvent } from '../domain/events.js'
import { createBrowserTools } from '../tools/browser/tools.js'
import type { BrowserSession } from '../tools/browser/session.js'
import { createToolExecutor, type ToolExecutor } from '../tools/executor.js'
import { createToolRegistry, type ToolRegistry } from '../tools/registry.js'
import { createEventLog, type EventLog } from './event-log.js'

export interface BrowserRuntimeOptions {
  readonly session: BrowserSession
  readonly now?: () => number
  readonly nextCallId?: () => string
  /** 把调用事件同时写到外部 run 日志，便于同一 run 汇总。 */
  readonly emit?: (event: ToolCallEvent) => void
}

export interface BrowserRuntime {
  readonly registry: ToolRegistry
  readonly executor: ToolExecutor
  readonly events: EventLog
  call(
    tool: string,
    input: unknown,
    context: RunContext,
    signal?: AbortSignal,
  ): Promise<ToolCallResult>
}

/** 浏览器工具的离线装配：同一注册表与执行入口，只是 handler 换成浏览器会话。 */
export function createBrowserRuntime(options: BrowserRuntimeOptions): BrowserRuntime {
  const registry = createToolRegistry()
  for (const tool of createBrowserTools(options.session)) {
    registry.register(tool)
  }

  const events = createEventLog()
  const executor = createToolExecutor({
    registry,
    emit: (event: ToolCallEvent) => {
      events.emit(event)
      options.emit?.(event)
    },
    now: options.now,
    nextCallId: options.nextCallId,
  })

  return {
    registry,
    executor,
    events,
    call(tool, input, context, signal) {
      return executor.execute({ tool, input, context, signal })
    },
  }
}

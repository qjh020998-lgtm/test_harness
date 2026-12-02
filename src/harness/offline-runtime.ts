import type { RunContext } from '../domain/context.js'
import type { ToolCallResult } from '../domain/call.js'
import type { ToolCallEvent } from '../domain/events.js'
import { createMemoryAdapter, type MemoryAdapter } from '../tools/adapters/memory.js'
import { createToolExecutor, type ToolExecutor } from '../tools/executor.js'
import { createToolRegistry, type ToolRegistry } from '../tools/registry.js'
import { createEventLog, type EventLog } from './event-log.js'

export interface OfflineRuntimeOptions {
  readonly files?: Readonly<Record<string, string>>
  readonly now?: () => number
  readonly nextCallId?: () => string
  /** 把调用事件同时写到外部 run 日志（落盘与检查点），便于同一 run 汇总。 */
  readonly emit?: (event: ToolCallEvent) => void
}

/** 离线装配：内存测试适配器 + 只读样例工具 + 统一执行入口 + 事件记录。 */
export interface OfflineRuntime {
  readonly registry: ToolRegistry
  readonly adapter: MemoryAdapter
  readonly executor: ToolExecutor
  readonly events: EventLog
  call(
    tool: string,
    input: unknown,
    context: RunContext,
    signal?: AbortSignal,
  ): Promise<ToolCallResult>
}

export function createOfflineRuntime(options: OfflineRuntimeOptions = {}): OfflineRuntime {
  const adapter = createMemoryAdapter(options.files)
  const registry = createToolRegistry()
  registry.register(adapter.tool)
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
    adapter,
    executor,
    events,
    call(tool, input, context, signal) {
      return executor.execute({ tool, input, context, signal })
    },
  }
}

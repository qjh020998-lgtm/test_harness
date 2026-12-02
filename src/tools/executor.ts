import type { RunContext } from '../domain/context.js'
import type { ToolCallFailure, ToolCallResult, ToolCallSuccess } from '../domain/call.js'
import type { ToolCallEvent } from '../domain/events.js'
import { validate } from '../domain/schema.js'
import type { ToolError, ToolHandlerResult } from '../domain/tool.js'
import type { ToolRegistry } from './registry.js'

export interface ToolCallRequest {
  readonly tool: string
  readonly input: unknown
  readonly context: RunContext
  readonly signal?: AbortSignal
}

export interface ToolExecutorOptions {
  readonly registry: ToolRegistry
  readonly emit?: (event: ToolCallEvent) => void
  readonly now?: () => number
  readonly nextCallId?: () => string
}

export interface ToolExecutor {
  execute(request: ToolCallRequest): Promise<ToolCallResult>
}

const CANCELLED: unique symbol = Symbol('cancelled')

type Cancelled = typeof CANCELLED

let callSequence = 0

function defaultCallId(): string {
  callSequence += 1
  return `call-${callSequence}`
}

function cancelledError(): ToolError {
  return { code: 'CANCELLED', message: 'tool call was cancelled', retryable: false }
}

function describeCause(cause: unknown): string {
  try {
    return cause instanceof Error ? cause.message : String(cause)
  } catch {
    return 'unprintable error'
  }
}

/** 等待 handler，同时允许取消信号打断；取消时 handler 的后续结果被忽略。 */
async function raceWithAbort<T>(task: Promise<T>, signal?: AbortSignal): Promise<T | Cancelled> {
  if (!signal) {
    return task
  }

  let resolveAbort!: (value: Cancelled) => void
  const aborted = new Promise<Cancelled>((resolve) => {
    resolveAbort = resolve
  })
  const onAbort = (): void => resolveAbort(CANCELLED)
  signal.addEventListener('abort', onAbort, { once: true })
  // The handler may have aborted synchronously before the listener was attached.
  if (signal.aborted) onAbort()

  try {
    return await Promise.race([task, aborted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

/**
 * 统一执行入口：解析工具 → 校验阶段与能力 → 检查取消 → 校验参数 →
 * 调用 handler → 校验输出。每次调用都以同一 callId 记录开始与结束事件。
 */
export function createToolExecutor(options: ToolExecutorOptions): ToolExecutor {
  const { registry } = options
  const emit = options.emit ?? ((): void => {})
  const now = options.now ?? Date.now
  const nextCallId = options.nextCallId ?? defaultCallId

  return {
    async execute(request: ToolCallRequest): Promise<ToolCallResult> {
      const callId = nextCallId()
      const startedAt = now()
      const tool = registry.get(request.tool)

      if (!tool) {
        const failure: ToolCallFailure = {
          status: 'error',
          callId,
          tool: request.tool,
          version: 'unknown',
          durationMs: 0,
          error: {
            code: 'UNKNOWN_TOOL',
            message: `unknown tool "${request.tool}"`,
            retryable: false,
            details: { name: request.tool },
          },
        }
        return failure
      }

      const eventBase = {
        callId,
        tool: tool.name,
        version: tool.version,
        runId: request.context.runId,
        sessionId: request.context.sessionId,
        caseId: request.context.caseId,
        phase: request.context.phase,
      }

      emit({ ...eventBase, type: 'tool.call.started', at: startedAt })

      const fail = (error: ToolError): ToolCallFailure => {
        const durationMs = now() - startedAt
        emit({
          ...eventBase,
          type: 'tool.call.finished',
          at: startedAt + durationMs,
          status: 'error',
          durationMs,
          errorCode: error.code,
        })
        return { status: 'error', callId, tool: tool.name, version: tool.version, durationMs, error }
      }

      if (!tool.phases.includes(request.context.phase)) {
        return fail({
          code: 'PHASE_NOT_ALLOWED',
          message: `tool "${tool.name}" is not allowed in phase "${request.context.phase}"`,
          retryable: false,
          details: { phase: request.context.phase, allowedPhases: tool.phases },
        })
      }

      const missing = tool.capabilities.filter(
        (capability) => !request.context.capabilities.includes(capability),
      )
      if (missing.length > 0) {
        return fail({
          code: 'MISSING_CAPABILITY',
          message: `tool "${tool.name}" requires capabilities: ${missing.join(', ')}`,
          retryable: false,
          details: { missing },
        })
      }

      if (request.signal?.aborted) {
        return fail(cancelledError())
      }

      const issues = validate(tool.inputSchema, request.input)
      if (issues.length > 0) {
        return fail({
          code: 'INVALID_PARAMS',
          message: `invalid input for tool "${tool.name}"`,
          retryable: false,
          details: { issues },
        })
      }

      let handled: ToolHandlerResult<unknown> | Cancelled | undefined
      try {
        handled = await raceWithAbort(
          tool.handler({ input: request.input, context: request.context, signal: request.signal }),
          request.signal,
        )
      } catch (cause) {
        if (request.signal?.aborted) {
          return fail(cancelledError())
        }
        const message = describeCause(cause)
        return fail({
          code: 'HANDLER_FAILED',
          message: `tool "${tool.name}" handler failed: ${message}`,
          retryable: true,
          details: { cause: message },
        })
      }

      if (handled === CANCELLED || request.signal?.aborted) {
        return fail(cancelledError())
      }

      if (handled && 'error' in handled) {
        return fail(handled.error)
      }

      const output = handled && 'output' in handled ? handled.output : undefined
      const outputIssues = validate(tool.outputSchema, output)
      if (outputIssues.length > 0) {
        return fail({
          code: 'OUTPUT_INVALID',
          message: `tool "${tool.name}" produced output that does not match its schema`,
          retryable: false,
          details: { issues: outputIssues },
        })
      }

      const durationMs = now() - startedAt
      emit({
        ...eventBase,
        type: 'tool.call.finished',
        at: startedAt + durationMs,
        status: 'ok',
        durationMs,
      })

      const success: ToolCallSuccess = {
        status: 'ok',
        callId,
        tool: tool.name,
        version: tool.version,
        durationMs,
        output,
        evidence: handled.evidence ?? [],
      }
      return success
    },
  }
}

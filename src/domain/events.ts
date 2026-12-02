import type { ToolErrorCode, ToolPhase } from './tool.js'

export interface ToolCallEventBase {
  readonly callId: string
  readonly tool: string
  readonly version: string
  readonly runId: string
  readonly sessionId: string
  readonly caseId?: string
  readonly phase: ToolPhase
  readonly at: number
}

export interface ToolCallStartedEvent extends ToolCallEventBase {
  readonly type: 'tool.call.started'
}

export interface ToolCallFinishedEvent extends ToolCallEventBase {
  readonly type: 'tool.call.finished'
  readonly status: 'ok' | 'error'
  readonly durationMs: number
  readonly errorCode?: ToolErrorCode
}

/** 调用事件按 callId 配对：开始一条、结束一条。 */
export type ToolCallEvent = ToolCallStartedEvent | ToolCallFinishedEvent

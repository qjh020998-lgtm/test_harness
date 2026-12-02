import type { EvidenceRef, ToolError } from './tool.js'

/** 统一执行入口的返回结构：状态、精简结果、证据引用与结构化错误。 */
export interface ToolCallSuccess {
  readonly status: 'ok'
  readonly callId: string
  readonly tool: string
  readonly version: string
  readonly durationMs: number
  readonly output: unknown
  readonly evidence: readonly EvidenceRef[]
}

export interface ToolCallFailure {
  readonly status: 'error'
  readonly callId: string
  readonly tool: string
  readonly version: string
  readonly durationMs: number
  readonly error: ToolError
  /** handler 返回的失败证据（例如截图、trace）；没有证据时省略。 */
  readonly evidence?: readonly EvidenceRef[]
}

export type ToolCallResult = ToolCallSuccess | ToolCallFailure

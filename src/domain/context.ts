import type { ToolCapability, ToolPhase } from './tool.js'

/** 一次工具调用所属的运行、会话与用例标识，以及当前阶段与已授予能力。 */
export interface RunContext {
  readonly runId: string
  readonly sessionId: string
  readonly caseId?: string
  readonly phase: ToolPhase
  readonly capabilities: readonly ToolCapability[]
}

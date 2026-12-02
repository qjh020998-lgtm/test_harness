import type { Schema } from './schema.js'
import type { RunContext } from './context.js'

/** 工具可运行的会话阶段：制定计划、探索执行、失败诊断。 */
export const TOOL_PHASES = ['plan', 'explore', 'diagnose'] as const

export type ToolPhase = (typeof TOOL_PHASES)[number]

/** 工具运行所需的能力，由编排层在会话上下文里授予。 */
export const TOOL_CAPABILITIES = ['read:project', 'write:project', 'browser'] as const

export type ToolCapability = (typeof TOOL_CAPABILITIES)[number]

/** 读写性质：只读工具不产生副作用。 */
export type ToolKind = 'read' | 'write'

export const TOOL_ERROR_CODES = [
  'UNKNOWN_TOOL',
  'TOOL_ALREADY_REGISTERED',
  'INVALID_PARAMS',
  'PHASE_NOT_ALLOWED',
  'MISSING_CAPABILITY',
  'CANCELLED',
  'HANDLER_FAILED',
  'OUTPUT_INVALID',
  'STALE_REF',
  'NAVIGATION_BLOCKED',
  'ASSERTION_FAILED',
  'STEP_FAILED',
  'BROWSER_SESSION_NOT_FOUND',
  'TRACE_NOT_STARTED',
] as const

export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number]

/** 结构化错误：调用方只看 code 与 retryable，details 用于人读与日志。 */
export interface ToolError {
  readonly code: ToolErrorCode
  readonly message: string
  readonly retryable: boolean
  readonly details?: Readonly<Record<string, unknown>>
}

/** 工具产物引用，Stage 1 只登记引用，不负责存储。 */
export interface EvidenceRef {
  readonly kind: 'file' | 'screenshot' | 'trace' | 'log'
  readonly ref: string
}

export interface ToolHandlerArgs<Input> {
  /** 本次调用的稳定标识，供证据与失败步骤关联。 */
  readonly callId: string
  readonly input: Input
  readonly context: RunContext
  readonly signal: AbortSignal | undefined
}

export interface ToolHandlerFailure {
  /** 失败必须显式标记，避免与合法成功结果上的诊断字段混淆。 */
  readonly status: 'error'
  readonly error: ToolError
  /** Stage 3 的浏览器失败证据；与成功结果一样按 callId 关联。 */
  readonly evidence?: readonly EvidenceRef[]
}

/**
 * handler 要么产出结果，要么返回显式失败。带 `output` 的成功形状优先，
 * 即使顶层还有 error 等诊断字段也按 Stage 1 的旧规则处理；失败由
 * `status: 'error'` 识别，执行入口会校验其形状。
 */
export type ToolHandlerResult<Output> =
  | { readonly output: Output; readonly evidence?: readonly EvidenceRef[] }
  | ToolHandlerFailure

export type ToolHandler<Input, Output> = (
  args: ToolHandlerArgs<Input>,
) => Promise<ToolHandlerResult<Output>>

/**
 * 工具定义。输入／输出 schema 是运行时契约，泛型参数只服务于 handler 的类型提示；
 * 执行入口先按 `inputSchema` 校验，再把校验过的值交给 handler。
 */
export interface ToolDefinition<Input = unknown, Output = unknown> {
  readonly name: string
  readonly version: string
  readonly description?: string
  readonly kind: ToolKind
  readonly phases: readonly ToolPhase[]
  readonly capabilities: readonly ToolCapability[]
  readonly inputSchema: Schema
  readonly outputSchema: Schema
  readonly handler: ToolHandler<Input, Output>
}

/**
 * 声明一个工具并把泛型擦除为注册表／执行入口使用的统一视图。
 * handler 的类型收窄由 schema 校验保证，因此这里的断言只影响类型，不改变运行时。
 */
export function defineTool<Input, Output>(spec: ToolDefinition<Input, Output>): ToolDefinition {
  return spec as ToolDefinition
}

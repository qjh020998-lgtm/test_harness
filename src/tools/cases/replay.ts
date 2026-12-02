import type { RunContext } from '../../domain/context.js'
import type { ToolCallResult } from '../../domain/call.js'
import type { EvidenceRef, ToolError } from '../../domain/tool.js'
import type { CaseStep } from './model.js'

/** 回放只通过浏览器工具端口操作页面，复用统一执行入口与证据。 */
export interface BrowserCallPort {
  call(tool: string, input: unknown): Promise<ToolCallResult>
}

export interface ReplayContext {
  readonly browser: BrowserCallPort
  close(): Promise<void>
}

/** 每个回放都向装配层申请一个新上下文，避免复用探索会话的页面与身份。 */
export type ReplayContextFactory = (context: RunContext) => Promise<ReplayContext>

export interface ReplayStepResult {
  readonly index: number
  readonly action: string
  readonly status: 'ok' | 'failed'
  readonly callId?: string
  readonly errorCode?: string
}

export interface ReplayAssertionResult {
  readonly step: number
  readonly kind: string
  readonly status: 'ok' | 'failed'
  readonly message?: string
}

export interface ReplayOutcome {
  readonly status: 'passed' | 'failed'
  readonly steps: readonly ReplayStepResult[]
  readonly assertions: readonly ReplayAssertionResult[]
  readonly callIds: readonly string[]
  readonly evidence: readonly EvidenceRef[]
  /** 首个失败步骤的位置；通过时省略。 */
  readonly failedStep?: number
}

interface SnapshotElement {
  readonly ref: string
  readonly role: string
  readonly name: string
}

interface Tracker {
  readonly steps: ReplayStepResult[]
  readonly assertions: ReplayAssertionResult[]
  readonly callIds: string[]
  readonly evidence: EvidenceRef[]
}

type CallOutcome =
  | { readonly ok: true; readonly callId: string; readonly output: unknown }
  | { readonly ok: false; readonly callId: string; readonly error: ToolError }

type SnapshotOutcome =
  | {
      readonly ok: true
      readonly callId: string
      readonly elements: readonly SnapshotElement[]
    }
  | { readonly ok: false; readonly callId: string; readonly code: string; readonly message: string }

function tracker(): Tracker {
  return { steps: [], assertions: [], callIds: [], evidence: [] }
}

async function callPort(
  browser: BrowserCallPort,
  recorded: Tracker,
  tool: string,
  input: unknown,
): Promise<CallOutcome> {
  const result = await browser.call(tool, input)
  recorded.callIds.push(result.callId)
  const evidence = result.status === 'ok' ? result.evidence : result.evidence ?? []
  recorded.evidence.push(...evidence)

  if (result.status === 'ok') {
    return { ok: true, callId: result.callId, output: result.output }
  }
  return { ok: false, callId: result.callId, error: result.error }
}

function readElements(value: unknown): readonly SnapshotElement[] | null {
  if (typeof value !== 'object' || value === null) return null
  const elements = (value as { elements?: unknown }).elements
  return Array.isArray(elements) ? (elements as SnapshotElement[]) : null
}

async function snapshot(
  browser: BrowserCallPort,
  recorded: Tracker,
): Promise<SnapshotOutcome> {
  const outcome = await callPort(browser, recorded, 'browser.snapshot', {})
  if (!outcome.ok) {
    return {
      ok: false,
      callId: outcome.callId,
      code: outcome.error.code,
      message: outcome.error.message,
    }
  }

  const elements = readElements(outcome.output)
  if (elements === null) {
    return {
      ok: false,
      callId: outcome.callId,
      code: 'STEP_FAILED',
      message: 'browser snapshot output is not readable',
    }
  }
  return { ok: true, callId: outcome.callId, elements }
}

function locate(
  elements: readonly SnapshotElement[],
  target: { readonly role: string; readonly name: string },
): SnapshotElement | undefined {
  return elements.find(
    (element) => element.role === target.role && element.name.trim() === target.name.trim(),
  )
}

function describeTarget(target: { role: string; name: string }): string {
  return `role "${target.role}" and name "${target.name}"`
}

function failed(
  recorded: Tracker,
  index: number,
  action: string,
  failedStep: number,
  details: { readonly callId?: string; readonly errorCode: string },
): ReplayOutcome {
  recorded.steps.push({
    index,
    action,
    status: 'failed',
    ...(details.callId === undefined ? {} : { callId: details.callId }),
    errorCode: details.errorCode,
  })
  return {
    status: 'failed',
    steps: recorded.steps,
    assertions: recorded.assertions,
    callIds: recorded.callIds,
    evidence: recorded.evidence,
    failedStep,
  }
}

/**
 * 在新上下文里顺序执行脚本：语义定位来自最近一次快照，业务断言复用浏览器断言工具；
 * 首个失败即停止，保留已执行步骤、已配对调用与证据。
 */
export async function replayScript(
  steps: readonly CaseStep[],
  browser: BrowserCallPort,
): Promise<ReplayOutcome> {
  const recorded = tracker()

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index] as CaseStep

    if (step.action === 'navigate') {
      const outcome = await callPort(browser, recorded, 'browser.navigate', { url: step.url })
      if (!outcome.ok) {
        return failed(recorded, index, step.action, index, {
          callId: outcome.callId,
          errorCode: outcome.error.code,
        })
      }
      recorded.steps.push({ index, action: step.action, status: 'ok', callId: outcome.callId })
      continue
    }

    if (step.action === 'screenshot') {
      const outcome = await callPort(browser, recorded, 'browser.screenshot', {})
      if (!outcome.ok) {
        return failed(recorded, index, step.action, index, {
          callId: outcome.callId,
          errorCode: outcome.error.code,
        })
      }
      recorded.steps.push({ index, action: step.action, status: 'ok', callId: outcome.callId })
      continue
    }

    if (step.action === 'assert') {
      const assertion = step.assertion

      if (assertion.kind === 'text-contains' || assertion.kind === 'text-absent') {
        const outcome = await callPort(browser, recorded, 'browser.assert', {
          kind: assertion.kind,
          text: assertion.text,
        })
        if (!outcome.ok) {
          recorded.assertions.push({
            step: index,
            kind: assertion.kind,
            status: 'failed',
            message: outcome.error.message,
          })
          return failed(recorded, index, step.action, index, {
            callId: outcome.callId,
            errorCode: outcome.error.code,
          })
        }
        recorded.assertions.push({ step: index, kind: assertion.kind, status: 'ok' })
        recorded.steps.push({ index, action: step.action, status: 'ok', callId: outcome.callId })
        continue
      }

      const observed = await snapshot(browser, recorded)
      if (!observed.ok) {
        recorded.assertions.push({
          step: index,
          kind: assertion.kind,
          status: 'failed',
          message: observed.message,
        })
        return failed(recorded, index, step.action, index, {
          callId: observed.callId,
          errorCode: observed.code,
        })
      }

      const found = locate(observed.elements, assertion.target)
      if (assertion.kind === 'absent') {
        if (found !== undefined) {
          recorded.assertions.push({
            step: index,
            kind: assertion.kind,
            status: 'failed',
            message: `expected no element with ${describeTarget(assertion.target)}, found "${found.ref}"`,
          })
          return failed(recorded, index, step.action, index, {
            callId: observed.callId,
            errorCode: 'ASSERTION_FAILED',
          })
        }
        recorded.assertions.push({ step: index, kind: assertion.kind, status: 'ok' })
        recorded.steps.push({ index, action: step.action, status: 'ok', callId: observed.callId })
        continue
      }

      if (found === undefined) {
        recorded.assertions.push({
          step: index,
          kind: assertion.kind,
          status: 'failed',
          message: `no element with ${describeTarget(assertion.target)} in the current snapshot`,
        })
        return failed(recorded, index, step.action, index, {
          callId: observed.callId,
          errorCode: 'STEP_FAILED',
        })
      }

      const outcome = await callPort(browser, recorded, 'browser.assert', {
        kind: assertion.kind,
        ref: found.ref,
      })
      if (!outcome.ok) {
        recorded.assertions.push({
          step: index,
          kind: assertion.kind,
          status: 'failed',
          message: outcome.error.message,
        })
        return failed(recorded, index, step.action, index, {
          callId: outcome.callId,
          errorCode: outcome.error.code,
        })
      }
      recorded.assertions.push({ step: index, kind: assertion.kind, status: 'ok' })
      recorded.steps.push({ index, action: step.action, status: 'ok', callId: outcome.callId })
      continue
    }

    const observed = await snapshot(browser, recorded)
    if (!observed.ok) {
      return failed(recorded, index, step.action, index, {
        callId: observed.callId,
        errorCode: observed.code,
      })
    }

    const found = locate(observed.elements, step.target)
    if (found === undefined) {
      return failed(recorded, index, step.action, index, {
        callId: observed.callId,
        errorCode: 'STEP_FAILED',
      })
    }

    const tool =
      step.action === 'click'
        ? 'browser.click'
        : step.action === 'fill'
          ? 'browser.fill'
          : 'browser.select'
    const input = step.action === 'click' ? { ref: found.ref } : { ref: found.ref, value: step.value }
    const outcome = await callPort(browser, recorded, tool, input)
    if (!outcome.ok) {
      return failed(recorded, index, step.action, index, {
        callId: outcome.callId,
        errorCode: outcome.error.code,
      })
    }
    recorded.steps.push({ index, action: step.action, status: 'ok', callId: outcome.callId })
  }

  return {
    status: 'passed',
    steps: recorded.steps,
    assertions: recorded.assertions,
    callIds: recorded.callIds,
    evidence: recorded.evidence,
  }
}

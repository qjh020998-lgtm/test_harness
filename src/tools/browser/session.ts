import { writeFile } from 'node:fs/promises'

import type { EvidenceRef, ToolError } from '../../domain/tool.js'
import type { RunContext } from '../../domain/context.js'
import type { BlockedNavigation, BrowserDriver } from './driver.js'
import type { EvidenceScope, EvidenceStore } from './evidence.js'
import { isWithinOrigin } from './navigation-guard.js'

export interface SnapshotElement {
  readonly ref: string
  readonly role: string
  readonly name: string
  readonly tag: string
  readonly value?: string
}

export interface Snapshot {
  readonly id: string
  readonly url: string
  readonly title: string
  readonly elements: readonly SnapshotElement[]
}

export interface AssertInput {
  readonly kind: 'visible' | 'hidden' | 'text-contains' | 'text-absent'
  readonly ref?: string
  readonly text?: string
}

/** 会话内调用的结果：成功带输出与证据，失败带结构化错误与同一批证据。 */
export type SessionResult<T> =
  | { readonly ok: true; readonly value: T; readonly evidence: readonly EvidenceRef[] }
  | { readonly ok: false; readonly error: ToolError; readonly evidence: readonly EvidenceRef[] }

export interface BrowserSessionOptions {
  readonly origin: string
  readonly driver: BrowserDriver
  readonly evidence: EvidenceStore
  readonly trace?: boolean
}

export interface BrowserSession {
  /** 证据目录绑定的运行身份，工具调用必须与之一致。 */
  readonly scope: EvidenceScope
  observe(): Promise<SessionResult<Snapshot>>
  navigate(url: string): Promise<SessionResult<{ url: string; title: string }>>
  click(ref: string): Promise<SessionResult<{ url: string }>>
  fill(ref: string, value: string): Promise<SessionResult<{ url: string }>>
  select(ref: string, value: string): Promise<SessionResult<{ url: string }>>
  assert(input: AssertInput): Promise<SessionResult<{ kind: string }>>
  screenshot(): Promise<SessionResult<{ ref: string; url: string }>>
  close(): Promise<void>
}

interface CollectedEvidence {
  readonly evidence: readonly EvidenceRef[]
  readonly failures: readonly string[]
}

function ok<T>(value: T, evidence: readonly EvidenceRef[] = []): SessionResult<T> {
  return { ok: true, value, evidence }
}

function describeCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function invalidParams(message: string, details: Readonly<Record<string, unknown>>): ToolError {
  return { code: 'INVALID_PARAMS', message, retryable: false, details }
}

function assertionFailed(
  kind: string,
  details: Readonly<Record<string, unknown>>,
): ToolError {
  return {
    code: 'ASSERTION_FAILED',
    message: `assertion "${kind}" failed`,
    retryable: false,
    details: { kind, ...details },
  }
}

/** 工具调用携带的 RunContext 是否与证据目录身份一致。 */
export function scopeMatches(context: RunContext, scope: EvidenceScope): boolean {
  return (
    context.runId === scope.runId &&
    context.sessionId === scope.sessionId &&
    context.caseId === scope.caseId
  )
}

/** 绑定一个浏览器上下文：负责快照 ref、origin 边界、失败证据与 trace 生命周期。 */
export async function createBrowserSession(
  options: BrowserSessionOptions,
): Promise<BrowserSession> {
  const { driver } = options
  const store = options.evidence
  const allowedOrigin = new URL(options.origin).origin

  let snapshotSequence = 0
  let currentSnapshotId: string | null = null
  let refs = new Map<string, string>()
  let traceActive = false
  let closed = false
  let closing: Promise<void> | undefined

  if (options.trace === true) {
    await driver.startTrace()
    traceActive = true
  }

  const invalidateRefs = (): void => {
    refs = new Map()
    currentSnapshotId = null
  }

  const staleRef = (step: string, ref: string): ToolError => ({
    code: 'STALE_REF',
    message: `ref "${ref}" is not valid in the current snapshot`,
    retryable: false,
    details: { step, ref, snapshotId: currentSnapshotId, requiresObservation: true },
  })

  const stepFailed = (
    step: string,
    details: Readonly<Record<string, unknown>>,
    cause: unknown,
  ): ToolError => {
    const message = describeCause(cause)
    return {
      code: 'STEP_FAILED',
      message: `browser step "${step}" failed: ${message}`,
      retryable: true,
      details: { step, ...details, cause: message },
    }
  }

  const navigationBlocked = (details: Readonly<Record<string, unknown>>): ToolError => ({
    code: 'NAVIGATION_BLOCKED',
    message: `navigation is limited to origin ${allowedOrigin}`,
    retryable: false,
    details: { allowedOrigin, ...details },
  })

  const absoluteUrl = (input: string): string | null => {
    try {
      return new URL(input, `${allowedOrigin}/`).toString()
    } catch {
      return null
    }
  }

  /** 失败时先保存截图；trace 启用时每次失败各落盘一份，然后重启供下一次使用。 */
  const collectFailureEvidence = async (): Promise<CollectedEvidence> => {
    const evidence: EvidenceRef[] = []
    const failures: string[] = []

    try {
      const target = store.reserve('screenshot', '.png')
      await writeFile(target.path, await driver.screenshot(), { flag: 'wx' })
      evidence.push({ kind: 'screenshot', ref: target.ref })
    } catch (cause) {
      failures.push(`screenshot: ${describeCause(cause)}`)
    }

    if (traceActive) {
      try {
        const target = store.reserve('trace', '.zip')
        await driver.stopTrace(target.path)
        evidence.push({ kind: 'trace', ref: target.ref })
      } catch (cause) {
        failures.push(`trace: ${describeCause(cause)}`)
      }
      traceActive = false
      try {
        await driver.startTrace()
        traceActive = true
      } catch (cause) {
        failures.push(`trace-restart: ${describeCause(cause)}`)
      }
    }

    return { evidence, failures }
  }

  /** 保留原始错误码与消息，只把取证失败原因附在 details 里。 */
  const asFailure = <T>(
    error: ToolError,
    collected: CollectedEvidence,
  ): SessionResult<T> => {
    const merged: ToolError =
      collected.failures.length === 0
        ? error
        : {
            ...error,
            details: {
              ...(error.details ?? {}),
              evidenceCaptureFailures: collected.failures,
            },
          }
    return { ok: false, error: merged, evidence: collected.evidence }
  }

  const failWithEvidence = async <T>(error: ToolError): Promise<SessionResult<T>> =>
    asFailure(error, await collectFailureEvidence())

  /** 关闭驱动与会话；返回清理失败摘要，供失败详情记录，绝不吞掉资源释放。 */
  const shutdown = async (): Promise<string | null> => {
    if (closed) return null
    closed = true
    const failures: string[] = []

    if (traceActive) {
      traceActive = false
      try {
        await driver.stopTrace()
      } catch (cause) {
        failures.push(`trace: ${describeCause(cause)}`)
      }
    }

    try {
      await driver.close()
    } catch (cause) {
      failures.push(`browser: ${describeCause(cause)}`)
    }

    return failures.length === 0 ? null : failures.join('; ')
  }

  const recover = async (): Promise<string | null> => {
    try {
      await driver.goto('about:blank')
      return null
    } catch (cause) {
      return describeCause(cause)
    }
  }

  /**
   * 页面不在允许 origin（或存在被拦截的导航）时统一处理：
   * 先取证，再失效 ref 并回到空白页；回退失败则关闭会话，后续调用一律拒绝。
   */
  const outsideOriginFailure = async (
    step: string,
    details: Readonly<Record<string, unknown>>,
    blocked: readonly BlockedNavigation[],
  ): Promise<SessionResult<never>> => {
    const collected = await collectFailureEvidence()
    invalidateRefs()
    const landedAt = driver.url()
    const recoveryError = await recover()
    const base = {
      step,
      reason: 'origin-mismatch',
      ...(blocked.length === 0 ? {} : { blockedUrl: blocked[0]!.url }),
      ...(blocked.length > 1 ? { blockedUrls: blocked.map((entry) => entry.url) } : {}),
      ...(isWithinOrigin(landedAt, allowedOrigin) ? {} : { landedAt }),
      ...details,
    }

    if (recoveryError === null) {
      return asFailure(navigationBlocked({ ...base, recovered: true }), collected)
    }

    const closeError = await shutdown()
    return asFailure(
      navigationBlocked({
        ...base,
        recoveryError,
        sessionClosed: true,
        ...(closeError === null ? {} : { closeError }),
      }),
      collected,
    )
  }

  /** 会话关闭后不再触碰页面或证据目录。 */
  const closedFailure = (step: string): SessionResult<never> => ({
    ok: false,
    error: stepFailed(step, { reason: 'session-closed' }, new Error('browser session is closed')),
    evidence: [],
  })

  /**
   * 每个入口先检查会话、待处理的拦截记录与页面 origin。
   * 入口即消费待处理记录，避免迟到的记录被算到后续动作头上。
   */
  const boundaryFailure = async (step: string): Promise<SessionResult<never> | null> => {
    if (closed) return closedFailure(step)

    const pending = driver.takeBlockedNavigations()
    if (pending.length > 0) {
      return outsideOriginFailure(step, { pending: true }, pending)
    }
    if (isWithinOrigin(driver.url(), allowedOrigin)) return null
    return outsideOriginFailure(step, { pending: false }, [])
  }

  const blockedFailure = async (
    step: string,
    requested: string,
    blocked: readonly BlockedNavigation[],
    details: Readonly<Record<string, unknown>> = {},
  ): Promise<SessionResult<never>> =>
    outsideOriginFailure(step, { requested, ...details }, blocked)

  const observe = async (): Promise<SessionResult<Snapshot>> => {
    const boundary = await boundaryFailure('snapshot')
    if (boundary) return boundary

    let nodes
    try {
      nodes = await driver.observe()
    } catch (cause) {
      return failWithEvidence(stepFailed('snapshot', {}, cause))
    }

    snapshotSequence += 1
    const id = `snap-${snapshotSequence}`
    refs = new Map()
    const elements = nodes.map((node, index) => {
      const ref = `${id}-e${index + 1}`
      refs.set(ref, node.handle)
      return {
        ref,
        role: node.role,
        name: node.name,
        tag: node.tag,
        ...(node.value === undefined ? {} : { value: node.value }),
      }
    })
    currentSnapshotId = id

    try {
      return ok({ id, url: driver.url(), title: await driver.title(), elements })
    } catch (cause) {
      return failWithEvidence(stepFailed('snapshot', {}, cause))
    }
  }

  const navigate: BrowserSession['navigate'] = async (input) => {
    const boundary = await boundaryFailure('navigate')
    if (boundary) return boundary

    const target = absoluteUrl(input)
    if (target === null) {
      return failWithEvidence(
        navigationBlocked({ reason: 'unparsable', requested: input, step: 'navigate' }),
      )
    }
    if (!isWithinOrigin(target, allowedOrigin)) {
      return failWithEvidence(
        navigationBlocked({ reason: 'origin-mismatch', requested: target, step: 'navigate' }),
      )
    }

    try {
      await driver.goto(target)
    } catch (cause) {
      invalidateRefs()
      const blocked = driver.takeBlockedNavigations()
      if (blocked.length > 0) return blockedFailure('navigate', target, blocked)
      return failWithEvidence(stepFailed('navigate', { requested: target }, cause))
    }
    invalidateRefs()

    const blocked = driver.takeBlockedNavigations()
    if (blocked.length > 0) return blockedFailure('navigate', target, blocked)

    const landed = driver.url()
    if (!isWithinOrigin(landed, allowedOrigin)) {
      return outsideOriginFailure('navigate', { requested: target }, [])
    }

    try {
      return ok({ url: landed, title: await driver.title() })
    } catch (cause) {
      return failWithEvidence(stepFailed('navigate', { requested: target }, cause))
    }
  }

  const action = async (
    step: string,
    ref: string,
    run: (handle: string) => Promise<void>,
  ): Promise<SessionResult<{ url: string }>> => {
    const boundary = await boundaryFailure(step)
    if (boundary) return boundary

    const handle = refs.get(ref)
    if (handle === undefined) return failWithEvidence(staleRef(step, ref))
    invalidateRefs()

    let actionError: unknown
    try {
      await run(handle)
    } catch (cause) {
      actionError = cause
    }

    // 适配器逐跳拦截越界顶层导航；动作本身是否抛错都以拦截结果为准。
    const blocked = driver.takeBlockedNavigations()
    if (blocked.length > 0) return blockedFailure(step, blocked[0]!.url, blocked, { ref })
    if (actionError !== undefined) {
      return failWithEvidence(stepFailed(step, { ref }, actionError))
    }

    const landed = driver.url()
    if (!isWithinOrigin(landed, allowedOrigin)) {
      return outsideOriginFailure(step, { ref }, [])
    }
    return ok({ url: landed })
  }

  const session: BrowserSession = {
    scope: store.scope,
    observe,
    navigate,
    click: (ref) => action('click', ref, (handle) => driver.click(handle)),
    fill: (ref, value) => action('fill', ref, (handle) => driver.fill(handle, value)),
    select: (ref, value) => action('select', ref, (handle) => driver.select(handle, value)),

    async assert(input) {
      const boundary = await boundaryFailure('assert')
      if (boundary) return boundary

      if (input.kind === 'visible' || input.kind === 'hidden') {
        const ref = input.ref
        if (ref === undefined) {
          return failWithEvidence(
            invalidParams(`assertion "${input.kind}" requires ref`, {
              kind: input.kind,
              missing: 'ref',
            }),
          )
        }
        const handle = refs.get(ref)
        if (handle === undefined) return failWithEvidence(staleRef('assert', ref))

        let visible: boolean
        try {
          visible = await driver.isVisible(handle)
        } catch (cause) {
          return failWithEvidence(stepFailed('assert', { kind: input.kind, ref }, cause))
        }
        const satisfied = input.kind === 'visible' ? visible : !visible
        if (!satisfied) return failWithEvidence(assertionFailed(input.kind, { ref, visible }))
        return ok({ kind: input.kind })
      }

      const text = input.text
      if (text === undefined) {
        return failWithEvidence(
          invalidParams(`assertion "${input.kind}" requires text`, {
            kind: input.kind,
            missing: 'text',
          }),
        )
      }

      let body: string
      try {
        body = await driver.bodyText()
      } catch (cause) {
        return failWithEvidence(stepFailed('assert', { kind: input.kind }, cause))
      }
      const present = body.includes(text)
      const satisfied = input.kind === 'text-contains' ? present : !present
      if (!satisfied) return failWithEvidence(assertionFailed(input.kind, { text, present }))
      return ok({ kind: input.kind })
    },

    async screenshot() {
      const boundary = await boundaryFailure('screenshot')
      if (boundary) return boundary

      try {
        const target = store.reserve('screenshot', '.png')
        await writeFile(target.path, await driver.screenshot(), { flag: 'wx' })
        const ref: EvidenceRef = { kind: 'screenshot', ref: target.ref }
        return ok({ ref: target.ref, url: driver.url() }, [ref])
      } catch (cause) {
        return failWithEvidence(stepFailed('screenshot', {}, cause))
      }
    },

    async close() {
      closing ??= (async () => {
        const failure = await shutdown()
        if (failure !== null) {
          throw new Error(`browser session cleanup failed: ${failure}`)
        }
      })()
      return closing
    },
  }

  return session
}

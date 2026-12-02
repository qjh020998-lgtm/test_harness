import type { RunContext } from '../../src/domain/context.js'
import type { ToolCallResult } from '../../src/domain/call.js'
import type { BrowserCallPort, ReplayContext, ReplayContextFactory } from '../../src/tools/cases/index.js'

/**
 * 测试用浏览器工具端口：模拟登录页与团队页，响应语义快照、操作与断言。
 * 与真实浏览器共享同一套工具名和返回结构，便于单独验证回放引擎。
 */
interface FakeElement {
  readonly ref: string
  readonly role: string
  readonly name: string
  readonly tag: string
  readonly value?: string
}

type Page = 'blank' | 'login' | 'team' | 'empty'

export interface FakeCaseBrowser extends BrowserCallPort {
  readonly calls: string[]
  readonly closed: boolean
}

export interface FakeReplayHarness {
  readonly factory: ReplayContextFactory
  readonly scopes: readonly RunContext[]
  readonly ports: readonly FakeCaseBrowser[]
}

export interface FakeReplayOptions {
  /** 指定工具一律失败，用于覆盖回放的中断路径。 */
  readonly failTools?: readonly string[]
  /** 关闭上下文时抛出该错误。 */
  readonly closeFailure?: string
  /** 用无法读取的快照输出替换正常观察结果。 */
  readonly snapshotOutput?: unknown
}

interface FakeState {
  page: Page
  url: string
  role: 'admin' | 'member'
  email: string
  invites: string[]
  snapshotSeq: number
  elements: FakeElement[]
  callSeq: number
}

function ok(
  state: FakeState,
  tool: string,
  output: unknown,
  evidence: readonly { kind: 'screenshot'; ref: string }[] = [],
): ToolCallResult {
  state.callSeq += 1
  return {
    status: 'ok',
    callId: `fake-${state.callSeq}`,
    tool,
    version: 'fake',
    durationMs: 0,
    output,
    evidence,
  }
}

function fail(
  state: FakeState,
  tool: string,
  code: 'STEP_FAILED' | 'ASSERTION_FAILED',
  message: string,
): ToolCallResult {
  state.callSeq += 1
  return {
    status: 'error',
    callId: `fake-${state.callSeq}`,
    tool,
    version: 'fake',
    durationMs: 0,
    error: { code, message, retryable: false, details: {} },
    evidence: [{ kind: 'screenshot', ref: `shots/fail-${state.callSeq}.png` }],
  }
}

function bodyText(state: FakeState): string {
  switch (state.page) {
    case 'login':
      return '登录验收站点 选择验收身份 角色 管理员 普通成员 登录'
    case 'team':
      return state.role === 'admin'
        ? `验收团队 管理员 成员列表 邀请成员 邀请邮箱 待接受邀请 ${state.invites.map((email) => `${email} — 待接受`).join(' ')}`.trim()
        : '验收团队 普通成员 成员列表 你的权限 普通成员只读查看团队成员，没有邀请入口'
    case 'empty':
      return ''
    default:
      return ''
  }
}

function elementsOf(state: FakeState): readonly Omit<FakeElement, 'ref'>[] {
  if (state.page === 'login') {
    return [
      { role: 'combobox', name: '角色', tag: 'select', value: state.role },
      { role: 'button', name: '登录', tag: 'button' },
    ]
  }
  if (state.page === 'team' && state.role === 'admin') {
    return [
      { role: 'textbox', name: '邀请邮箱', tag: 'input', value: state.email },
      { role: 'button', name: '邀请成员', tag: 'button' },
    ]
  }
  return []
}

function observe(state: FakeState): ToolCallResult {
  state.snapshotSeq += 1
  const snapshotId = `snap-${state.snapshotSeq}`
  state.elements = elementsOf(state).map((element, index) => ({
    ...element,
    ref: `${snapshotId}-e${index + 1}`,
  }))
  return ok(state, 'browser.snapshot', {
    snapshotId,
    url: state.url,
    title: 'fake',
    elements: state.elements,
  })
}

function elementFor(state: FakeState, ref: unknown): FakeElement | undefined {
  return state.elements.find((element) => element.ref === ref)
}

function pathOf(url: unknown): string {
  if (typeof url !== 'string') return ''
  try {
    return new URL(url, 'http://fake.test').pathname
  } catch {
    return ''
  }
}

function createPort(
  failTools: readonly string[] = [],
  snapshotOutput?: unknown,
): { port: FakeCaseBrowser; close(): void } {
  const state: FakeState = {
    page: 'blank',
    url: 'about:blank',
    role: 'admin',
    email: '',
    invites: [],
    snapshotSeq: 0,
    elements: [],
    callSeq: 0,
  }
  const calls: string[] = []
  let closed = false

  const port: FakeCaseBrowser = {
    get calls() {
      return calls
    },
    get closed() {
      return closed
    },
    async call(tool: string, input: unknown): Promise<ToolCallResult> {
      calls.push(tool)
      if (failTools.includes(tool)) {
        return fail(state, tool, 'STEP_FAILED', `forced failure for ${tool}`)
      }
      const values = (input ?? {}) as Record<string, unknown>

      if (tool === 'browser.navigate') {
        const pathname = pathOf(values.url)
        state.url = `http://fake.test${pathname}`
        state.page = pathname === '/login' ? 'login' : pathname === '/team' ? 'team' : pathname === '/empty' ? 'empty' : 'blank'
        return ok(state, tool, { url: state.url, title: 'fake' })
      }

      if (tool === 'browser.snapshot') {
        if (snapshotOutput !== undefined) {
          state.callSeq += 1
          return {
            status: 'ok',
            callId: `fake-${state.callSeq}`,
            tool,
            version: 'fake',
            durationMs: 0,
            output: snapshotOutput,
            evidence: [],
          }
        }
        return observe(state)
      }

      if (tool === 'browser.select') {
        const element = elementFor(state, values.ref)
        if (element?.name !== '角色' || (values.value !== 'admin' && values.value !== 'member')) {
          return fail(state, tool, 'STEP_FAILED', 'select target is not available')
        }
        state.role = values.value
        return ok(state, tool, { url: state.url })
      }

      if (tool === 'browser.fill') {
        const element = elementFor(state, values.ref)
        if (element?.name !== '邀请邮箱' || typeof values.value !== 'string') {
          return fail(state, tool, 'STEP_FAILED', 'fill target is not available')
        }
        state.email = values.value
        return ok(state, tool, { url: state.url })
      }

      if (tool === 'browser.click') {
        const element = elementFor(state, values.ref)
        if (element?.name === '登录') {
          state.page = 'team'
          state.url = 'http://fake.test/team'
          return ok(state, tool, { url: state.url })
        }
        if (element?.name === '邀请成员' && state.role === 'admin') {
          if (state.email.length > 0) state.invites.push(state.email)
          return ok(state, tool, { url: state.url })
        }
        return fail(state, tool, 'STEP_FAILED', 'click target is not available')
      }

      if (tool === 'browser.assert') {
        const kind = values.kind
        if (kind === 'text-contains' || kind === 'text-absent') {
          const present = bodyText(state).includes(String(values.text))
          const satisfied = kind === 'text-contains' ? present : !present
          return satisfied
            ? ok(state, tool, { kind })
            : fail(state, tool, 'ASSERTION_FAILED', `assertion "${String(kind)}" failed`)
        }
        const element = elementFor(state, values.ref)
        const visible = element !== undefined
        const satisfied = kind === 'visible' ? visible : !visible
        return satisfied
          ? ok(state, tool, { kind })
          : fail(state, tool, 'ASSERTION_FAILED', `assertion "${String(kind)}" failed`)
      }

      if (tool === 'browser.screenshot') {
        state.callSeq += 1
        return {
          status: 'ok',
          callId: `fake-${state.callSeq}`,
          tool,
          version: 'fake',
          durationMs: 0,
          output: { ref: `shots/${state.callSeq}.png`, url: state.url },
          evidence: [{ kind: 'screenshot', ref: `shots/${state.callSeq}.png` }],
        }
      }

      return fail(state, tool, 'STEP_FAILED', `unsupported tool "${tool}"`)
    },
  }

  return {
    port,
    close() {
      closed = true
    },
  }
}

/** 每次 factory 调用都返回全新的端口，模拟“新浏览器上下文”。 */
export function createFakeReplayHarness(options: FakeReplayOptions = {}): FakeReplayHarness {
  const scopes: RunContext[] = []
  const ports: FakeCaseBrowser[] = []

  const factory: ReplayContextFactory = async (context) => {
    scopes.push(context)
    const created = createPort(options.failTools, options.snapshotOutput)
    ports.push(created.port)
    const replayContext: ReplayContext = {
      browser: created.port,
      async close() {
        if (options.closeFailure !== undefined) throw new Error(options.closeFailure)
        created.close()
      },
    }
    return replayContext
  }

  return { factory, scopes, ports }
}

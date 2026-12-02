import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { ToolCallResult, ToolCallFailure } from '../../src/domain/call.js'
import type { RunContext } from '../../src/domain/context.js'
import type { ToolCallEvent } from '../../src/domain/events.js'
import { createBrowserRuntime, type BrowserRuntime } from '../../src/harness/browser-runtime.js'
import { createEvidenceStore, type EvidenceStore } from '../../src/tools/browser/evidence.js'
import { openPlaywrightBrowserSession } from '../../src/adapters/playwright/session.js'
import type { InviteSite } from '../fixtures/invite-site/server.js'

export { startInviteSite } from '../fixtures/invite-site/server.js'
export type { InviteSite } from '../fixtures/invite-site/server.js'

export type Role = 'admin' | 'member'

export interface SnapshotElement {
  ref: string
  role: string
  name: string
  tag: string
  value?: string
}

export interface SnapshotOutput {
  snapshotId: string
  url: string
  title: string
  elements: SnapshotElement[]
}

export interface RoleSession {
  readonly runtime: BrowserRuntime
  readonly context: RunContext
  readonly evidence: EvidenceStore
  readonly evidenceRoot: string
  readonly initialSnapshot: SnapshotOutput
  call(tool: string, input: unknown): Promise<ToolCallResult>
  close(): Promise<void>
}

export function expectOk<T = unknown>(result: ToolCallResult): T {
  if (result.status !== 'ok') {
    throw new Error(`expected ok result, got ${result.error.code}: ${result.error.message}`)
  }
  return result.output as T
}

export function expectError(result: ToolCallResult): ToolCallFailure {
  if (result.status !== 'error') {
    throw new Error(`expected error result, got ok: ${JSON.stringify(result.output)}`)
  }
  return result
}

export function findElement(snapshot: SnapshotOutput, tag: string, name: string): SnapshotElement {
  const element = snapshot.elements.find((item) => item.tag === tag && item.name === name)
  if (!element) {
    const available = snapshot.elements.map((item) => `${item.tag}:${item.name}`).join(', ')
    throw new Error(`no ${tag} named "${name}" in snapshot; available: ${available}`)
  }
  return element
}

async function login(
  call: (tool: string, input: unknown) => Promise<ToolCallResult>,
  siteUrl: string,
  role: Role,
): Promise<SnapshotOutput> {
  expectOk(await call('browser.navigate', { url: `${siteUrl}/login` }))
  const form = expectOk<SnapshotOutput>(await call('browser.snapshot', {}))
  const roleSelect = findElement(form, 'select', '角色')
  expectOk(await call('browser.select', { ref: roleSelect.ref, value: role }))
  const filled = expectOk<SnapshotOutput>(await call('browser.snapshot', {}))
  const submit = findElement(filled, 'button', '登录')
  expectOk(await call('browser.click', { ref: submit.ref }))
  return expectOk<SnapshotOutput>(await call('browser.snapshot', {}))
}

export interface OpenRoleOptions {
  readonly site: InviteSite
  readonly role: Role
  readonly runId: string
  readonly sessionId: string
  readonly caseId: string
  readonly trace?: boolean
  /** 指定时把证据写到已有 run 的证据目录，不另行创建临时目录。 */
  readonly evidenceRoot?: string
  /** 把浏览器工具事件同时写到外部 run 日志。 */
  readonly emit?: (event: ToolCallEvent) => void
  readonly nextCallId?: () => string
}

/** 打开一个独立的浏览器上下文、证据目录和工具运行时，并按角色从登录入口进入站点。 */
export async function openRole(options: OpenRoleOptions): Promise<RoleSession> {
  const { site, role, runId, sessionId, caseId } = options
  const ownsEvidenceRoot = options.evidenceRoot === undefined
  const evidenceRoot =
    options.evidenceRoot ?? (await mkdtemp(path.join(tmpdir(), 'browser-evidence-')))
  const evidence = createEvidenceStore({ rootDir: evidenceRoot, runId, sessionId, caseId })
  const opened = await openPlaywrightBrowserSession({
    origin: site.origin,
    evidence,
    trace: options.trace,
  })
  const runtime = createBrowserRuntime({
    session: opened.session,
    emit: options.emit,
    nextCallId: options.nextCallId,
  })
  const context: RunContext = {
    runId,
    sessionId,
    caseId,
    phase: 'explore',
    capabilities: ['browser'],
  }
  const call = (tool: string, input: unknown): Promise<ToolCallResult> =>
    runtime.call(tool, input, context)

  let initialSnapshot: SnapshotOutput
  try {
    initialSnapshot = await login(call, site.url, role)
  } catch (cause) {
    await opened.close()
    if (ownsEvidenceRoot) await rm(evidenceRoot, { recursive: true, force: true })
    throw cause
  }

  return {
    runtime,
    context,
    evidence,
    evidenceRoot,
    initialSnapshot,
    call,
    async close() {
      await opened.close()
      if (ownsEvidenceRoot) await rm(evidenceRoot, { recursive: true, force: true })
    },
  }
}

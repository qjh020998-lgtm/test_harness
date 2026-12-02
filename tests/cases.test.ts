import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { RunContext } from '../src/domain/context.js'
import { createToolExecutor, type ToolExecutor } from '../src/tools/executor.js'
import { createToolRegistry } from '../src/tools/registry.js'
import {
  CASES_READ_REVIEWED_TOOL,
  CASES_REPLAY_TOOL,
  CASES_SAVE_CANDIDATE_TOOL,
  createCaseTools,
  type CaseTools,
  type ReplayContext,
  type ReplayContextFactory,
} from '../src/tools/cases/index.js'
import { writeReviewedCases } from './fixtures/cases/reviewed-cases.js'
import { createFakeReplayHarness } from './support/fake-case-browser.js'

interface Workspace {
  readonly root: string
  readonly reviewedDir: string
  readonly runDir: string
}

const workspaces: string[] = []

async function makeWorkspace(): Promise<Workspace> {
  const root = await mkdtemp(path.join(tmpdir(), 'cases-test-'))
  workspaces.push(root)
  return {
    root,
    reviewedDir: path.join(root, 'regression'),
    runDir: path.join(root, 'runs', 'run-cases'),
  }
}

afterEach(async () => {
  while (workspaces.length > 0) {
    const root = workspaces.pop()
    if (root !== undefined) await rm(root, { recursive: true, force: true })
  }
})

const unreachableReplay = async (): Promise<ReplayContext> => {
  throw new Error('replay context must not open in this test')
}

function toolsFor(workspace: Workspace, replay: ReplayContextFactory = unreachableReplay): CaseTools {
  return createCaseTools({
    reviewedDir: workspace.reviewedDir,
    runDir: workspace.runDir,
    replay,
  })
}

function executorFor(...tools: CaseTools[keyof CaseTools][]): ToolExecutor {
  const registry = createToolRegistry()
  for (const tool of tools) {
    const registered = registry.register(tool)
    expect(registered.ok).toBe(true)
  }
  return createToolExecutor({ registry })
}

const planContext: RunContext = {
  runId: 'run-cases',
  sessionId: 'session-cases',
  phase: 'plan',
  capabilities: ['read:project'],
}

interface ReviewedOutput {
  readonly cases: readonly {
    caseId: string
    title: string
    moduleId: string
    journeyId: string
    role: string
    version: string
    kind: string
    steps: readonly unknown[]
    source: { path: string; version: string; caseId: string }
  }[]
  readonly gaps: readonly { code: string; key: string; message: string }[]
}

const exploreContext: RunContext = {
  runId: 'run-cases',
  sessionId: 'session-cases',
  phase: 'explore',
  capabilities: ['read:project', 'write:project', 'browser'],
}

const CANDIDATE_STEPS = [
  { action: 'navigate', url: '/login' },
  { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'admin' },
  { action: 'click', target: { role: 'button', name: '登录' } },
  { action: 'fill', target: { role: 'textbox', name: '邀请邮箱' }, value: 'new.member@example.test' },
  { action: 'click', target: { role: 'button', name: '邀请成员' } },
  { action: 'assert', assertion: { kind: 'text-contains', text: 'new.member@example.test — 待接受' } },
  { action: 'screenshot' },
]

interface SaveOutput {
  readonly caseId: string
  readonly kind: string
  readonly ref: string
  readonly stepCount: number
  readonly assertionCount: number
}

describe('cases.save-candidate', () => {
  it('writes a candidate script into the run directory and keeps it out of the reviewed store', async () => {
    const workspace = await makeWorkspace()
    await writeReviewedCases(workspace.reviewedDir)
    const tools = toolsFor(workspace)
    const executor = executorFor(tools.readReviewed, tools.saveCandidate)

    const result = await executor.execute({
      tool: CASES_SAVE_CANDIDATE_TOOL,
      input: {
        caseId: 'members.invite.admin-pending.candidate',
        title: '管理员邀请新邮箱后待接受（候选）',
        moduleId: 'members',
        journeyId: 'members.invite',
        role: 'admin',
        steps: CANDIDATE_STEPS,
      },
      context: exploreContext,
    })

    expect(result.status).toBe('ok')
    const output = (result as { output: SaveOutput }).output
    expect(output).toMatchObject({
      caseId: 'members.invite.admin-pending.candidate',
      kind: 'candidate',
      ref: 'candidates/members.invite.admin-pending.candidate.json',
      stepCount: 7,
      assertionCount: 1,
    })
    expect((result as { evidence: readonly unknown[] }).evidence).toEqual([
      { kind: 'file', ref: 'candidates/members.invite.admin-pending.candidate.json' },
    ])

    const saved = JSON.parse(
      await readFile(
        path.join(workspace.runDir, 'candidates', 'members.invite.admin-pending.candidate.json'),
        'utf8',
      ),
    ) as { kind: string; scriptVersion: number; steps: readonly { action: string }[] }
    expect(saved.kind).toBe('candidate')
    expect(saved.scriptVersion).toBe(1)
    expect(saved.steps.map((step) => step.action)).toEqual([
      'navigate',
      'select',
      'click',
      'fill',
      'click',
      'assert',
      'screenshot',
    ])

    const reviewed = await executor.execute({
      tool: CASES_READ_REVIEWED_TOOL,
      input: { caseId: 'members.invite.admin-pending.candidate' },
      context: planContext,
    })
    expect((reviewed as { output: ReviewedOutput }).output.gaps).toEqual([
      {
        code: 'CASE_NOT_FOUND',
        key: 'members.invite.admin-pending.candidate',
        message: 'no reviewed case "members.invite.admin-pending.candidate"',
      },
    ])
  })

  it('rejects a candidate without an explicit business assertion', async () => {
    const workspace = await makeWorkspace()
    const executor = executorFor(toolsFor(workspace).saveCandidate)

    const result = await executor.execute({
      tool: CASES_SAVE_CANDIDATE_TOOL,
      input: {
        caseId: 'members.invite.without-assertion',
        title: '缺少断言',
        moduleId: 'members',
        journeyId: 'members.invite',
        role: 'admin',
        steps: [{ action: 'navigate', url: '/login' }, { action: 'screenshot' }],
      },
      context: exploreContext,
    })

    expect(result.status).toBe('error')
    expect(result).toMatchObject({
      error: {
        code: 'INVALID_PARAMS',
        details: {
          issues: ['steps: candidate scripts require at least one explicit business assertion'],
        },
      },
    })
  })

  it('rejects a case id that would escape the run directory', async () => {
    const workspace = await makeWorkspace()
    const executor = executorFor(toolsFor(workspace).saveCandidate)

    const result = await executor.execute({
      tool: CASES_SAVE_CANDIDATE_TOOL,
      input: {
        caseId: '../escape',
        title: '越界候选',
        moduleId: 'members',
        journeyId: 'members.invite',
        role: 'admin',
        steps: CANDIDATE_STEPS,
      },
      context: exploreContext,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: { code: 'INVALID_PARAMS', details: { reason: 'invalid-case-id', caseId: '../escape' } },
    })
  })
})

describe('cases.read-reviewed', () => {  it('reads reviewed cases with their source references', async () => {
    const workspace = await makeWorkspace()
    await writeReviewedCases(workspace.reviewedDir)
    const tools = toolsFor(workspace)
    const executor = executorFor(tools.readReviewed)

    const result = await executor.execute({
      tool: CASES_READ_REVIEWED_TOOL,
      input: { moduleId: 'members' },
      context: planContext,
    })

    expect(result.status).toBe('ok')
    const output = (result as { output: ReviewedOutput }).output
    expect(output.cases.map((entry) => entry.caseId)).toEqual([
      'members.invite.admin-allowed',
      'members.invite.member-denied',
    ])
    expect(output.cases.map((entry) => entry.kind)).toEqual(['reviewed', 'reviewed'])
    expect(output.cases[0]?.steps).toHaveLength(7)
    expect(output.cases[1]?.source).toEqual({
      path: 'member-view.json',
      version: '1.0.0',
      caseId: 'members.invite.member-denied',
    })
    expect(output.gaps).toEqual([])
  })

  it('filters by role and reports a gap for a reviewed case that does not exist', async () => {
    const workspace = await makeWorkspace()
    await writeReviewedCases(workspace.reviewedDir)
    const executor = executorFor(toolsFor(workspace).readReviewed)

    const byRole = await executor.execute({
      tool: CASES_READ_REVIEWED_TOOL,
      input: { moduleId: 'members', role: 'member' },
      context: planContext,
    })
    const roleOutput = (byRole as { output: ReviewedOutput }).output
    expect(roleOutput.cases.map((entry) => entry.caseId)).toEqual([
      'members.invite.member-denied',
    ])

    const unknown = await executor.execute({
      tool: CASES_READ_REVIEWED_TOOL,
      input: { caseId: 'members.invite.candidate-only' },
      context: planContext,
    })
    const unknownOutput = (unknown as { output: ReviewedOutput }).output
    expect(unknown.status).toBe('ok')
    expect(unknownOutput.cases).toEqual([])
    expect(unknownOutput.gaps).toEqual([
      {
        code: 'CASE_NOT_FOUND',
        key: 'members.invite.candidate-only',
        message: 'no reviewed case "members.invite.candidate-only"',
      },
    ])
  })

  it('reports gaps for an unknown module or role instead of inventing cases', async () => {
    const workspace = await makeWorkspace()
    await writeReviewedCases(workspace.reviewedDir)
    const executor = executorFor(toolsFor(workspace).readReviewed)

    const unknownModule = await executor.execute({
      tool: CASES_READ_REVIEWED_TOOL,
      input: { moduleId: 'billing' },
      context: planContext,
    })
    expect((unknownModule as { output: ReviewedOutput }).output.gaps).toEqual([
      {
        code: 'NO_CASES_FOR_MODULE',
        key: 'billing',
        message: 'no reviewed cases for module "billing"',
      },
    ])

    const unknownRole = await executor.execute({
      tool: CASES_READ_REVIEWED_TOOL,
      input: { moduleId: 'members', role: 'guest' },
      context: planContext,
    })
    expect((unknownRole as { output: ReviewedOutput }).output.gaps).toEqual([
      {
        code: 'NO_CASES_FOR_ROLE',
        key: 'members:guest',
        message: 'no reviewed cases for module "members" and role "guest"',
      },
    ])
  })
})

interface ReplayOutput {
  readonly caseId: string
  readonly title: string
  readonly moduleId: string
  readonly journeyId: string
  readonly role: string
  readonly runId: string
  readonly sessionId: string
  readonly status: 'passed' | 'failed'
  readonly steps: readonly { index: number; action: string; status: string; callId?: string; errorCode?: string }[]
  readonly assertions: readonly { step: number; kind: string; status: string; message?: string }[]
  readonly callIds: readonly string[]
  readonly evidence: readonly { kind: string; ref: string }[]
  readonly resultRef: string
}

interface CandidateResultFile {
  readonly schemaVersion: number
  readonly caseId: string
  readonly status: string
  readonly evidenceRoot: string
  readonly assertions: readonly { step: number; kind: string; status: string }[]
}

async function saveAdminCandidate(workspace: Workspace, replay: ReplayContextFactory): Promise<string> {
  const tools = toolsFor(workspace, replay)
  const executor = executorFor(tools.saveCandidate)
  const caseId = 'members.invite.admin-pending.candidate'
  const saved = await executor.execute({
    tool: CASES_SAVE_CANDIDATE_TOOL,
    input: {
      caseId,
      title: '管理员邀请新邮箱后待接受（候选）',
      moduleId: 'members',
      journeyId: 'members.invite',
      role: 'admin',
      steps: CANDIDATE_STEPS,
    },
    context: exploreContext,
  })
  expect(saved.status).toBe('ok')
  return caseId
}

describe('cases.replay', () => {
  it('replays a saved candidate in a fresh context and writes the case result', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const caseId = await saveAdminCandidate(workspace, harness.factory)
    const executor = executorFor(toolsFor(workspace, harness.factory).replay)

    const result = await executor.execute({
      tool: CASES_REPLAY_TOOL,
      input: { caseId },
      context: exploreContext,
    })

    expect(result.status).toBe('ok')
    const output = (result as { output: ReplayOutput }).output
    expect(output).toMatchObject({
      caseId,
      title: '管理员邀请新邮箱后待接受（候选）',
      moduleId: 'members',
      journeyId: 'members.invite',
      role: 'admin',
      runId: 'run-cases',
      status: 'passed',
      resultRef: `results/${caseId}.json`,
    })
    expect(output.steps.map((step) => step.action)).toEqual([
      'navigate',
      'select',
      'click',
      'fill',
      'click',
      'assert',
      'screenshot',
    ])
    expect(output.steps.every((step) => step.status === 'ok')).toBe(true)
    expect(output.assertions).toEqual([
      { step: 5, kind: 'text-contains', status: 'ok' },
    ])
    expect(output.callIds.length).toBeGreaterThan(0)
    expect(output.evidence).toEqual([expect.objectContaining({ kind: 'screenshot' })])

    expect(harness.scopes).toHaveLength(1)
    expect(harness.scopes[0]).toMatchObject({
      runId: 'run-cases',
      caseId,
      phase: 'explore',
      capabilities: ['browser'],
    })
    expect(harness.scopes[0]?.sessionId).not.toBe(exploreContext.sessionId)
    expect(harness.ports[0]?.closed).toBe(true)

    const record = JSON.parse(
      await readFile(path.join(workspace.runDir, 'results', `${caseId}.json`), 'utf8'),
    ) as CandidateResultFile
    expect(record).toMatchObject({
      schemaVersion: 1,
      caseId,
      status: 'passed',
      evidenceRoot: 'evidence',
      assertions: [{ step: 5, kind: 'text-contains', status: 'ok' }],
    })
  })

  it('opens a separate context for every replay', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const caseId = await saveAdminCandidate(workspace, harness.factory)
    const executor = executorFor(toolsFor(workspace, harness.factory).replay)

    const first = await executor.execute({
      tool: CASES_REPLAY_TOOL,
      input: { caseId },
      context: exploreContext,
    })
    const second = await executor.execute({
      tool: CASES_REPLAY_TOOL,
      input: { caseId },
      context: exploreContext,
    })

    expect(first.status).toBe('ok')
    expect(second.status).toBe('ok')
    expect(harness.scopes).toHaveLength(2)
    expect(harness.ports).toHaveLength(2)
    expect(harness.ports[0]).not.toBe(harness.ports[1])
    expect(harness.scopes[0]?.sessionId).not.toBe(harness.scopes[1]?.sessionId)
    expect(harness.ports.every((port) => port.closed)).toBe(true)
  })
})

async function saveCandidateScript(
  workspace: Workspace,
  replay: ReplayContextFactory,
  caseId: string,
  steps: readonly unknown[],
): Promise<string> {
  const executor = executorFor(toolsFor(workspace, replay).saveCandidate)
  const saved = await executor.execute({
    tool: CASES_SAVE_CANDIDATE_TOOL,
    input: {
      caseId,
      title: `候选 ${caseId}`,
      moduleId: 'members',
      journeyId: 'members.invite',
      role: 'admin',
      steps,
    },
    context: exploreContext,
  })
  expect(saved.status).toBe('ok')
  return caseId
}

async function replayCase(
  workspace: Workspace,
  replay: ReplayContextFactory,
  caseId: string,
): Promise<{ readonly result: Awaited<ReturnType<ToolExecutor['execute']>>; readonly output: ReplayOutput }> {
  const executor = executorFor(toolsFor(workspace, replay).replay)
  const result = await executor.execute({
    tool: CASES_REPLAY_TOOL,
    input: { caseId },
    context: exploreContext,
  })
  expect(result.status).toBe('ok')
  return { result, output: (result as { output: ReplayOutput }).output }
}

describe('cases.replay · failure paths', () => {
  it('reports a failed business assertion with its step, message and evidence', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.wrong-text', [
      { action: 'navigate', url: '/login' },
      { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'admin' },
      { action: 'click', target: { role: 'button', name: '登录' } },
      { action: 'assert', assertion: { kind: 'text-contains', text: '不存在的待接受' } },
    ])

    const { output } = await replayCase(workspace, harness.factory, caseId)

    expect(output.status).toBe('failed')
    expect(output.assertions).toEqual([
      {
        step: 3,
        kind: 'text-contains',
        status: 'failed',
        message: 'assertion "text-contains" failed',
      },
    ])
    expect(output.steps.at(-1)).toMatchObject({
      index: 3,
      status: 'failed',
      errorCode: 'ASSERTION_FAILED',
    })
    expect(output.evidence).toEqual([expect.objectContaining({ kind: 'screenshot' })])
    expect(harness.ports[0]?.closed).toBe(true)
  })

  it('stops at the first step whose semantic locator is missing', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.missing-locator', [
      { action: 'navigate', url: '/empty' },
      { action: 'click', target: { role: 'button', name: '登录' } },
      { action: 'assert', assertion: { kind: 'text-contains', text: 'never reached' } },
    ])

    const { output } = await replayCase(workspace, harness.factory, caseId)

    expect(output.status).toBe('failed')
    expect(output.steps).toHaveLength(2)
    expect(output.steps[1]).toMatchObject({
      index: 1,
      action: 'click',
      status: 'failed',
      errorCode: 'STEP_FAILED',
    })
    expect(output.assertions).toEqual([])
  })

  it('passes an absent assertion for a member without invite entry points', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.member-absent', [
      { action: 'navigate', url: '/login' },
      { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'member' },
      { action: 'click', target: { role: 'button', name: '登录' } },
      { action: 'assert', assertion: { kind: 'absent', target: { role: 'textbox', name: '邀请邮箱' } } },
      { action: 'assert', assertion: { kind: 'absent', target: { role: 'button', name: '邀请成员' } } },
    ])

    const { output } = await replayCase(workspace, harness.factory, caseId)

    expect(output.status).toBe('passed')
    expect(output.assertions).toEqual([
      { step: 3, kind: 'absent', status: 'ok' },
      { step: 4, kind: 'absent', status: 'ok' },
    ])
  })

  it('fails an absent assertion when the element is present', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.absent-present', [
      { action: 'navigate', url: '/login' },
      { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'admin' },
      { action: 'click', target: { role: 'button', name: '登录' } },
      { action: 'assert', assertion: { kind: 'absent', target: { role: 'button', name: '邀请成员' } } },
    ])

    const { output } = await replayCase(workspace, harness.factory, caseId)

    expect(output.status).toBe('failed')
    expect(output.assertions[0]).toMatchObject({ step: 3, kind: 'absent', status: 'failed' })
    expect(output.assertions[0]?.message).toContain(
      'expected no element with role "button" and name "邀请成员"',
    )
  })

  it('passes visible assertions and fails hidden ones for a visible element', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()

    const visibleCase = await saveCandidateScript(workspace, harness.factory, 'members.invite.visible', [
      { action: 'navigate', url: '/login' },
      { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'admin' },
      { action: 'click', target: { role: 'button', name: '登录' } },
      { action: 'assert', assertion: { kind: 'visible', target: { role: 'button', name: '邀请成员' } } },
    ])
    const visible = await replayCase(workspace, harness.factory, visibleCase)
    expect(visible.output.status).toBe('passed')
    expect(visible.output.assertions).toEqual([{ step: 3, kind: 'visible', status: 'ok' }])

    const hiddenCase = await saveCandidateScript(workspace, harness.factory, 'members.invite.hidden', [
      { action: 'navigate', url: '/login' },
      { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'admin' },
      { action: 'click', target: { role: 'button', name: '登录' } },
      { action: 'assert', assertion: { kind: 'hidden', target: { role: 'button', name: '邀请成员' } } },
    ])
    const hidden = await replayCase(workspace, harness.factory, hiddenCase)
    expect(hidden.output.status).toBe('failed')
    expect(hidden.output.assertions[0]).toMatchObject({ kind: 'hidden', status: 'failed' })
  })

  it('fails a visible assertion whose target is not in the snapshot', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.visible-missing', [
      { action: 'navigate', url: '/empty' },
      { action: 'assert', assertion: { kind: 'visible', target: { role: 'button', name: '邀请成员' } } },
    ])

    const { output } = await replayCase(workspace, harness.factory, caseId)

    expect(output.status).toBe('failed')
    expect(output.assertions[0]).toMatchObject({
      kind: 'visible',
      status: 'failed',
      message: 'no element with role "button" and name "邀请成员" in the current snapshot',
    })
  })

  it('rejects a candidate that is not stored in the run', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const executor = executorFor(toolsFor(workspace, harness.factory).replay)

    const result = await executor.execute({
      tool: CASES_REPLAY_TOOL,
      input: { caseId: 'members.invite.missing' },
      context: exploreContext,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        details: { reason: 'case-not-found', caseId: 'members.invite.missing' },
      },
    })
    expect(harness.scopes).toEqual([])
  })

  it('reports a browser context that cannot open', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.no-context', CANDIDATE_STEPS)
    const executor = executorFor(
      toolsFor(workspace, async () => {
        throw new Error('browser launch failed')
      }).replay,
    )

    const result = await executor.execute({
      tool: CASES_REPLAY_TOOL,
      input: { caseId },
      context: exploreContext,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'HANDLER_FAILED',
        retryable: true,
        details: { caseId, cause: 'browser launch failed' },
      },
    })
  })

  it('reports a context release failure after recording the result', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness({ closeFailure: 'context stuck' })
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.close-fails', CANDIDATE_STEPS)
    const executor = executorFor(toolsFor(workspace, harness.factory).replay)

    const result = await executor.execute({
      tool: CASES_REPLAY_TOOL,
      input: { caseId },
      context: exploreContext,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'HANDLER_FAILED',
        retryable: true,
        details: {
          reason: 'context-close-failed',
          caseId,
          resultRef: `results/${caseId}.json`,
          cause: 'context stuck',
        },
      },
    })
    const record = JSON.parse(
      await readFile(path.join(workspace.runDir, 'results', `${caseId}.json`), 'utf8'),
    ) as CandidateResultFile
    expect(record.status).toBe('passed')
  })

  it('fails the replay when the screenshot step cannot be captured', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness({ failTools: ['browser.screenshot'] })
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.screenshot-fails', CANDIDATE_STEPS)

    const { output } = await replayCase(workspace, harness.factory, caseId)

    expect(output.status).toBe('failed')
    expect(output.steps.at(-1)).toMatchObject({
      action: 'screenshot',
      status: 'failed',
      errorCode: 'STEP_FAILED',
    })
  })
})

describe('cases.read-reviewed · corrupt store', () => {
  it('fails on a reviewed case that is not valid JSON', async () => {
    const workspace = await makeWorkspace()
    const { writeReviewedFile } = await import('./fixtures/cases/reviewed-cases.js')
    await writeReviewedFile(workspace.reviewedDir, 'broken.json', '{ not json')
    const executor = executorFor(toolsFor(workspace).readReviewed)

    const result = await executor.execute({
      tool: CASES_READ_REVIEWED_TOOL,
      input: {},
      context: planContext,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'HANDLER_FAILED',
        details: { cause: expect.stringContaining('is not readable JSON') },
      },
    })
  })

  it('fails on a reviewed case that misses required fields', async () => {
    const workspace = await makeWorkspace()
    const { ADMIN_REVIEWED_CASE, writeReviewedFile } = await import(
      './fixtures/cases/reviewed-cases.js'
    )
    const { role: _role, ...withoutRole } = ADMIN_REVIEWED_CASE
    await writeReviewedFile(workspace.reviewedDir, 'missing-role.json', withoutRole)
    const executor = executorFor(toolsFor(workspace).readReviewed)

    const result = await executor.execute({
      tool: CASES_READ_REVIEWED_TOOL,
      input: {},
      context: planContext,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'HANDLER_FAILED',
        details: { cause: expect.stringContaining('$.role: missing required property "role"') },
      },
    })
  })

  it('fails on reviewed steps that miss a required field for their action', async () => {
    const workspace = await makeWorkspace()
    const { ADMIN_REVIEWED_CASE, writeReviewedFile } = await import(
      './fixtures/cases/reviewed-cases.js'
    )
    await writeReviewedFile(workspace.reviewedDir, 'bad-step.json', {
      ...ADMIN_REVIEWED_CASE,
      steps: [
        { action: 'navigate' },
        { action: 'assert', assertion: { kind: 'text-contains', text: 'x' } },
      ],
    })
    const executor = executorFor(toolsFor(workspace).readReviewed)

    const result = await executor.execute({
      tool: CASES_READ_REVIEWED_TOOL,
      input: {},
      context: planContext,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'HANDLER_FAILED',
        details: { cause: expect.stringContaining('navigate requires a non-empty url') },
      },
    })
  })

  it('ignores non-JSON files in the regression directory', async () => {
    const workspace = await makeWorkspace()
    const { writeReviewedCases, writeReviewedFile } = await import(
      './fixtures/cases/reviewed-cases.js'
    )
    await writeReviewedCases(workspace.reviewedDir)
    await writeReviewedFile(workspace.reviewedDir, 'README.txt', 'reviewed by owner')
    const executor = executorFor(toolsFor(workspace).readReviewed)

    const result = await executor.execute({
      tool: CASES_READ_REVIEWED_TOOL,
      input: { moduleId: 'members' },
      context: planContext,
    })

    expect(result.status).toBe('ok')
    expect((result as { output: ReviewedOutput }).output.cases).toHaveLength(2)
  })
})

describe('cases · script parsing contract', () => {
  it('accepts every supported step and rejects malformed variants', async () => {
    const { parseCaseSteps, validateCandidateSteps } = await import('../src/tools/cases/index.js')

    const parsed = parseCaseSteps(CANDIDATE_STEPS)
    expect(parsed.ok).toBe(true)
    expect(parsed.issues).toEqual([])
    expect(parsed.steps).toHaveLength(7)

    expect(parseCaseSteps('not-an-array')).toEqual({
      ok: false,
      steps: [],
      issues: ['steps: expected array'],
    })
    expect(parseCaseSteps([{ action: 'unknown' }]).issues).toEqual([
      'steps[0]: unknown action "unknown"',
    ])
    expect(parseCaseSteps([{ action: 'click', target: { role: 'button' } }]).issues).toEqual([
      'steps[0]: click requires a semantic target with role and name',
    ])
    expect(parseCaseSteps([{ action: 'fill', target: { role: 'textbox', name: '邀请邮箱' } }]).issues).toEqual([
      'steps[0]: fill requires a target and a string value',
    ])
    expect(parseCaseSteps([{ action: 'assert', assertion: { kind: 'visible' } }]).issues).toEqual([
      'steps[0]: assert requires a supported assertion',
    ])
    expect(parseCaseSteps([{ action: 'assert', assertion: { kind: 'text-contains', text: 'x' } }]).ok).toBe(true)
    expect(validateCandidateSteps([{ action: 'navigate', url: 1 }])).toEqual([
      '$.steps[0].url: expected string',
    ])
  })
})

describe('cases · invalid inputs', () => {
  it('rejects a candidate whose navigate step has no url', async () => {
    const workspace = await makeWorkspace()
    const executor = executorFor(toolsFor(workspace).saveCandidate)

    const result = await executor.execute({
      tool: CASES_SAVE_CANDIDATE_TOOL,
      input: {
        caseId: 'members.invite.bad-step',
        title: '坏步骤',
        moduleId: 'members',
        journeyId: 'members.invite',
        role: 'admin',
        steps: [
          { action: 'navigate', url: '' },
          { action: 'assert', assertion: { kind: 'text-contains', text: 'x' } },
        ],
      },
      context: exploreContext,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        details: { issues: ['steps[0]: navigate requires a non-empty url'] },
      },
    })
  })

  it('rejects replay of a case id that would escape the run directory', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const executor = executorFor(toolsFor(workspace, harness.factory).replay)

    const result = await executor.execute({
      tool: CASES_REPLAY_TOOL,
      input: { caseId: '../escape' },
      context: exploreContext,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: { code: 'INVALID_PARAMS', details: { reason: 'invalid-case-id' } },
    })
    expect(harness.scopes).toEqual([])
  })

  it('fails on candidate files that do not match the stored script contract', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const executor = executorFor(toolsFor(workspace, harness.factory).replay)
    const candidateDir = path.join(workspace.runDir, 'candidates')
    await (await import('node:fs/promises')).mkdir(candidateDir, { recursive: true })

    const broken: readonly { readonly name: string; readonly content: string }[] = [
      { name: 'not-object', content: 'null' },
      { name: 'wrong-kind', content: JSON.stringify({ kind: 'reviewed' }) },
      {
        name: 'wrong-version',
        content: JSON.stringify({ kind: 'candidate', scriptVersion: 2 }),
      },
      {
        name: 'missing-title',
        content: JSON.stringify({
          kind: 'candidate',
          scriptVersion: 1,
          caseId: 'missing-title',
          moduleId: 'members',
          journeyId: 'members.invite',
          role: 'admin',
          steps: [],
        }),
      },
      {
        name: 'bad-steps',
        content: JSON.stringify({
          kind: 'candidate',
          scriptVersion: 1,
          caseId: 'bad-steps',
          title: 'bad',
          moduleId: 'members',
          journeyId: 'members.invite',
          role: 'admin',
          steps: [{ action: 'navigate', url: '/login' }],
        }),
      },
      { name: 'not-json', content: '{nope' },
    ]

    for (const entry of broken) {
      const { writeFile } = await import('node:fs/promises')
      await writeFile(path.join(candidateDir, `${entry.name}.json`), entry.content, 'utf8')
      const result = await executor.execute({
        tool: CASES_REPLAY_TOOL,
        input: { caseId: entry.name },
        context: exploreContext,
      })
      expect(result).toMatchObject({
        status: 'error',
        error: { code: 'HANDLER_FAILED' },
      })
    }
  })
})

describe('cases.replay · browser failures', () => {
  it('passes a text-absent assertion for a member page without invite text', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.member-text-absent', [
      { action: 'navigate', url: '/login' },
      { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'member' },
      { action: 'click', target: { role: 'button', name: '登录' } },
      { action: 'assert', assertion: { kind: 'text-absent', text: '邀请邮箱' } },
    ])

    const { output } = await replayCase(workspace, harness.factory, caseId)

    expect(output.status).toBe('passed')
    expect(output.assertions).toEqual([{ step: 3, kind: 'text-absent', status: 'ok' }])
  })

  it('reports a failed snapshot while resolving an assertion', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness({ failTools: ['browser.snapshot'] })
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.snapshot-assert', [
      { action: 'navigate', url: '/login' },
      { action: 'assert', assertion: { kind: 'visible', target: { role: 'button', name: '登录' } } },
    ])

    const { output } = await replayCase(workspace, harness.factory, caseId)

    expect(output.status).toBe('failed')
    expect(output.assertions[0]).toMatchObject({
      kind: 'visible',
      status: 'failed',
      message: 'forced failure for browser.snapshot',
    })
    expect(output.steps.at(-1)).toMatchObject({ errorCode: 'STEP_FAILED' })
  })

  it('reports a failed snapshot while resolving an action', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness({ failTools: ['browser.snapshot'] })
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.snapshot-action', [
      { action: 'navigate', url: '/login' },
      { action: 'click', target: { role: 'button', name: '登录' } },
      { action: 'assert', assertion: { kind: 'text-contains', text: 'x' } },
    ])

    const { output } = await replayCase(workspace, harness.factory, caseId)

    expect(output.status).toBe('failed')
    expect(output.steps[1]).toMatchObject({ action: 'click', errorCode: 'STEP_FAILED' })
  })

  it('reports unreadable snapshot output as a failed assertion', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness({ snapshotOutput: { elements: 'nope' } })
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.bad-snapshot', [
      { action: 'navigate', url: '/login' },
      { action: 'assert', assertion: { kind: 'visible', target: { role: 'button', name: '登录' } } },
    ])

    const { output } = await replayCase(workspace, harness.factory, caseId)

    expect(output.status).toBe('failed')
    expect(output.assertions[0]?.message).toBe('browser snapshot output is not readable')
  })

  it('describes a non-error launch failure', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.string-cause', CANDIDATE_STEPS)
    const executor = executorFor(
      toolsFor(workspace, async () => {
        throw 'boom'
      }).replay,
    )

    const result = await executor.execute({
      tool: CASES_REPLAY_TOOL,
      input: { caseId },
      context: exploreContext,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: { code: 'HANDLER_FAILED', details: { cause: 'boom' } },
    })
  })
})

describe('cases · stored script integrity', () => {
  it('rejects a candidate file whose caseId does not match its file name', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const { mkdir, writeFile } = await import('node:fs/promises')
    const candidateDir = path.join(workspace.runDir, 'candidates')
    await mkdir(candidateDir, { recursive: true })
    await writeFile(
      path.join(candidateDir, 'tampered.json'),
      JSON.stringify({
        kind: 'candidate',
        scriptVersion: 1,
        caseId: '../../escaped',
        title: '被篡改的候选',
        moduleId: 'members',
        journeyId: 'members.invite',
        role: 'admin',
        steps: CANDIDATE_STEPS,
      }),
      'utf8',
    )
    const executor = executorFor(toolsFor(workspace, harness.factory).replay)

    const result = await executor.execute({
      tool: CASES_REPLAY_TOOL,
      input: { caseId: 'tampered' },
      context: exploreContext,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'HANDLER_FAILED',
        details: { cause: expect.stringContaining('caseId does not match') },
      },
    })
    expect(harness.scopes).toEqual([])
    const { stat } = await import('node:fs/promises')
    await expect(stat(path.join(workspace.root, 'runs', 'escaped.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })
})

describe('cases.save-candidate · required text fields', () => {
  const required = {
    caseId: 'members.invite.field-check',
    title: '标准标题',
    moduleId: 'members',
    journeyId: 'members.invite',
    role: 'admin',
    steps: CANDIDATE_STEPS,
  }

  for (const field of ['title', 'moduleId', 'journeyId', 'role'] as const) {
    it(`rejects an empty ${field} before writing the candidate`, async () => {
      const workspace = await makeWorkspace()
      const executor = executorFor(toolsFor(workspace).saveCandidate)

      const result = await executor.execute({
        tool: CASES_SAVE_CANDIDATE_TOOL,
        input: { ...required, [field]: '' },
        context: exploreContext,
      })

      expect(result).toMatchObject({
        status: 'error',
        error: {
          code: 'INVALID_PARAMS',
          details: {
            issues: expect.arrayContaining([
              `candidate ${field} must be a non-empty string`,
            ]),
          },
        },
      })
      await expect(
        stat(path.join(workspace.runDir, 'candidates', `${required.caseId}.json`)),
      ).rejects.toMatchObject({ code: 'ENOENT' })
    })
  }

  it('reads back a candidate saved with the standard non-empty fields', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const caseId = await saveCandidateScript(
      workspace,
      harness.factory,
      'members.invite.read-back',
      CANDIDATE_STEPS,
    )

    const { output } = await replayCase(workspace, harness.factory, caseId)

    expect(output.status).toBe('passed')
  })
})

describe('cases.replay · failed step call ids', () => {
  it('keeps the observation callId for an absent assertion that found an element', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()
    const caseId = await saveCandidateScript(workspace, harness.factory, 'members.invite.absent-call-id', [
      { action: 'navigate', url: '/login' },
      { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'admin' },
      { action: 'click', target: { role: 'button', name: '登录' } },
      { action: 'assert', assertion: { kind: 'absent', target: { role: 'button', name: '邀请成员' } } },
    ])

    const { output } = await replayCase(workspace, harness.factory, caseId)
    const failedStep = output.steps.at(-1)

    expect(failedStep).toMatchObject({ action: 'assert', status: 'failed', errorCode: 'ASSERTION_FAILED' })
    expect(failedStep?.callId).toBeDefined()
    expect(failedStep?.callId).toBe(output.callIds.at(-1))
  })

  it('keeps the observation callId for visible and hidden assertions without a target', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()

    const visibleCase = await saveCandidateScript(workspace, harness.factory, 'members.invite.visible-call-id', [
      { action: 'navigate', url: '/empty' },
      { action: 'assert', assertion: { kind: 'visible', target: { role: 'button', name: '邀请成员' } } },
    ])
    const visible = await replayCase(workspace, harness.factory, visibleCase)
    expect(visible.output.steps.at(-1)).toMatchObject({ status: 'failed', errorCode: 'STEP_FAILED' })
    expect(visible.output.steps.at(-1)?.callId).toBe(visible.output.callIds.at(-1))

    const hiddenCase = await saveCandidateScript(workspace, harness.factory, 'members.invite.hidden-call-id', [
      { action: 'navigate', url: '/empty' },
      { action: 'assert', assertion: { kind: 'hidden', target: { role: 'button', name: '邀请成员' } } },
    ])
    const hidden = await replayCase(workspace, harness.factory, hiddenCase)
    expect(hidden.output.steps.at(-1)).toMatchObject({ status: 'failed', errorCode: 'STEP_FAILED' })
    expect(hidden.output.steps.at(-1)?.callId).toBe(hidden.output.callIds.at(-1))
  })

  it('keeps the observation callId when click, fill or select cannot be located', async () => {
    const workspace = await makeWorkspace()
    const harness = createFakeReplayHarness()

    for (const action of ['click', 'fill', 'select'] as const) {
      const steps =
        action === 'click'
          ? [
              { action: 'navigate', url: '/empty' },
              { action: 'click', target: { role: 'button', name: '邀请成员' } },
            ]
          : [
              { action: 'navigate', url: '/empty' },
              { action, target: { role: 'textbox', name: '邀请邮箱' }, value: 'x' },
            ]
      const caseId = await saveCandidateScript(
        workspace,
        harness.factory,
        `members.invite.${action}-call-id`,
        [...steps, { action: 'assert', assertion: { kind: 'text-contains', text: 'never reached' } }],
      )

      const { output } = await replayCase(workspace, harness.factory, caseId)
      const failedStep = output.steps.at(-1)
      expect(failedStep).toMatchObject({ action, status: 'failed', errorCode: 'STEP_FAILED' })
      expect(failedStep?.callId).toBeDefined()
      expect(failedStep?.callId).toBe(output.callIds.at(-1))
    }
  })
})

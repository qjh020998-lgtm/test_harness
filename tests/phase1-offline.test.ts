import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { RunContext } from '../src/domain/context.js'
import type { ToolCallResult } from '../src/domain/call.js'
import { createEventLog, pairCallEvents, type EventLog } from '../src/harness/event-log.js'
import { createBrowserRuntime } from '../src/harness/browser-runtime.js'
import { createToolExecutor, type ToolExecutor } from '../src/tools/executor.js'
import { createToolRegistry } from '../src/tools/registry.js'
import { createChangesTool } from '../src/tools/changes/index.js'
import { createKnowledgeTools } from '../src/tools/knowledge/index.js'
import {
  CASES_READ_REVIEWED_TOOL,
  CASES_REPLAY_TOOL,
  CASES_SAVE_CANDIDATE_TOOL,
  createCaseTools,
  type CaseTools,
  type ReplayContext,
  type ReplayOutput,
} from '../src/tools/cases/index.js'
import { createEvidenceStore } from '../src/tools/browser/evidence.js'
import { openPlaywrightBrowserSession } from '../src/adapters/playwright/session.js'
import { createInvitePrRepo, INVITE_PR, type InvitePrRepo } from './fixtures/changes/invite-pr.js'
import { startInviteSite, type InviteSite } from './fixtures/invite-site/server.js'
import { writeReviewedCases } from './fixtures/cases/reviewed-cases.js'
import { expectOk, findElement, openRole, type SnapshotOutput } from './support/browser-harness.js'

const RUN_ID = 'run-stage4-invite'
const ADMIN_CANDIDATE = 'members.invite.admin-pending.candidate'
const MEMBER_CANDIDATE = 'members.invite.member-no-entry.candidate'
const ABSENT_FOUND_CANDIDATE = 'members.invite.admin-absent-found.candidate'
const MISSING_TARGET_CANDIDATE = 'members.invite.click-missing.candidate'
const TEST_EMAIL = 'new.member@example.test'

const ADMIN_SCRIPT = [
  { action: 'navigate', url: '/login' },
  { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'admin' },
  { action: 'click', target: { role: 'button', name: '登录' } },
  { action: 'fill', target: { role: 'textbox', name: '邀请邮箱' }, value: TEST_EMAIL },
  { action: 'click', target: { role: 'button', name: '邀请成员' } },
  {
    action: 'assert',
    assertion: { kind: 'text-contains', text: `${TEST_EMAIL} — 待接受` },
  },
  {
    action: 'assert',
    assertion: { kind: 'visible', target: { role: 'button', name: '邀请成员' } },
  },
  { action: 'screenshot' },
]

const MEMBER_SCRIPT = [
  { action: 'navigate', url: '/login' },
  { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'member' },
  { action: 'click', target: { role: 'button', name: '登录' } },
  {
    action: 'assert',
    assertion: { kind: 'absent', target: { role: 'textbox', name: '邀请邮箱' } },
  },
  {
    action: 'assert',
    assertion: { kind: 'absent', target: { role: 'button', name: '邀请成员' } },
  },
  { action: 'screenshot' },
]

/** 故意失败：管理员页面存在邀请按钮，absent 断言应失败并保留观察 callId。 */
const ABSENT_FOUND_SCRIPT = [
  { action: 'navigate', url: '/login' },
  { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'admin' },
  { action: 'click', target: { role: 'button', name: '登录' } },
  {
    action: 'assert',
    assertion: { kind: 'absent', target: { role: 'button', name: '邀请成员' } },
  },
]

/** 故意失败：登录页没有邀请按钮，语义定位失败并保留观察 callId。 */
const MISSING_TARGET_SCRIPT = [
  { action: 'navigate', url: '/login' },
  { action: 'click', target: { role: 'button', name: '邀请成员' } },
  { action: 'assert', assertion: { kind: 'text-contains', text: 'never reached' } },
]

interface DiffOutput {
  readonly mergeBase: string
  readonly changes: readonly {
    readonly status: string
    readonly path: string
    readonly oldPath?: string
  }[]
}

interface MapPathsOutput {
  readonly knowledgeVersion: string
  readonly matches: readonly { path: string; moduleId: string; ref: { version: string; entryId: string } }[]
  readonly gaps: readonly unknown[]
}

interface LookupOutput {
  readonly knowledgeVersion: string
  readonly rules: readonly { id: string; role: string; ref: { path: string; version: string; entryId: string } }[]
  readonly gaps: readonly unknown[]
}

interface ReviewedOutput {
  readonly cases: readonly {
    caseId: string
    readonly role: string
    readonly source: { path: string; version: string; caseId: string }
  }[]
  readonly gaps: readonly unknown[]
}

interface RunContextFiles {
  readonly root: string
  readonly runDir: string
  readonly evidenceRoot: string
}

let workspace = ''
let repo: InvitePrRepo
let site: InviteSite
let files: RunContextFiles
let events: EventLog
let run: ToolExecutor
let cases: CaseTools
let nextCallId: () => string

const planContext: RunContext = {
  runId: RUN_ID,
  sessionId: 'session-plan',
  caseId: 'case-stage4-plan',
  phase: 'plan',
  capabilities: ['read:project'],
}

const exploreContext: RunContext = {
  runId: RUN_ID,
  sessionId: 'session-cases',
  caseId: 'case-stage4-cases',
  phase: 'explore',
  capabilities: ['read:project', 'write:project', 'browser'],
}

function makeCallIds(): () => string {
  let sequence = 0
  return () => {
    sequence += 1
    return `call-${sequence}`
  }
}

async function call(tool: string, input: unknown, context: RunContext): Promise<ToolCallResult> {
  return run.execute({ tool, input, context })
}

beforeAll(async () => {
  workspace = await mkdtemp(path.join(tmpdir(), 'stage4-offline-'))
  repo = createInvitePrRepo(path.join(workspace, 'repo'))
  site = await startInviteSite()
  const runRoot = process.env.STAGE4_RUN_DIR ?? path.join(workspace, 'runs')
  files = {
    root: workspace,
    runDir: path.join(runRoot, RUN_ID),
    evidenceRoot: path.join(runRoot, RUN_ID, 'evidence'),
  }
  await mkdir(files.runDir, { recursive: true })

  const reviewedDir = path.join(workspace, 'regression')
  await writeReviewedCases(reviewedDir)

  events = createEventLog()
  nextCallId = makeCallIds()

  const replay = async (context: RunContext): Promise<ReplayContext> => {
    const evidence = createEvidenceStore({
      rootDir: files.evidenceRoot,
      runId: context.runId,
      sessionId: context.sessionId,
      caseId: context.caseId,
    })
    const opened = await openPlaywrightBrowserSession({ origin: site.origin, evidence })
    const runtime = createBrowserRuntime({
      session: opened.session,
      emit: events.emit,
      nextCallId,
    })
    return {
      browser: { call: (tool, input) => runtime.call(tool, input, context) },
      close: () => opened.close(),
    }
  }

  cases = createCaseTools({ reviewedDir, runDir: files.runDir, replay })
  const knowledge = createKnowledgeTools()

  const registry = createToolRegistry()
  for (const tool of [
    createChangesTool({ projectRoot: repo.root }),
    knowledge.mapPaths,
    knowledge.lookup,
    cases.readReviewed,
    cases.saveCandidate,
    cases.replay,
  ]) {
    const registered = registry.register(tool)
    if (!registered.ok) throw new Error(registered.error.message)
  }

  run = createToolExecutor({ registry, emit: events.emit, nextCallId })
})

afterAll(async () => {
  await site.close()
  if (process.env.STAGE4_RUN_DIR === undefined) {
    await rm(workspace, { recursive: true, force: true })
  }
})

describe('Phase 1 无模型离线串联 · 邀请权限 PR', () => {
  it('reads the fixed diff and rules, verifies both roles and replays the candidates in one run', async () => {
    // 1. 固定提交的差异经统一入口读取。
    const diff = expectOk<DiffOutput>(
      await call('changes.diff', { base: INVITE_PR.baseRef, head: INVITE_PR.headRef }, planContext),
    )
    expect(diff.mergeBase).toBe(INVITE_PR.mergeBaseSha)
    expect(diff.changes.map((entry) => `${entry.status}:${entry.path}`)).toEqual([
      'renamed:src/invite/access-policy.ts',
      'added:src/invite/audience.ts',
      'deleted:src/invite/legacy.ts',
      'modified:src/members/list.ts',
    ])
    const renamed = diff.changes.find((entry) => entry.status === 'renamed')
    expect(renamed?.oldPath).toBe('src/invite/permissions.ts')

    // 2. 差异路径映射到版本化知识模块，并读取两个角色的规则。
    const mapped = expectOk<MapPathsOutput>(
      await call(
        'knowledge.map-paths',
        { paths: diff.changes.map((entry) => entry.path) },
        planContext,
      ),
    )
    expect(mapped.gaps).toEqual([])
    expect(mapped.matches.map((match) => match.moduleId)).toEqual([
      'members',
      'members',
      'members',
      'members',
    ])
    expect(mapped.knowledgeVersion).toBe('1.0.0')

    const adminRules = expectOk<LookupOutput>(
      await call('knowledge.lookup', { moduleId: 'members', role: 'admin' }, planContext),
    )
    expect(adminRules.knowledgeVersion).toBe('1.0.0')
    expect(adminRules.rules.map((rule) => rule.id)).toEqual(['members.invite.admin-allowed'])
    expect(adminRules.rules[0]?.ref).toMatchObject({ version: '1.0.0' })

    const memberRules = expectOk<LookupOutput>(
      await call('knowledge.lookup', { moduleId: 'members', role: 'member' }, planContext),
    )
    expect(memberRules.rules.map((rule) => rule.id)).toEqual(['members.invite.member-denied'])

    // 3. 已审核用例可读取，且与候选脚本目录保持独立。
    const reviewed = expectOk<ReviewedOutput>(
      await call(CASES_READ_REVIEWED_TOOL, { moduleId: 'members' }, planContext),
    )
    expect(reviewed.gaps).toEqual([])
    expect(reviewed.cases.map((entry) => entry.caseId)).toEqual([
      'members.invite.admin-allowed',
      'members.invite.member-denied',
    ])
    expect(reviewed.cases.map((entry) => entry.role)).toEqual(['admin', 'member'])

    const reviewedFilesBefore = (await readdir(path.join(workspace, 'regression'))).sort()

    // 4. 管理员在独立上下文中完成邀请，业务断言给出显式结果。
    const admin = await openRole({
      site,
      role: 'admin',
      runId: RUN_ID,
      sessionId: 'session-admin',
      caseId: 'case-admin-observed',
      evidenceRoot: files.evidenceRoot,
      emit: events.emit,
      nextCallId,
    })
    let adminEvidenceRef = ''
    try {
      expect(admin.initialSnapshot.url).toBe(`${site.url}/team`)
      const email = findElement(admin.initialSnapshot, 'input', '邀请邮箱')
      expectOk(await admin.call('browser.fill', { ref: email.ref, value: TEST_EMAIL }))
      const filled = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      const invite = findElement(filled, 'button', '邀请成员')
      expectOk(await admin.call('browser.click', { ref: invite.ref }))
      const afterInvite = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      expectOk(
        await admin.call('browser.assert', {
          kind: 'text-contains',
          text: `${TEST_EMAIL} — 待接受`,
        }),
      )
      const inviteButton = findElement(afterInvite, 'button', '邀请成员')
      expectOk(await admin.call('browser.assert', { kind: 'visible', ref: inviteButton.ref }))
      const shot = expectOk<{ ref: string }>(await admin.call('browser.screenshot', {}))
      adminEvidenceRef = shot.ref
      expect(site.invitePosts()).toBe(1)
    } finally {
      await admin.close()
    }
    expect((await stat(path.join(files.evidenceRoot, adminEvidenceRef))).size).toBeGreaterThan(0)

    // 5. 候选脚本只写入本次 run 目录。
    const savedAdmin = expectOk<{ ref: string }>(
      await call(
        CASES_SAVE_CANDIDATE_TOOL,
        {
          caseId: ADMIN_CANDIDATE,
          title: '管理员邀请测试邮箱后看到待接受（候选）',
          moduleId: 'members',
          journeyId: 'members.invite',
          role: 'admin',
          steps: ADMIN_SCRIPT,
        },
        exploreContext,
      ),
    )
    expect(savedAdmin.ref).toBe(`candidates/${ADMIN_CANDIDATE}.json`)

    // 6. 普通成员在另一独立上下文中没有邀请入口。
    const member = await openRole({
      site,
      role: 'member',
      runId: RUN_ID,
      sessionId: 'session-member',
      caseId: 'case-member-observed',
      evidenceRoot: files.evidenceRoot,
      emit: events.emit,
      nextCallId,
    })
    try {
      expect(member.initialSnapshot.url).toBe(`${site.url}/team`)
      expect(
        member.initialSnapshot.elements.some(
          (element) => element.name === '邀请邮箱' || element.name === '邀请成员',
        ),
      ).toBe(false)
      expectOk(await member.call('browser.assert', { kind: 'text-absent', text: '邀请邮箱' }))
      expectOk(await member.call('browser.assert', { kind: 'text-absent', text: '邀请成员' }))
      expectOk(await member.call('browser.screenshot', {}))
    } finally {
      await member.close()
    }

    const savedMember = expectOk<{ ref: string }>(
      await call(
        CASES_SAVE_CANDIDATE_TOOL,
        {
          caseId: MEMBER_CANDIDATE,
          title: '普通成员没有邀请入口（候选）',
          moduleId: 'members',
          journeyId: 'members.invite',
          role: 'member',
          steps: MEMBER_SCRIPT,
        },
        exploreContext,
      ),
    )
    expect(savedMember.ref).toBe(`candidates/${MEMBER_CANDIDATE}.json`)

    const savedAbsentFound = expectOk<{ ref: string }>(
      await call(
        CASES_SAVE_CANDIDATE_TOOL,
        {
          caseId: ABSENT_FOUND_CANDIDATE,
          title: '管理员页面仍存在邀请入口（故意失败的候选）',
          moduleId: 'members',
          journeyId: 'members.invite',
          role: 'admin',
          steps: ABSENT_FOUND_SCRIPT,
        },
        exploreContext,
      ),
    )
    expect(savedAbsentFound.ref).toBe(`candidates/${ABSENT_FOUND_CANDIDATE}.json`)

    const savedMissingTarget = expectOk<{ ref: string }>(
      await call(
        CASES_SAVE_CANDIDATE_TOOL,
        {
          caseId: MISSING_TARGET_CANDIDATE,
          title: '登录页找不到邀请按钮（故意失败的候选）',
          moduleId: 'members',
          journeyId: 'members.invite',
          role: 'admin',
          steps: MISSING_TARGET_SCRIPT,
        },
        exploreContext,
      ),
    )
    expect(savedMissingTarget.ref).toBe(`candidates/${MISSING_TARGET_CANDIDATE}.json`)

    // 候选不会出现在已审核用例里。
    const notReviewed = expectOk<ReviewedOutput>(
      await call(CASES_READ_REVIEWED_TOOL, { caseId: ADMIN_CANDIDATE }, planContext),
    )
    expect(notReviewed.cases).toEqual([])
    expect(notReviewed.gaps).toMatchObject([{ code: 'CASE_NOT_FOUND', key: ADMIN_CANDIDATE }])

    // 7. 两个候选成功独立回放；另两个故意失败的候选用于核对失败步骤与事件。
    const adminReplay = expectOk<ReplayOutput>(
      await call(CASES_REPLAY_TOOL, { caseId: ADMIN_CANDIDATE }, exploreContext),
    )
    const memberReplay = expectOk<ReplayOutput>(
      await call(CASES_REPLAY_TOOL, { caseId: MEMBER_CANDIDATE }, exploreContext),
    )
    const absentFoundReplay = expectOk<ReplayOutput>(
      await call(CASES_REPLAY_TOOL, { caseId: ABSENT_FOUND_CANDIDATE }, exploreContext),
    )
    const missingTargetReplay = expectOk<ReplayOutput>(
      await call(CASES_REPLAY_TOOL, { caseId: MISSING_TARGET_CANDIDATE }, exploreContext),
    )

    expect(adminReplay.status).toBe('passed')
    expect(adminReplay.assertions).toEqual([
      {
        step: 5,
        kind: 'text-contains',
        status: 'ok',
      },
      {
        step: 6,
        kind: 'visible',
        status: 'ok',
      },
    ])
    expect(memberReplay.status).toBe('passed')
    expect(memberReplay.assertions).toEqual([
      { step: 3, kind: 'absent', status: 'ok' },
      { step: 4, kind: 'absent', status: 'ok' },
    ])
    expect(adminReplay.sessionId).toMatch(/^replay-call-/)
    expect(memberReplay.sessionId).toMatch(/^replay-call-/)
    expect(adminReplay.sessionId).not.toBe(memberReplay.sessionId)
    expect([adminReplay.sessionId, memberReplay.sessionId]).not.toContain('session-admin')
    expect([adminReplay.sessionId, memberReplay.sessionId]).not.toContain('session-member')
    // 每次回放都重新登录并邀请一次：探索 1 次 + 管理员候选回放 1 次。
    expect(site.invitePosts()).toBe(2)

    expect(absentFoundReplay.status).toBe('failed')
    expect(absentFoundReplay.steps.at(-1)).toMatchObject({
      action: 'assert',
      status: 'failed',
      errorCode: 'ASSERTION_FAILED',
    })
    expect(absentFoundReplay.steps.at(-1)?.callId).toBeDefined()

    expect(missingTargetReplay.status).toBe('failed')
    expect(missingTargetReplay.steps.at(-1)).toMatchObject({
      action: 'click',
      status: 'failed',
      errorCode: 'STEP_FAILED',
    })
    expect(missingTargetReplay.steps.at(-1)?.callId).toBeDefined()

    // 8. 结果文件、按 callId 配对的事件与证据目录同属一个 run。
    expect(adminReplay.resultRef).toBe(`results/${ADMIN_CANDIDATE}.json`)
    expect(memberReplay.resultRef).toBe(`results/${MEMBER_CANDIDATE}.json`)

    const resultRecord = JSON.parse(
      await readFile(path.join(files.runDir, adminReplay.resultRef), 'utf8'),
    ) as {
      status: string
      runId: string
      evidenceRoot: string
      evidence: { kind: string; ref: string }[]
    }
    expect(resultRecord).toMatchObject({
      status: 'passed',
      runId: RUN_ID,
      evidenceRoot: 'evidence',
    })
    for (const evidence of resultRecord.evidence) {
      expect(evidence.kind).toBe('screenshot')
      expect((await stat(path.join(files.evidenceRoot, evidence.ref))).size).toBeGreaterThan(0)
    }

    await writeFile(
      path.join(files.runDir, 'events.jsonl'),
      events
        .events()
        .map((event) => JSON.stringify(event))
        .join('\n') + '\n',
      'utf8',
    )
    const eventLines = (await readFile(path.join(files.runDir, 'events.jsonl'), 'utf8'))
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as { runId: string; callId: string; tool: string })
    expect(eventLines).toHaveLength(events.events().length)
    expect(eventLines.every((event) => event.runId === RUN_ID)).toBe(true)

    const pairing = pairCallEvents(events.events())
    expect(pairing.unpaired).toEqual([])
    expect(pairing.pairs.length).toBeGreaterThan(10)
    const tools = pairing.pairs.map((pair) => pair.started.tool)
    expect(tools).toEqual(
      expect.arrayContaining([
        'changes.diff',
        'knowledge.map-paths',
        'knowledge.lookup',
        CASES_READ_REVIEWED_TOOL,
        CASES_SAVE_CANDIDATE_TOOL,
        CASES_REPLAY_TOOL,
        'browser.navigate',
        'browser.assert',
      ]),
    )
    for (const callId of [
      ...adminReplay.callIds,
      ...memberReplay.callIds,
      ...absentFoundReplay.callIds,
      ...missingTargetReplay.callIds,
    ]) {
      expect(pairing.pairs.some((pair) => pair.callId === callId)).toBe(true)
    }

    for (const failedReplay of [absentFoundReplay, missingTargetReplay]) {
      const failedStep = failedReplay.steps.at(-1)
      const pair = pairing.pairs.find((entry) => entry.callId === failedStep?.callId)
      expect(pair).toBeDefined()
      expect(pair?.started.tool).toBe('browser.snapshot')
      expect(pair?.started.runId).toBe(RUN_ID)
      expect(pair?.finished.runId).toBe(RUN_ID)

      const failedRecord = JSON.parse(
        await readFile(path.join(files.runDir, failedReplay.resultRef), 'utf8'),
      ) as { status: string; runId: string; steps: { callId?: string }[] }
      expect(failedRecord).toMatchObject({ status: 'failed', runId: RUN_ID })
      expect(failedRecord.steps.at(-1)?.callId).toBe(failedStep?.callId)
    }

    expect((await readdir(path.join(files.runDir, 'candidates'))).sort()).toEqual([
      `${ABSENT_FOUND_CANDIDATE}.json`,
      `${ADMIN_CANDIDATE}.json`,
      `${MISSING_TARGET_CANDIDATE}.json`,
      `${MEMBER_CANDIDATE}.json`,
    ])
    expect((await readdir(path.join(files.runDir, 'results'))).sort()).toEqual([
      `${ABSENT_FOUND_CANDIDATE}.json`,
      `${ADMIN_CANDIDATE}.json`,
      `${MISSING_TARGET_CANDIDATE}.json`,
      `${MEMBER_CANDIDATE}.json`,
    ])
    expect((await readdir(path.join(workspace, 'regression'))).sort()).toEqual(reviewedFilesBefore)

    console.log(`[stage4] run artifacts: ${files.runDir}`)
  })
})

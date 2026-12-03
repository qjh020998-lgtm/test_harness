import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  CHECKPOINT_VERSION,
  checkpointFromEvents,
  createCheckpoint,
  readCheckpoint,
  writeCheckpoint,
} from '../src/harness/checkpoint.js'
import type {
  ToolCallEvent,
  ToolCallFinishedEvent,
  ToolCallStartedEvent,
} from '../src/domain/events.js'
import type { ToolPhase } from '../src/domain/tool.js'
import type { RunContext } from '../src/domain/context.js'
import { createRunManifest } from '../src/domain/run.js'
import { pairCallEvents } from '../src/harness/event-log.js'
import { createOfflineRuntime } from '../src/harness/offline-runtime.js'
import { createRunStore, type RunPaths } from '../src/harness/run-store.js'

const FIXED_NOW = Date.UTC(2026, 11, 2, 10, 15, 30)
const RUN_ID = 'run-20261202T101530Z-a1b2c3'
const SESSION_ID = 'session-20261202T101530Z-a1b2c3'
const WRITE_TOOLS = ['cases.save-candidate']

let workspace = ''
let checkpointFile = ''

function started(callId: string, tool: string, caseId?: string): ToolCallStartedEvent {
  return {
    type: 'tool.call.started',
    callId,
    tool,
    version: '1.0.0',
    runId: RUN_ID,
    sessionId: SESSION_ID,
    caseId,
    phase: 'explore',
    at: FIXED_NOW,
  }
}

function finished(callId: string, tool: string, caseId?: string): ToolCallFinishedEvent {
  return {
    type: 'tool.call.finished',
    callId,
    tool,
    version: '1.0.0',
    runId: RUN_ID,
    sessionId: SESSION_ID,
    caseId,
    phase: 'explore',
    at: FIXED_NOW,
    status: 'ok',
    durationMs: 3,
  }
}

beforeEach(async () => {
  workspace = await mkdtemp(path.join(tmpdir(), 'stage1-checkpoint-'))
  checkpointFile = path.join(workspace, 'checkpoint.json')
})

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true })
})

describe('检查点构造', () => {
  it('记录最后调用、已完成用例与待确认写调用，并对重复项去重保序', () => {
    const { checkpoint, issues } = createCheckpoint({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-2',
      phase: 'explore',
      at: FIXED_NOW,
      lastCallId: 'call-3',
      pairedCallIds: ['call-1', 'call-1'],
      pairedCaseIds: ['case-1', 'case-2', 'case-1'],
      pendingCallIds: ['call-2', 'call-2'],
      failedCallIds: ['call-4', 'call-4'],
      pendingWriteCallIds: ['call-3', 'call-3'],
    })

    expect(issues).toEqual([])
    expect(checkpoint).toEqual({
      version: CHECKPOINT_VERSION,
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-2',
      phase: 'explore',
      at: FIXED_NOW,
      lastCallId: 'call-3',
      pairedCallIds: ['call-1'],
      pairedCaseIds: ['case-1', 'case-2'],
      pendingCallIds: ['call-2'],
      failedCallIds: ['call-4'],
      pendingWriteCallIds: ['call-3'],
    })
  })

  it('没有当前用例与最后调用时不写入这两个字段', () => {
    const { checkpoint } = createCheckpoint({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'plan',
      at: FIXED_NOW,
      pairedCallIds: [],
      pairedCaseIds: [],
      pendingCallIds: [],
      failedCallIds: [],
      pendingWriteCallIds: [],
    })

    expect(Object.keys(checkpoint)).toEqual([
      'version',
      'runId',
      'sessionId',
      'phase',
      'at',
      'pairedCallIds',
      'pairedCaseIds',
      'pendingCallIds',
      'failedCallIds',
      'pendingWriteCallIds',
    ])
  })

  it('空 runId 与未知阶段时指出字段路径', () => {
    const { issues } = createCheckpoint({
      runId: '',
      sessionId: SESSION_ID,
      phase: 'unknown' as ToolPhase,
      at: FIXED_NOW,
      pairedCallIds: [],
      pairedCaseIds: [],
      pendingCallIds: [],
      failedCallIds: [],
      pendingWriteCallIds: [],
    })

    expect(issues).toEqual([
      { path: '$.phase', message: 'expected one of: plan, explore, diagnose' },
      { path: '$.runId', message: 'must not be empty' },
    ])
  })
})

describe('检查点写入与读回', () => {
  it('覆盖写只保留最后一条，读回与写入相等', async () => {
    const first = createCheckpoint({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'explore',
      at: FIXED_NOW,
      lastCallId: 'call-1',
      pairedCallIds: [],
      pairedCaseIds: [],
      pendingCallIds: [],
      failedCallIds: [],
      pendingWriteCallIds: [],
    }).checkpoint
    const second = createCheckpoint({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-1',
      phase: 'explore',
      at: FIXED_NOW + 10,
      lastCallId: 'call-2',
      pairedCallIds: ['call-1'],
      pairedCaseIds: ['case-1'],
      pendingCallIds: [],
      failedCallIds: [],
      pendingWriteCallIds: ['call-2'],
    }).checkpoint

    writeCheckpoint(checkpointFile, first)
    writeCheckpoint(checkpointFile, second)

    expect(readCheckpoint(checkpointFile)).toEqual(second)
    expect(JSON.parse(await readFile(checkpointFile, 'utf8'))).toEqual(second)
  })

  it('文件缺失或内容损坏时读回 undefined 而不是抛错', async () => {
    expect(readCheckpoint(path.join(workspace, 'missing.json'))).toBeUndefined()

    await writeFile(checkpointFile, '{"runId": ', 'utf8')
    expect(readCheckpoint(checkpointFile)).toBeUndefined()
  })

  it('中断后不再写结束事件时，最后一个检查点仍可读出', async () => {
    const interrupted = createCheckpoint({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-1',
      phase: 'explore',
      at: FIXED_NOW,
      lastCallId: 'call-2',
      pairedCallIds: [],
      pairedCaseIds: [],
      pendingCallIds: ['call-2'],
      failedCallIds: [],
      pendingWriteCallIds: ['call-2'],
    }).checkpoint
    writeCheckpoint(checkpointFile, interrupted)

    expect(readCheckpoint(checkpointFile)).toMatchObject({
      lastCallId: 'call-2',
      pendingWriteCallIds: ['call-2'],
    })
  })
})

describe('从事件重算检查点', () => {
  it('以最后一次调用为 lastCallId，已完成用例只含全部配对的用例', () => {
    const events: ToolCallEvent[] = [
      started('call-1', 'changes.diff', 'case-1'),
      finished('call-1', 'changes.diff', 'case-1'),
      started('call-2', 'cases.save-candidate', 'case-2'),
    ]

    const { checkpoint, issues } = checkpointFromEvents({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'explore',
      at: FIXED_NOW,
      events,
      writeTools: WRITE_TOOLS,
    })

    expect(issues).toEqual([])
    expect(checkpoint.caseId).toBe('case-2')
    expect(checkpoint.lastCallId).toBe('call-2')
    expect(checkpoint.pairedCaseIds).toEqual(['case-1'])
    expect(checkpoint.pendingWriteCallIds).toEqual(['call-2'])
  })

  it('未配对的只读调用不算待确认写调用，也不算完成用例', () => {
    const events: ToolCallEvent[] = [
      started('call-1', 'changes.diff', 'case-1'),
      finished('call-1', 'changes.diff', 'case-1'),
      started('call-2', 'browser.snapshot', 'case-2'),
    ]

    const { checkpoint } = checkpointFromEvents({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'explore',
      at: FIXED_NOW,
      events,
      writeTools: WRITE_TOOLS,
    })

    expect(checkpoint.pairedCaseIds).toEqual(['case-1'])
    expect(checkpoint.pendingWriteCallIds).toEqual([])
  })

  it('没有事件时给出空检查点', () => {
    const { checkpoint, issues } = checkpointFromEvents({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'plan',
      at: FIXED_NOW,
      events: [],
      writeTools: WRITE_TOOLS,
    })

    expect(issues).toEqual([])
    expect(checkpoint).toMatchObject({
      pairedCallIds: [],
      pairedCaseIds: [],
      pendingCallIds: [],
      failedCallIds: [],
      pendingWriteCallIds: [],
    })
    expect('lastCallId' in checkpoint).toBe(false)
  })

  it('重算结果与落盘后读回的检查点一致', () => {
    const events: ToolCallEvent[] = [
      started('call-1', 'cases.save-candidate', 'case-1'),
      finished('call-1', 'cases.save-candidate', 'case-1'),
    ]
    const { checkpoint } = checkpointFromEvents({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'explore',
      at: FIXED_NOW,
      events,
      writeTools: WRITE_TOOLS,
    })

    writeCheckpoint(checkpointFile, checkpoint)

    expect(readCheckpoint(checkpointFile)).toEqual(checkpoint)
  })
})

describe('中断演练', () => {
  it('两次调用含一次失败后中断，末行截断不抛错，检查点与未配对调用仍可核对', async () => {
    const runsRoot = path.join(workspace, 'runs')
    const store = createRunStore({ runsRoot })
    const opened = store.openRun(
      createRunManifest({
        runId: RUN_ID,
        pr: {
          baseRef: 'main',
          headRef: 'feature/invite',
          baseSha: '1'.repeat(40),
          headSha: '2'.repeat(40),
          mergeBase: '3'.repeat(40),
        },
        knowledgeVersion: '1.0.0',
        config: { model: 'test-model' },
        tools: [
          {
            name: 'memory.read-text',
            version: '1.0.0',
            phases: ['plan', 'explore', 'diagnose'],
          },
        ],
        startedAt: FIXED_NOW,
      }).manifest,
    )
    expect(opened.status).toBe('created')
    const paths = opened.status === 'created' ? opened.paths : ({} as RunPaths)

    const context: RunContext = {
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-1',
      phase: 'explore',
      capabilities: ['read:project'],
    }
    const events: ToolCallEvent[] = []
    const record = (event: ToolCallEvent): void => {
      events.push(event)
      store.appendEvent(event)
      writeCheckpoint(
        paths.checkpoint,
        checkpointFromEvents({
          runId: RUN_ID,
          sessionId: SESSION_ID,
          phase: 'explore',
          at: FIXED_NOW,
          events,
          writeTools: WRITE_TOOLS,
        }).checkpoint,
      )
    }

    let sequence = 0
    const runtime = createOfflineRuntime({
      files: { 'src/members/list.ts': 'export const members = 1' },
      now: () => FIXED_NOW,
      nextCallId: () => {
        sequence += 1
        return `call-${sequence}`
      },
      emit: record,
    })

    // 1. 一次成功调用。
    const ok = await runtime.call(
      'memory.read-text',
      { path: 'src/members/list.ts' },
      context,
    )
    expect(ok.status).toBe('ok')

    // 2. 一次失败调用：参数不合法，结果与事件都要保留。
    const failed = await runtime.call('memory.read-text', {}, context)
    expect(failed.status).toBe('error')
    expect(failed.status === 'error' ? failed.error.code : '').toBe('INVALID_PARAMS')

    // 3. 写调用只来得及写开始事件与检查点，结束事件写到一半就中断。
    record(started('call-3', 'cases.save-candidate', 'case-2'))
    await appendFile(
      paths.events,
      '{"type":"tool.call.finished","callId":"call-3","tool":"cases.save-candidate"',
      'utf8',
    )

    expect(store.readManifest(RUN_ID)).toMatchObject({ status: 'ok' })

    const read = store.readEvents(RUN_ID)
    expect(read.status).toBe('ok')
    expect(read.incompleteLine).toBe(true)
    expect(read.events).toHaveLength(5)
    expect(read.events.map((event) => event.callId)).toEqual([
      'call-1',
      'call-1',
      'call-2',
      'call-2',
      'call-3',
    ])

    const checkpoint = readCheckpoint(paths.checkpoint)
    expect(checkpoint).toMatchObject({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-2',
      phase: 'explore',
      lastCallId: 'call-3',
      pairedCaseIds: ['case-1'],
      pendingWriteCallIds: ['call-3'],
    })

    // 未完成用例 = 出现过但未全部配对的 caseId。
    const pairing = pairCallEvents(read.events)
    expect(pairing.unpaired).toEqual(['call-3'])
    const allCaseIds = read.events.flatMap((event) => (event.caseId ? [event.caseId] : []))
    const unfinished = [...new Set(allCaseIds)].filter(
      (caseId) => !(checkpoint?.pairedCaseIds ?? []).includes(caseId),
    )
    expect(unfinished).toEqual(['case-2'])
  })
})

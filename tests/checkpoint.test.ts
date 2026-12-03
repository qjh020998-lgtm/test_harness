import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  CHECKPOINT_VERSION,
  checkpointFromEvents,
  createCheckpoint,
  readCheckpoint,
  resumeFromEvents,
  writeCheckpoint,
  type CheckpointReadResult,
  type ResumeState,
} from '../src/harness/checkpoint.js'
import type {
  ToolCallEvent,
  ToolCallFinishedEvent,
  ToolCallStartedEvent,
} from '../src/domain/events.js'
import type { ToolPhase } from '../src/domain/tool.js'
import type { RunContext } from '../src/domain/context.js'
import { createRunManifest, type Checkpoint } from '../src/domain/run.js'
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
      cancelledCallIds: ['call-4'],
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
      cancelledCallIds: ['call-4'],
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
      cancelledCallIds: [],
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
      'cancelledCallIds',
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
      cancelledCallIds: [],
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
      cancelledCallIds: [],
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
      cancelledCallIds: [],
      pendingWriteCallIds: ['call-2'],
    }).checkpoint

    writeCheckpoint(checkpointFile, first)
    writeCheckpoint(checkpointFile, second)

    expect(readCheckpoint(checkpointFile, { runId: RUN_ID, sessionId: SESSION_ID })).toEqual({
      status: 'ok',
      checkpoint: second,
    })
    expect(JSON.parse(await readFile(checkpointFile, 'utf8'))).toEqual(second)
  })

  it('文件缺失或内容损坏时返回 missing / invalid 而不是抛错', async () => {
    expect(readCheckpoint(path.join(workspace, 'missing.json'), { runId: RUN_ID })).toEqual({
      status: 'missing',
    })

    await writeFile(checkpointFile, '{"runId": ', 'utf8')
    const result = readCheckpoint(checkpointFile, { runId: RUN_ID })
    expect(result.status).toBe('invalid')
    expect(result.status === 'invalid' ? result.issues : []).toEqual([
      { path: '$', message: 'checkpoint.json is not valid JSON' },
    ])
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
      cancelledCallIds: [],
      pendingWriteCallIds: ['call-2'],
    }).checkpoint
    writeCheckpoint(checkpointFile, interrupted)

    const read = readCheckpoint(checkpointFile, { runId: RUN_ID, sessionId: SESSION_ID })
    expect(read.status).toBe('ok')
    expect(read.status === 'ok' ? read.checkpoint : undefined).toMatchObject({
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
      cancelledCallIds: [],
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

    expect(readCheckpoint(checkpointFile, { runId: RUN_ID, sessionId: SESSION_ID })).toEqual({
      status: 'ok',
      checkpoint,
    })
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

    const readCheckpointResult = readCheckpoint(paths.checkpoint, {
      runId: RUN_ID,
      sessionId: SESSION_ID,
    })
    expect(readCheckpointResult.status).toBe('ok')
    const checkpoint = readCheckpointResult.status === 'ok' ? readCheckpointResult.checkpoint : undefined
    expect(checkpoint).toMatchObject({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-2',
      phase: 'explore',
      lastCallId: 'call-3',
      // call-2 结束在 INVALID_PARAMS：调用配对，但 case-1 不算调用层完成。
      pairedCaseIds: [],
      failedCallIds: ['call-2'],
      cancelledCallIds: [],
      pendingWriteCallIds: ['call-3'],
    })

    // 未完成用例 = 出现过、但没有在调用层以 ok 全部结束的 caseId。
    const pairing = pairCallEvents(read.events)
    expect(pairing.unpaired).toEqual(['call-3'])
    const allCaseIds = read.events.flatMap((event) => (event.caseId ? [event.caseId] : []))
    const unfinished = [...new Set(allCaseIds)].filter(
      (caseId) => !(checkpoint?.pairedCaseIds ?? []).includes(caseId),
    )
    expect(unfinished).toEqual(['case-1', 'case-2'])
  })
})

describe('检查点读取校验', () => {
  function valid(): ReturnType<typeof createCheckpoint>['checkpoint'] {
    return createCheckpoint({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-1',
      phase: 'explore',
      at: FIXED_NOW,
      lastCallId: 'call-1',
      pairedCallIds: ['call-1'],
      pairedCaseIds: ['case-1'],
      pendingCallIds: [],
      failedCallIds: [],
      cancelledCallIds: [],
      pendingWriteCallIds: [],
    }).checkpoint
  }

  it('形状无效的 {} 不被当成有效检查点', async () => {
    await writeFile(checkpointFile, '{}', 'utf8')

    const result = readCheckpoint(checkpointFile, { runId: RUN_ID, sessionId: SESSION_ID })

    expect(result.status).toBe('invalid')
    expect(result.status === 'invalid' ? result.issues : []).toEqual([
      { path: '$.version', message: 'missing required property "version"' },
      { path: '$.runId', message: 'missing required property "runId"' },
      { path: '$.sessionId', message: 'missing required property "sessionId"' },
      { path: '$.phase', message: 'missing required property "phase"' },
      { path: '$.at', message: 'missing required property "at"' },
      { path: '$.pairedCallIds', message: 'missing required property "pairedCallIds"' },
      { path: '$.pairedCaseIds', message: 'missing required property "pairedCaseIds"' },
      { path: '$.pendingCallIds', message: 'missing required property "pendingCallIds"' },
      { path: '$.failedCallIds', message: 'missing required property "failedCallIds"' },
      { path: '$.cancelledCallIds', message: 'missing required property "cancelledCallIds"' },
      {
        path: '$.pendingWriteCallIds',
        message: 'missing required property "pendingWriteCallIds"',
      },
    ])
  })

  it('版本不符时拒绝为 invalid', async () => {
    await writeFile(
      checkpointFile,
      JSON.stringify({ ...valid(), version: '0' }),
      'utf8',
    )

    const result = readCheckpoint(checkpointFile, { runId: RUN_ID, sessionId: SESSION_ID })

    expect(result.status).toBe('invalid')
    expect(result.status === 'invalid' ? result.issues : []).toEqual([
      { path: '$.version', message: `expected one of: ${CHECKPOINT_VERSION}` },
    ])
  })

  it('runId 或 sessionId 与 scope 不符时拒绝为 out-of-scope', async () => {
    const other = { ...valid(), runId: 'run-other' }
    await writeFile(checkpointFile, JSON.stringify(other), 'utf8')

    const wrongRun = readCheckpoint(checkpointFile, { runId: RUN_ID, sessionId: SESSION_ID })
    expect(wrongRun.status).toBe('out-of-scope')
    expect(wrongRun.status === 'out-of-scope' ? wrongRun.issues : []).toEqual([
      { path: '$.runId', message: `checkpoint belongs to "run-other", expected "${RUN_ID}"` },
    ])

    const wrongSession = { ...valid(), sessionId: 'session-other' }
    await writeFile(checkpointFile, JSON.stringify(wrongSession), 'utf8')
    const result = readCheckpoint(checkpointFile, { runId: RUN_ID, sessionId: SESSION_ID })
    expect(result.status).toBe('out-of-scope')
    expect(result.status === 'out-of-scope' ? result.issues : []).toEqual([
      {
        path: '$.sessionId',
        message: `checkpoint belongs to "session-other", expected "${SESSION_ID}"`,
      },
    ])
  })

  it('文件缺失返回 missing，损坏 JSON 返回 invalid', async () => {
    expect(readCheckpoint(path.join(workspace, 'missing.json'), { runId: RUN_ID }).status).toBe(
      'missing',
    )

    await writeFile(checkpointFile, '{"runId": ', 'utf8')
    expect(readCheckpoint(checkpointFile, { runId: RUN_ID }).status).toBe('invalid')
  })

  it('scope 一致时返回 ok 与读回的检查点', async () => {
    writeCheckpoint(checkpointFile, valid())

    expect(readCheckpoint(checkpointFile, { runId: RUN_ID, sessionId: SESSION_ID })).toEqual({
      status: 'ok',
      checkpoint: valid(),
    })
  })
})

describe('配对不等于业务成功', () => {
  const mixed: ToolCallEvent[] = [
    started('call-1', 'changes.diff', 'case-1'),
    finished('call-1', 'changes.diff', 'case-1'),
    started('call-2', 'changes.diff', 'case-2'),
    {
      ...finished('call-2', 'changes.diff', 'case-2'),
      status: 'error',
      errorCode: 'INVALID_PARAMS',
    },
    started('call-3', 'browser.click', 'case-3'),
    {
      ...finished('call-3', 'browser.click', 'case-3'),
      status: 'error',
      errorCode: 'CANCELLED',
    },
  ]

  it('失败与取消的调用仍算配对，但用例不算配对完成', () => {
    const { checkpoint, outOfScopeCallIds } = checkpointFromEvents({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'explore',
      at: FIXED_NOW,
      events: mixed,
      writeTools: WRITE_TOOLS,
    })

    expect(outOfScopeCallIds).toEqual([])
    expect(checkpoint.pairedCallIds).toEqual(['call-1', 'call-2', 'call-3'])
    expect(checkpoint.pairedCaseIds).toEqual(['case-1'])
    expect(checkpoint.failedCallIds).toEqual(['call-2', 'call-3'])
    expect(checkpoint.cancelledCallIds).toEqual(['call-3'])
    expect(checkpoint.pendingCallIds).toEqual([])
  })

  it('一个用例里只要有一次失败就不算配对完成', () => {
    const events: ToolCallEvent[] = [
      started('call-1', 'browser.navigate', 'case-1'),
      finished('call-1', 'browser.navigate', 'case-1'),
      started('call-2', 'browser.assert', 'case-1'),
      {
        ...finished('call-2', 'browser.assert', 'case-1'),
        status: 'error',
        errorCode: 'HANDLER_FAILED',
      },
    ]

    const { checkpoint } = checkpointFromEvents({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'explore',
      at: FIXED_NOW,
      events,
      writeTools: [],
    })

    expect(checkpoint.pairedCaseIds).toEqual([])
  })

  it('取消的写调用仍列为待查证写调用', () => {
    const events: ToolCallEvent[] = [
      started('call-1', 'cases.save-candidate', 'case-1'),
      {
        ...finished('call-1', 'cases.save-candidate', 'case-1'),
        status: 'error',
        errorCode: 'CANCELLED',
      },
    ]

    const { checkpoint } = checkpointFromEvents({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'explore',
      at: FIXED_NOW,
      events,
      writeTools: WRITE_TOOLS,
    })

    expect(checkpoint.pendingWriteCallIds).toEqual(['call-1'])
  })

  it('runId 不符的事件被剔除并单独列出', () => {
    const foreign = { ...started('call-9', 'changes.diff', 'case-9'), runId: 'run-other' }

    const { checkpoint, outOfScopeCallIds } = checkpointFromEvents({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'explore',
      at: FIXED_NOW,
      events: [...mixed, foreign],
      writeTools: WRITE_TOOLS,
    })

    expect(outOfScopeCallIds).toEqual(['call-9'])
    expect(checkpoint.pairedCallIds).toEqual(['call-1', 'call-2', 'call-3'])
  })
})

describe('恢复回退到可信事件与明确业务意图', () => {
  const events: ToolCallEvent[] = [
    started('call-1', 'changes.diff', 'case-1'),
    finished('call-1', 'changes.diff', 'case-1'),
    started('call-2', 'browser.click', 'case-2'),
    {
      ...finished('call-2', 'browser.click', 'case-2'),
      status: 'error',
      errorCode: 'CANCELLED',
    },
    started('call-3', 'cases.save-candidate', 'case-3'),
  ]

  function resume(checkpoint: CheckpointReadResult, verifiedCaseIds: readonly string[]): ResumeState {
    return resumeFromEvents({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'explore',
      at: FIXED_NOW,
      events,
      writeTools: WRITE_TOOLS,
      checkpoint,
      verifiedCaseIds,
      intendedCaseIds: ['case-3'],
    })
  }

  function storedCheckpoint(lastCallId: string): Checkpoint {
    return createCheckpoint({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-3',
      phase: 'explore',
      at: FIXED_NOW,
      lastCallId,
      pairedCallIds: ['call-1', 'call-2'],
      pairedCaseIds: ['case-1'],
      pendingCallIds: ['call-3'],
      failedCallIds: ['call-2'],
      cancelledCallIds: ['call-2'],
      pendingWriteCallIds: ['call-3'],
    }).checkpoint
  }

  it('检查点缺失时按可信事件重算，取消用例不算完成', () => {
    const state = resume({ status: 'missing' }, ['case-1'])

    expect(state.hint).toBe('recomputed')
    expect(state.hintIssues).toEqual([{ path: '$', message: 'checkpoint is missing' }])
    expect(state.recomputed.pairedCaseIds).toEqual(['case-1'])
    expect(state.recomputed.failedCallIds).toEqual(['call-2'])
    expect(state.recomputed.cancelledCallIds).toEqual(['call-2'])
    expect(state.recomputed.pendingCallIds).toEqual(['call-3'])
    expect(state.recomputed.pendingWriteCallIds).toEqual(['call-3'])
    expect(state.verifiedCaseIds).toEqual(['case-1'])
    expect(state.unfinishedCaseIds).toEqual(['case-2', 'case-3'])
  })

  it('检查点损坏时不把任何用例当成完成', () => {
    const state = resume(
      { status: 'invalid', issues: [{ path: '$.version', message: 'expected one of: 2' }] },
      [],
    )

    expect(state.hint).toBe('recomputed')
    expect(state.hintIssues).toEqual([{ path: '$.version', message: 'expected one of: 2' }])
    expect(state.recomputed.pairedCaseIds).toEqual(['case-1'])
    expect(state.verifiedCaseIds).toEqual([])
    expect(state.unfinishedCaseIds).toEqual(['case-1', 'case-2', 'case-3'])
  })

  it('过期检查点只作提示被拒绝，未知写仍待查证', () => {
    const state = resume({ status: 'ok', checkpoint: storedCheckpoint('call-9') }, ['case-1'])

    expect(state.hint).toBe('recomputed')
    expect(state.hintIssues).toEqual([
      {
        path: '$.lastCallId',
        message: 'checkpoint is stale relative to trusted events',
      },
    ])
    expect(state.recomputed.pendingWriteCallIds).toEqual(['call-3'])
  })

  it('超出作用域的检查点回退到可信事件', () => {
    const state = resume(
      {
        status: 'out-of-scope',
        checkpoint: storedCheckpoint('call-3'),
        issues: [{ path: '$.runId', message: 'checkpoint belongs to "run-other"' }],
      },
      ['case-1'],
    )

    expect(state.hint).toBe('recomputed')
    expect(state.hintIssues).toEqual([
      { path: '$.runId', message: 'checkpoint belongs to "run-other"' },
    ])
  })

  it('一致的检查点只作定位提示，状态仍由事件重算', () => {
    const state = resume({ status: 'ok', checkpoint: storedCheckpoint('call-3') }, ['case-1'])

    expect(state.hint).toBe('checkpoint')
    expect(state.hintIssues).toEqual([])
    expect(state.recomputed.lastCallId).toBe('call-3')
  })
})

describe('检查点读取的其余拒绝路径', () => {
  it('合法 JSON 但不是对象时返回 invalid', async () => {
    await writeFile(checkpointFile, '[]', 'utf8')

    expect(readCheckpoint(checkpointFile, { runId: RUN_ID })).toEqual({
      status: 'invalid',
      issues: [{ path: '$', message: 'expected object' }],
    })
  })

  it('检查点时间早于最后可信事件时按过期回退', () => {
    const checkpoint = createCheckpoint({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'explore',
      at: FIXED_NOW - 1000,
      lastCallId: 'call-1',
      pairedCallIds: ['call-1'],
      pairedCaseIds: ['case-1'],
      pendingCallIds: [],
      failedCallIds: [],
      cancelledCallIds: [],
      pendingWriteCallIds: [],
    }).checkpoint

    const state = resumeFromEvents({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      phase: 'explore',
      at: FIXED_NOW,
      events: [
        started('call-1', 'changes.diff', 'case-1'),
        finished('call-1', 'changes.diff', 'case-1'),
      ],
      writeTools: [],
      checkpoint: { status: 'ok', checkpoint },
      verifiedCaseIds: ['case-1'],
    })

    expect(state.hint).toBe('recomputed')
    expect(state.hintIssues).toEqual([
      { path: '$.at', message: 'checkpoint is older than the last trusted event' },
    ])
    expect(state.unfinishedCaseIds).toEqual([])
  })
})

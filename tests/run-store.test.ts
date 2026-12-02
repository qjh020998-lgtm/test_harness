import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { pairCallEvents } from '../src/harness/event-log.js'
import { checkpointFromEvents, readCheckpoint, writeCheckpoint } from '../src/harness/checkpoint.js'
import { createOfflineRuntime } from '../src/harness/offline-runtime.js'
import { createRunStore, type RunStore } from '../src/harness/run-store.js'
import { createRunManifest, type RunManifest } from '../src/domain/run.js'
import type { RunContext } from '../src/domain/context.js'
import type {
  ToolCallEvent,
  ToolCallFinishedEvent,
  ToolCallStartedEvent,
} from '../src/domain/events.js'

const FIXED_NOW = Date.UTC(2026, 11, 2, 10, 15, 30)
const RUN_ID = 'run-20261202T101530Z-a1b2c3'
const SESSION_ID = 'session-20261202T101530Z-a1b2c3'

const PR = {
  baseRef: 'main',
  headRef: 'feature/invite',
  baseSha: '1'.repeat(40),
  headSha: '2'.repeat(40),
  mergeBase: '3'.repeat(40),
}

let workspace = ''
let runsRoot = ''
let store: RunStore

function manifest(): RunManifest {
  return createRunManifest({
    runId: RUN_ID,
    pr: PR,
    knowledgeVersion: '1.0.0',
    config: { model: 'test-model', budget: { toolCalls: 20, modelTurns: 8 } },
    tools: [
      { name: 'changes.diff', version: '1.0.0', phases: ['plan', 'explore', 'diagnose'] },
      { name: 'browser.click', version: '1.0.0', phases: ['explore', 'diagnose'] },
    ],
    startedAt: FIXED_NOW,
  }).manifest
}

function started(callId: string, tool: string, caseId?: string): ToolCallStartedEvent {
  return {
    type: 'tool.call.started',
    callId,
    tool,
    version: '1.0.0',
    runId: RUN_ID,
    sessionId: SESSION_ID,
    caseId,
    phase: 'plan',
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
    phase: 'plan',
    at: FIXED_NOW,
    status: 'ok',
    durationMs: 4,
  }
}

function readLines(content: string): string[] {
  return content.trimEnd().split('\n')
}

beforeEach(async () => {
  workspace = await mkdtemp(path.join(tmpdir(), 'stage1-run-store-'))
  runsRoot = path.join(workspace, 'runs')
  store = createRunStore({ runsRoot })
})

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true })
})

describe('run 目录与 manifest', () => {
  it('openRun 建立 run 目录、manifest.json 与空事件文件', async () => {
    const paths = store.openRun(manifest())

    expect(paths.runDir).toBe(path.join(runsRoot, RUN_ID))
    expect(store.paths(RUN_ID)).toEqual(paths)
    expect(await readdir(runsRoot)).toEqual([RUN_ID])
    expect((await readdir(paths.runDir)).sort()).toEqual([
      'candidates',
      'events.jsonl',
      'evidence',
      'manifest.json',
      'results',
      'sessions',
    ])
    expect(await readFile(paths.events, 'utf8')).toBe('')
  })

  it('重开已有 run 不会清空已写事件', () => {
    store.openRun(manifest())
    store.appendEvent(started('call-1', 'changes.diff', 'case-1'))

    store.openRun(manifest())

    expect(store.readEvents(RUN_ID).events).toHaveLength(1)
  })

  it('manifest 读回与写入相等', async () => {
    const paths = store.openRun(manifest())
    const written = JSON.parse(await readFile(paths.manifest, 'utf8')) as RunManifest

    expect(written).toEqual(manifest())
    expect(store.readManifest(RUN_ID)).toEqual({ status: 'ok', manifest: manifest() })
  })

  it('未打开的 run 读取为 missing，不抛错也不建目录', async () => {
    expect(store.readManifest('run-missing')).toEqual({ status: 'missing' })
    expect(store.readEvents('run-missing')).toEqual({ events: [], incompleteLine: false })
    expect(await readdir(workspace)).toEqual([])
  })

  it('manifest 字段不合法时返回 invalid 并指出路径', async () => {
    const paths = store.openRun(manifest())
    await writeFile(
      paths.manifest,
      JSON.stringify({ ...manifest(), runId: '' }),
      'utf8',
    )

    expect(store.readManifest(RUN_ID)).toEqual({
      status: 'invalid',
      issues: [{ path: '$.runId', message: 'must not be empty' }],
    })
  })

  it('manifest 不是合法 JSON 时返回 invalid 而不是抛错', async () => {
    const paths = store.openRun(manifest())
    await writeFile(paths.manifest, '{ "runId": ', 'utf8')

    expect(store.readManifest(RUN_ID)).toEqual({
      status: 'invalid',
      issues: [{ path: '$', message: 'manifest.json is not valid JSON' }],
    })
  })
})

describe('事件落盘与读回', () => {
  it('按写入顺序逐行追加，读回的事件与写入一致', async () => {
    const paths = store.openRun(manifest())
    const written: ToolCallEvent[] = [
      started('call-1', 'changes.diff', 'case-1'),
      finished('call-1', 'changes.diff', 'case-1'),
      started('call-2', 'browser.click', 'case-1'),
      finished('call-2', 'browser.click', 'case-1'),
    ]
    for (const event of written) {
      store.appendEvent(event)
    }

    expect(readLines(await readFile(paths.events, 'utf8'))).toHaveLength(4)
    expect(store.readEvents(RUN_ID)).toEqual({ events: written, incompleteLine: false })
  })

  it('读回事件与 pairCallEvents 的配对结果一致，含一次失败调用', async () => {
    store.openRun(manifest())
    const events: ToolCallEvent[] = [
      started('call-1', 'changes.diff', 'case-1'),
      finished('call-1', 'changes.diff', 'case-1'),
      started('call-2', 'browser.click', 'case-1'),
      {
        ...finished('call-2', 'browser.click', 'case-1'),
        status: 'error',
        errorCode: 'PHASE_NOT_ALLOWED',
      },
    ]
    for (const event of events) {
      store.appendEvent(event)
    }

    const pairing = pairCallEvents(store.readEvents(RUN_ID).events)
    expect(pairing.unpaired).toEqual([])
    expect(pairing.pairs.map((pair) => [pair.callId, pair.finished.status])).toEqual([
      ['call-1', 'ok'],
      ['call-2', 'error'],
    ])
  })

  it('事件里的 runId 与 sessionId 全部保留在 run 目录里', async () => {
    store.openRun(manifest())
    store.appendEvent(started('call-1', 'changes.diff', 'case-1'))

    const [line] = readLines(await readFile(store.paths(RUN_ID).events, 'utf8'))
    expect(JSON.parse(line ?? '')).toMatchObject({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-1',
      callId: 'call-1',
    })
  })
})

describe('离线执行与 run 目录串联', () => {
  it('外部 emit 收到 started / finished，事件与检查点同时落到 run 目录', async () => {
    const paths = store.openRun(manifest())
    const received: ToolCallEvent[] = []
    const runtime = createOfflineRuntime({
      files: { 'src/invite/audience.ts': 'export const audience = 1' },
      now: () => FIXED_NOW,
      nextCallId: () => 'call-1',
      emit: (event) => {
        received.push(event)
        store.appendEvent(event)
        writeCheckpoint(
          paths.checkpoint,
          checkpointFromEvents({
            runId: RUN_ID,
            sessionId: SESSION_ID,
            phase: 'plan',
            at: FIXED_NOW,
            events: received,
            writeTools: [],
          }).checkpoint,
        )
      },
    })

    const context: RunContext = {
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-1',
      phase: 'plan',
      capabilities: ['read:project'],
    }
    const result = await runtime.call(
      'memory.read-text',
      { path: 'src/invite/audience.ts' },
      context,
    )

    expect(result.status).toBe('ok')
    expect(received.map((event) => event.type)).toEqual([
      'tool.call.started',
      'tool.call.finished',
    ])
    expect(received.map((event) => event.callId)).toEqual([result.callId, result.callId])
    expect(runtime.events.events()).toEqual(received)
    expect(store.readEvents(RUN_ID)).toEqual({ events: received, incompleteLine: false })
    expect(readCheckpoint(paths.checkpoint)).toMatchObject({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-1',
      lastCallId: 'call-1',
      completedCaseIds: ['case-1'],
      pendingWriteCallIds: [],
    })
  })
})

const NL = String.fromCharCode(10)

function linesOf(lines: readonly string[]): string {
  return lines.map((line) => line + NL).join('')
}

describe('不完整的事件文件', () => {
  it('中间出现坏行时停在它之前并标记 incompleteLine', async () => {
    const paths = store.openRun(manifest())
    const first = started('call-1', 'changes.diff', 'case-1')
    await writeFile(
      paths.events,
      linesOf([
        JSON.stringify(first),
        '{"type":"tool.call.finished"',
        JSON.stringify(finished('call-2', 'changes.diff', 'case-1')),
      ]),
      'utf8',
    )

    expect(store.readEvents(RUN_ID)).toEqual({ events: [first], incompleteLine: true })
  })

  it('合法 JSON 但不是调用事件时同样按未完成处理', async () => {
    const paths = store.openRun(manifest())
    await writeFile(paths.events, linesOf(['{"note":"half written"}']), 'utf8')

    expect(store.readEvents(RUN_ID)).toEqual({ events: [], incompleteLine: true })
  })

  it('末行没有换行符时视为未写完，已写完的事件照常返回', async () => {
    const paths = store.openRun(manifest())
    const complete = finished('call-1', 'changes.diff', 'case-1')
    await writeFile(
      paths.events,
      JSON.stringify(complete) + NL + '{"type":"tool.call.started"',
      'utf8',
    )

    expect(store.readEvents(RUN_ID)).toEqual({ events: [complete], incompleteLine: true })
  })
})

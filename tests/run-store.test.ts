import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { pairCallEvents } from '../src/harness/event-log.js'
import { checkpointFromEvents, readCheckpoint, writeCheckpoint } from '../src/harness/checkpoint.js'
import { createOfflineRuntime } from '../src/harness/offline-runtime.js'
import {
  createRunStore,
  type OpenRunResult,
  type RunPaths,
  type RunStore,
} from '../src/harness/run-store.js'
import {
  createRunManifest,
  type RunManifest,
  type RunManifestInput,
} from '../src/domain/run.js'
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

function manifest(overrides: Partial<RunManifestInput> = {}): RunManifest {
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
    ...overrides,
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

/** 新开 run 并取路径；状态不是 created / reused 时直接失败。 */
function openRun(overrides: Partial<RunManifestInput> = {}): RunPaths {
  return pathsOf(store.openRun(manifest(overrides)))
}

/** 取新建或复用结果的路径；其他状态视为用例失败。 */
function pathsOf(result: OpenRunResult): RunPaths {
  if (result.status !== 'created' && result.status !== 'reused') {
    throw new Error(`openRun failed: ${result.status}`)
  }
  return result.paths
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
    const paths = openRun()

    expect(paths.runDir).toBe(path.join(runsRoot, RUN_ID))
    expect(openRun()).toEqual(paths)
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
    openRun()
    store.appendEvent(started('call-1', 'changes.diff', 'case-1'))

    openRun()

    expect(store.readEvents(RUN_ID).events).toHaveLength(1)
  })

  it('manifest 读回与写入相等', async () => {
    const paths = openRun()
    const written = JSON.parse(await readFile(paths.manifest, 'utf8')) as RunManifest

    expect(written).toEqual(manifest())
    expect(store.readManifest(RUN_ID)).toEqual({ status: 'ok', manifest: manifest() })
  })

  it('未打开的 run 读取为 missing，不抛错也不建目录', async () => {
    expect(store.readManifest('run-missing')).toEqual({ status: 'missing' })
    expect(store.readEvents('run-missing')).toEqual({
      status: 'ok',
      events: [],
      recoveredEvents: [],
      trustedPrefixCount: 0,
      damagedLines: [],
      outOfScopeEvents: [],
      incompleteLine: false,
    })
    expect(await readdir(workspace)).toEqual([])
  })

  it('manifest 字段不合法时返回 invalid 并指出路径', async () => {
    const paths = openRun()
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
    const paths = openRun()
    await writeFile(paths.manifest, '{ "runId": ', 'utf8')

    expect(store.readManifest(RUN_ID)).toEqual({
      status: 'invalid',
      issues: [{ path: '$', message: 'manifest.json is not valid JSON' }],
    })
  })
})

describe('事件落盘与读回', () => {
  it('按写入顺序逐行追加，读回的事件与写入一致', async () => {
    const paths = openRun()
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
    expect(store.readEvents(RUN_ID)).toEqual({
      status: 'ok',
      events: written,
      recoveredEvents: [],
      trustedPrefixCount: written.length,
      damagedLines: [],
      outOfScopeEvents: [],
      incompleteLine: false,
    })
  })

  it('读回事件与 pairCallEvents 的配对结果一致，含一次失败调用', async () => {
    openRun()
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
    openRun()
    store.appendEvent(started('call-1', 'changes.diff', 'case-1'))

    const [line] = readLines(await readFile(path.join(runsRoot, RUN_ID, 'events.jsonl'), 'utf8'))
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
    const paths = openRun()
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
    expect(store.readEvents(RUN_ID)).toEqual({
      status: 'ok',
      events: received,
      recoveredEvents: [],
      trustedPrefixCount: received.length,
      damagedLines: [],
      outOfScopeEvents: [],
      incompleteLine: false,
    })
    const checkpoint = readCheckpoint(paths.checkpoint, { runId: RUN_ID, sessionId: SESSION_ID })
    expect(checkpoint.status).toBe('ok')
    expect(checkpoint.status === 'ok' ? checkpoint.checkpoint : undefined).toMatchObject({
      runId: RUN_ID,
      sessionId: SESSION_ID,
      caseId: 'case-1',
      lastCallId: 'call-1',
      pairedCaseIds: ['case-1'],
      pendingWriteCallIds: [],
    })
  })
})

const NL = String.fromCharCode(10)

function linesOf(lines: readonly string[]): string {
  return lines.map((line) => line + NL).join('')
}

describe('不完整的事件文件', () => {
  it('中间出现坏行时保留坏行，其后的完整事件仍可读', async () => {
    const paths = openRun()
    const first = started('call-1', 'changes.diff', 'case-1')
    const second = finished('call-2', 'changes.diff', 'case-1')
    await writeFile(
      paths.events,
      linesOf([
        JSON.stringify(first),
        '{"type":"tool.call.finished"',
        JSON.stringify(second),
      ]),
      'utf8',
    )

    const read = store.readEvents(RUN_ID)
    expect(read.events).toEqual([first, second])
    expect(read.trustedPrefixCount).toBe(1)
    expect(read.damagedLines).toEqual([
      { file: 'events', line: 2, content: '{"type":"tool.call.finished"' },
    ])
    expect(read.incompleteLine).toBe(false)
    // 配对仍按 callId：call-1 缺结束、call-2 缺开始，都是未配对证据。
    expect(pairCallEvents(read.events).unpaired).toEqual(['call-1', 'call-2'])
  })

  it('合法 JSON 但不是调用事件时按坏行处理', async () => {
    const paths = openRun()
    await writeFile(paths.events, linesOf(['{"note":"half written"}']), 'utf8')

    const read = store.readEvents(RUN_ID)
    expect(read.events).toEqual([])
    expect(read.trustedPrefixCount).toBe(0)
    expect(read.damagedLines).toEqual([
      { file: 'events', line: 1, content: '{"note":"half written"}' },
    ])
    expect(read.incompleteLine).toBe(true)
  })

  it('末行没有换行符时视为未写完，已写完的事件照常返回', async () => {
    const paths = openRun()
    const complete = finished('call-1', 'changes.diff', 'case-1')
    await writeFile(
      paths.events,
      JSON.stringify(complete) + NL + '{"type":"tool.call.started"',
      'utf8',
    )

    const read = store.readEvents(RUN_ID)
    expect(read.events).toEqual([complete])
    expect(read.trustedPrefixCount).toBe(1)
    expect(read.damagedLines).toEqual([
      { file: 'events', line: 2, content: '{"type":"tool.call.started"' },
    ])
    expect(read.incompleteLine).toBe(true)
  })
})

describe('已有 manifest 冻结，拒绝漂移写入', () => {
  it('相同输入重开返回 reused，不重写 manifest，保留旧事件', async () => {
    const first = store.openRun(manifest())
    expect(first.status).toBe('created')
    const firstPaths = pathsOf(first)
    const before = await readFile(firstPaths.manifest, 'utf8')
    store.appendEvent(started('call-1', 'changes.diff', 'case-1'))

    const reopened = store.openRun(manifest())

    expect(reopened.status).toBe('reused')
    expect(pathsOf(reopened)).toEqual(firstPaths)
    expect(await readFile(firstPaths.manifest, 'utf8')).toBe(before)
    expect(store.readManifest(RUN_ID)).toEqual({ status: 'ok', manifest: manifest() })
    expect(store.readEvents(RUN_ID).events).toHaveLength(1)
  })

  it('知识版本、SHA 或配置摘要漂移时返回差异字段并保留已落盘 manifest', async () => {
    const first = store.openRun(manifest())
    const firstPaths = pathsOf(first)
    const before = await readFile(firstPaths.manifest, 'utf8')
    store.appendEvent(started('call-1', 'changes.diff', 'case-1'))

    const knowledge = store.openRun(manifest({ knowledgeVersion: '2.0.0' }))
    expect(knowledge.status).toBe('input-changed')
    expect(knowledge.status === 'input-changed' ? knowledge.differences : []).toEqual([
      { field: 'knowledgeVersion', recorded: '1.0.0', current: '2.0.0' },
    ])

    const sha = store.openRun(manifest({ pr: { ...PR, mergeBase: '9'.repeat(40) } }))
    expect(sha.status === 'input-changed' ? sha.differences : []).toEqual([
      { field: 'mergeBase', recorded: PR.mergeBase, current: '9'.repeat(40) },
    ])

    const config = store.openRun(manifest({ config: { model: 'other-model' } }))
    expect(config.status === 'input-changed' ? config.differences.map((d) => d.field) : []).toEqual([
      'configDigest',
    ])

    expect(await readFile(firstPaths.manifest, 'utf8')).toBe(before)
    expect(store.readManifest(RUN_ID)).toEqual({ status: 'ok', manifest: manifest() })
    expect(store.readEvents(RUN_ID).events).toHaveLength(1)
  })

  it('已落盘 manifest 损坏时拒绝覆盖并返回 issues', async () => {
    const first = store.openRun(manifest())
    const firstPaths = pathsOf(first)
    await writeFile(firstPaths.manifest, '{ "runId": ', 'utf8')

    const reopened = store.openRun(manifest())

    expect(reopened.status).toBe('invalid-manifest')
    expect(reopened.status === 'invalid-manifest' ? reopened.source : '').toBe('recorded')
    expect(await readFile(firstPaths.manifest, 'utf8')).toBe('{ "runId": ')
  })

  it('候选 manifest 结构不合法时不建 run 目录', async () => {
    const result = store.openRun(manifest({ runId: '' }))

    expect(result.status).toBe('invalid-run-id')
    expect(await readdir(workspace)).toEqual([])
  })

  it('run 目录存在但 manifest 缺失时按新建处理并保留已有事件', async () => {
    const runDir = path.join(runsRoot, RUN_ID)
    await mkdir(runDir, { recursive: true })
    await writeFile(path.join(runDir, 'events.jsonl'), `${JSON.stringify(started('call-1', 'changes.diff'))}\n`, 'utf8')

    const result = store.openRun(manifest())

    expect(result.status).toBe('created')
    expect(store.readManifest(RUN_ID)).toEqual({ status: 'ok', manifest: manifest() })
    expect(store.readEvents(RUN_ID).events).toHaveLength(1)
  })
})

describe('runId 与目录范围校验', () => {
  const REJECTED = ['../x', 'a/b', 'a\b', '', '..', '.', '.hidden', 'run 1']

  it('读取入口拒绝越界 runId，返回 invalid-run-id 且不建目录', async () => {
    for (const runId of REJECTED) {
      expect(store.readManifest(runId).status).toBe('invalid-run-id')
      expect(store.readEvents(runId).status).toBe('invalid-run-id')
    }

    expect(await readdir(workspace)).toEqual([])
  })

  it('打开与追加入口同样拒绝越界 runId，且不拼出 runs 之外的路径', async () => {
    for (const runId of REJECTED) {
      const opened = store.openRun(manifest({ runId }))
      expect(['invalid-run-id', 'invalid-manifest']).toContain(opened.status)
    }
    expect(store.openRun(manifest({ runId: '../escape' })).status).toBe('invalid-run-id')
    expect(store.appendEvent({ ...started('call-1', 'changes.diff'), runId: '../escape' }).status).toBe(
      'invalid-run-id',
    )

    expect(await readdir(workspace)).toEqual([])
    expect(await readdir(path.dirname(workspace))).not.toContain('escape')
  })

  it('appendEvent 在 manifest 缺失时拒绝，不创建孤立 run 目录', async () => {
    const result = store.appendEvent(started('call-1', 'changes.diff'))

    expect(result.status).toBe('manifest-missing')
    expect(await readdir(workspace)).toEqual([])
  })
})

describe('坏尾、坏行与事件作用域', () => {
  it('坏尾原样保留，之后的查证事件独立落盘并可读', async () => {
    const paths = openRun()
    store.appendEvent(started('call-1', 'changes.diff', 'case-1'))
    const tornLine = '{"type":"tool.call.started","callId":"call-2"'
    await appendFile(paths.events, tornLine, 'utf8')
    const torn = await readFile(paths.events, 'utf8')

    const appended = store.appendEvent(started('call-2', 'browser.snapshot', 'case-1'))
    expect(appended.status).toBe('appended')
    expect(appended.status === 'appended' ? appended.file : '').toBe('recovered-events')
    expect(await readFile(paths.events, 'utf8')).toBe(torn)

    const read = store.readEvents(RUN_ID)
    expect(read.status).toBe('ok')
    expect(read.events.map((event) => event.callId)).toEqual(['call-1', 'call-2'])
    expect(read.recoveredEvents.map((event) => event.callId)).toEqual(['call-2'])
    expect(read.trustedPrefixCount).toBe(1)
    expect(read.incompleteLine).toBe(true)
    expect(read.damagedLines).toEqual([{ file: 'events', line: 2, content: tornLine }])
    expect(read.outOfScopeEvents).toEqual([])
  })

  it('中间坏行不挡住其后的有效事件，坏行原文保留', async () => {
    const paths = openRun()
    const first = started('call-1', 'changes.diff', 'case-1')
    await writeFile(
      paths.events,
      linesOf([
        JSON.stringify(first),
        '{"note":"half written"}',
        JSON.stringify(started('call-2', 'changes.diff', 'case-1')),
      ]),
      'utf8',
    )

    const read = store.readEvents(RUN_ID)
    expect(read.events.map((event) => event.callId)).toEqual(['call-1', 'call-2'])
    expect(read.trustedPrefixCount).toBe(1)
    expect(read.damagedLines).toEqual([
      { file: 'events', line: 2, content: '{"note":"half written"}' },
    ])
    expect(read.incompleteLine).toBe(false)
    expect(read.recoveredEvents).toEqual([])
  })

  it('runId 不一致的事件不作本 run 可信记录，单独列出', async () => {
    const paths = openRun()
    const foreign = { ...started('call-9', 'changes.diff', 'case-9'), runId: 'run-other' }
    await writeFile(
      paths.events,
      linesOf([JSON.stringify(started('call-1', 'changes.diff', 'case-1')), JSON.stringify(foreign)]),
      'utf8',
    )

    const read = store.readEvents(RUN_ID)
    expect(read.status).toBe('ok')
    expect(read.events.map((event) => event.callId)).toEqual(['call-1'])
    expect(read.outOfScopeEvents).toEqual([{ file: 'events', line: 2, event: foreign }])
    expect(read.damagedLines).toEqual([])
    expect(read.incompleteLine).toBe(false)
  })

  it('恢复文件里的坏行同样保留，并标出来源文件', async () => {
    const paths = openRun()
    await appendFile(paths.events, '{"type":', 'utf8')
    const appended = store.appendEvent(started('call-2', 'browser.snapshot'))
    const recovered = appended.status === 'appended' ? appended.paths.recoveredEvents : ''
    await appendFile(recovered, '{oops', 'utf8')

    const read = store.readEvents(RUN_ID)
    expect(read.recoveredEvents.map((event) => event.callId)).toEqual(['call-2'])
    expect(read.damagedLines).toEqual([
      { file: 'events', line: 1, content: '{"type":' },
      { file: 'recovered-events', line: 2, content: '{oops' },
    ])
    expect(read.incompleteLine).toBe(true)
  })

  it('恢复文件末尾也不完整时拒绝继续追加', async () => {
    const paths = openRun()
    await appendFile(paths.events, '{"type":', 'utf8')
    const first = store.appendEvent(started('call-2', 'browser.snapshot'))
    const recovered = first.status === 'appended' ? first.paths.recoveredEvents : ''
    await appendFile(recovered, '{"type":', 'utf8')

    expect(store.appendEvent(started('call-3', 'browser.snapshot')).status).toBe('damaged-tail')
  })

  it('manifest 损坏时拒绝追加事件', async () => {
    const paths = openRun()
    await writeFile(paths.manifest, '{ "runId": ', 'utf8')

    const result = store.appendEvent(started('call-1', 'changes.diff'))

    expect(result.status).toBe('manifest-invalid')
    expect(await readFile(paths.events, 'utf8')).toBe('')
  })
})

describe('manifest 读取的其余拒绝路径', () => {
  it('manifest 是合法 JSON 但不是对象时返回 invalid', async () => {
    const paths = openRun()
    await writeFile(paths.manifest, '[]', 'utf8')

    expect(store.readManifest(RUN_ID)).toEqual({
      status: 'invalid',
      issues: [{ path: '$', message: 'expected object' }],
    })
    expect(store.openRun(manifest()).status).toBe('invalid-manifest')
  })

  it('候选 manifest 字段不合法时拒绝且不建目录', async () => {
    const result = store.openRun(manifest({ knowledgeVersion: '' }))

    expect(result.status).toBe('invalid-manifest')
    expect(result.status === 'invalid-manifest' ? result.source : '').toBe('candidate')
    expect(result.status === 'invalid-manifest' ? result.issues : []).toEqual([
      { path: '$.knowledgeVersion', message: 'must not be empty' },
    ])
    expect(await readdir(workspace)).toEqual([])
  })
})

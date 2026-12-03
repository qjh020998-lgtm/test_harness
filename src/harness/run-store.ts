import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { ToolCallEvent } from '../domain/events.js'
import {
  compareManifestInputs,
  manifestIssues,
  runIdIssue,
  type ManifestDifference,
  type RunIdIssue,
  type RunManifest,
} from '../domain/run.js'
import type { SchemaIssue } from '../domain/schema.js'

/**
 * run 目录的打开、写入与读回。
 *
 * 只做 `node:fs` 的顺序写，不引入队列、缓存或 schema 库：事件按调用顺序
 * 同步追加，落盘顺序与 emit 顺序一致；校验复用 `domain/schema.ts`。
 *
 * 已有 `manifest.json` 只读不写：同一输入复用，漂移返回差异字段由调用方
 * 新开 run。所有接受 runId 的入口先做范围校验，不拼出 `runs/` 之外的路径。
 * 事件读取区分可信事件、坏行与越界事件；坏尾之后的查证事件写到独立文件。
 */
export interface RunStoreOptions {
  /** 产物根目录，通常是 `<项目工作区>/runs`。 */
  readonly runsRoot: string
}

/** 单个 run 的目录与文件位置。 */
export interface RunPaths {
  readonly runDir: string
  readonly manifest: string
  readonly events: string
  readonly checkpoint: string
  readonly recoveredEvents: string
  readonly sessions: string
  readonly evidence: string
  readonly candidates: string
  readonly results: string
}

/** 事件文件来源：主日志或坏尾之后另存的查证日志。 */
export type EventFile = 'events' | 'recovered-events'

/** 一行无法解析或不是调用事件时保留的原文，读取不改写文件。 */
export interface DamagedEventLine {
  readonly file: EventFile
  /** 文件内行号，从 1 开始。 */
  readonly line: number
  readonly content: string
}

/** 形状有效但 runId 不符的事件：不作本 run 的可信记录，单独列出。 */
export interface OutOfScopeEvent {
  readonly file: EventFile
  readonly line: number
  readonly event: ToolCallEvent
}

/**
 * 读回事件的结果：可信事件、可信前缀长度与损坏标记分开给出。
 *
 * `events` 只含有效且 runId 匹配的事件（先主日志、后恢复日志）；
 * `trustedPrefixCount` 是主日志里第一个坏行之前的事件条数。坏行原文保留在
 * `damagedLines`，恢复日志里的查证事件单列，都不会被前面的坏行挡住。
 */
export interface EventReadResult {
  readonly status: 'ok' | 'invalid-run-id'
  readonly issue?: RunIdIssue
  readonly events: readonly ToolCallEvent[]
  readonly recoveredEvents: readonly ToolCallEvent[]
  readonly trustedPrefixCount: number
  readonly damagedLines: readonly DamagedEventLine[]
  readonly outOfScopeEvents: readonly OutOfScopeEvent[]
  readonly incompleteLine: boolean
}

/** 读回 manifest 的结果：缺失、结构不合法与正常三种状态。 */
export type RunManifestReadResult =
  | { readonly status: 'ok'; readonly manifest: RunManifest }
  | { readonly status: 'missing' }
  | { readonly status: 'invalid'; readonly issues: readonly SchemaIssue[] }
  | { readonly status: 'invalid-run-id'; readonly runId: string; readonly issue: RunIdIssue }

/** 打开 run 的结果：新建、复用、输入漂移与拒绝四种明确结果。 */
export type OpenRunResult =
  | { readonly status: 'created'; readonly paths: RunPaths; readonly manifest: RunManifest }
  | { readonly status: 'reused'; readonly paths: RunPaths; readonly manifest: RunManifest }
  | {
      readonly status: 'input-changed'
      readonly paths: RunPaths
      readonly manifest: RunManifest
      readonly differences: readonly ManifestDifference[]
    }
  | {
      readonly status: 'invalid-manifest'
      readonly source: 'candidate' | 'recorded'
      readonly paths: RunPaths
      readonly issues: readonly SchemaIssue[]
    }
  | { readonly status: 'invalid-run-id'; readonly runId: string; readonly issue: RunIdIssue }

/** 追加事件的结果；拒绝时不写盘，也不创建目录。 */
export type AppendEventResult =
  | {
      readonly status: 'appended'
      readonly file: EventFile
      readonly paths: RunPaths
    }
  | { readonly status: 'damaged-tail'; readonly file: EventFile }
  | { readonly status: 'manifest-missing'; readonly runId: string }
  | { readonly status: 'manifest-invalid'; readonly issues: readonly SchemaIssue[] }
  | { readonly status: 'invalid-run-id'; readonly runId: string; readonly issue: RunIdIssue }

export interface RunStore {
  /** 建立或打开 run：已有 manifest 只读核对，不覆盖。 */
  openRun(manifest: RunManifest): OpenRunResult
  /** 追加一条事件；坏尾之后转到独立的恢复日志。 */
  appendEvent(event: ToolCallEvent): AppendEventResult
  readEvents(runId: string): EventReadResult
  readManifest(runId: string): RunManifestReadResult
}

/** run 目录里固定存在的子目录；证据、候选与结果沿用已有布局。 */
const RUN_SUBDIRECTORIES = ['sessions', 'evidence', 'candidates', 'results'] as const

const NL = String.fromCharCode(10)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isToolCallEvent(value: unknown): value is ToolCallEvent {
  return (
    isRecord(value) &&
    (value.type === 'tool.call.started' || value.type === 'tool.call.finished') &&
    typeof value.callId === 'string' &&
    typeof value.tool === 'string' &&
    typeof value.runId === 'string'
  )
}

function parseEventLine(line: string): ToolCallEvent | undefined {
  try {
    const parsed: unknown = JSON.parse(line)
    return isToolCallEvent(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** 只按 runsRoot + runId 拼路径；调用前必须已通过 `runIdIssue`。 */
function runPaths(runsRoot: string, runId: string): RunPaths {
  const runDir = path.join(runsRoot, runId)
  return {
    runDir,
    manifest: path.join(runDir, 'manifest.json'),
    events: path.join(runDir, 'events.jsonl'),
    checkpoint: path.join(runDir, 'checkpoint.json'),
    recoveredEvents: path.join(runDir, 'events.recovered.jsonl'),
    sessions: path.join(runDir, 'sessions'),
    evidence: path.join(runDir, 'evidence'),
    candidates: path.join(runDir, 'candidates'),
    results: path.join(runDir, 'results'),
  }
}

function readIfExists(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch (cause) {
    if (isRecord(cause) && cause.code === 'ENOENT') return undefined
    throw cause
  }
}

function parseManifest(content: string): RunManifestReadResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return {
      status: 'invalid',
      issues: [{ path: '$', message: 'manifest.json is not valid JSON' }],
    }
  }

  if (!isRecord(parsed)) {
    return { status: 'invalid', issues: [{ path: '$', message: 'expected object' }] }
  }

  const manifest = parsed as unknown as RunManifest
  const issues = manifestIssues(manifest)
  if (issues.length > 0) {
    return { status: 'invalid', issues }
  }
  return { status: 'ok', manifest }
}

function ensureLayout(paths: RunPaths): void {
  mkdirSync(paths.runDir, { recursive: true })
  for (const directory of RUN_SUBDIRECTORIES) {
    mkdirSync(path.join(paths.runDir, directory), { recursive: true })
  }
  if (!existsSync(paths.events)) {
    writeFileSync(paths.events, '', 'utf8')
  }
}

interface ScanResult {
  readonly events: ToolCallEvent[]
  readonly outOfScope: OutOfScopeEvent[]
  readonly damaged: DamagedEventLine[]
  readonly trustedPrefixCount: number
  readonly incompleteLine: boolean
}

/**
 * 逐行扫描一个事件文件。坏行只记录原样，不抛错也不改写；
 * runId 不符的事件被剔除并单独列出，不混入可信事件。
 */
function scanEvents(content: string | undefined, file: EventFile, runId: string): ScanResult {
  const result = {
    events: [] as ToolCallEvent[],
    outOfScope: [] as OutOfScopeEvent[],
    damaged: [] as DamagedEventLine[],
    trustedPrefixCount: 0,
    incompleteLine: false,
  }
  if (content === undefined || content === '') {
    return result
  }

  const lines = content.split(NL)
  const endsWithNewline = content.endsWith(NL)
  // 结尾换行会留下一个空串；没有结尾换行时，末项才是未写完的一行。
  const lastRecordIndex = endsWithNewline ? lines.length - 2 : lines.length - 1

  for (const [index, line] of lines.entries()) {
    if (endsWithNewline && index === lines.length - 1) break
    const lineNumber = index + 1
    const torn = index === lastRecordIndex && !endsWithNewline
    const event = torn || line === '' ? undefined : parseEventLine(line)
    if (event === undefined) {
      result.damaged.push({ file, line: lineNumber, content: line })
      continue
    }
    if (event.runId !== runId) {
      result.outOfScope.push({ file, line: lineNumber, event })
      continue
    }
    result.events.push(event)
    // 第一个坏行之前的有效事件数即可信前缀长度。
    if (result.damaged.length === 0) {
      result.trustedPrefixCount = result.events.length
    }
  }

  result.incompleteLine = result.damaged.some((line) => line.line === lastRecordIndex + 1)
  return result
}

export function createRunStore(options: RunStoreOptions): RunStore {
  const { runsRoot } = options

  function readManifest(runId: string): RunManifestReadResult {
    const issue = runIdIssue(runId)
    if (issue) {
      return { status: 'invalid-run-id', runId: String(runId), issue }
    }
    const content = readIfExists(runPaths(runsRoot, runId).manifest)
    if (content === undefined) {
      return { status: 'missing' }
    }
    return parseManifest(content)
  }

  function readEvents(runId: string): EventReadResult {
    const issue = runIdIssue(runId)
    if (issue) {
      return {
        status: 'invalid-run-id',
        issue,
        events: [],
        recoveredEvents: [],
        trustedPrefixCount: 0,
        damagedLines: [],
        outOfScopeEvents: [],
        incompleteLine: false,
      }
    }

    const paths = runPaths(runsRoot, runId)
    const main = scanEvents(readIfExists(paths.events), 'events', runId)
    const recovered = scanEvents(readIfExists(paths.recoveredEvents), 'recovered-events', runId)
    return {
      status: 'ok',
      // 主日志在前、恢复日志在后，各自保持文件顺序。
      events: [...main.events, ...recovered.events],
      recoveredEvents: recovered.events,
      trustedPrefixCount: main.trustedPrefixCount,
      damagedLines: [...main.damaged, ...recovered.damaged],
      outOfScopeEvents: [...main.outOfScope, ...recovered.outOfScope],
      incompleteLine: main.incompleteLine || recovered.incompleteLine,
    }
  }

  return {
    openRun(manifest: RunManifest): OpenRunResult {
      const runId: unknown = isRecord(manifest) ? manifest.runId : undefined
      const idIssue = runIdIssue(runId)
      if (idIssue) {
        return { status: 'invalid-run-id', runId: String(runId ?? ''), issue: idIssue }
      }

      const paths = runPaths(runsRoot, String(runId))
      const recorded = readManifest(String(runId))
      if (recorded.status === 'invalid') {
        return { status: 'invalid-manifest', source: 'recorded', paths, issues: recorded.issues }
      }

      const candidateIssues = manifestIssues(manifest)
      if (candidateIssues.length > 0) {
        return {
          status: 'invalid-manifest',
          source: 'candidate',
          paths,
          issues: candidateIssues,
        }
      }

      if (recorded.status === 'ok') {
        const differences = compareManifestInputs(recorded.manifest, manifest)
        if (differences.length > 0) {
          return { status: 'input-changed', paths, manifest: recorded.manifest, differences }
        }
        // 同一输入：只补建缺失的目录与空事件文件，manifest 不重写。
        ensureLayout(paths)
        return { status: 'reused', paths, manifest: recorded.manifest }
      }

      ensureLayout(paths)
      writeFileSync(paths.manifest, `${JSON.stringify(manifest, null, 2)}${NL}`, 'utf8')
      return { status: 'created', paths, manifest }
    },

    appendEvent(event: ToolCallEvent): AppendEventResult {
      const runId: unknown = isRecord(event) ? event.runId : undefined
      const issue = runIdIssue(runId)
      if (issue) {
        return { status: 'invalid-run-id', runId: String(runId ?? ''), issue }
      }

      const recorded = readManifest(String(runId))
      if (recorded.status === 'missing') {
        return { status: 'manifest-missing', runId: String(runId) }
      }
      if (recorded.status === 'invalid') {
        return { status: 'manifest-invalid', issues: recorded.issues }
      }
      if (recorded.status === 'invalid-run-id') {
        return { status: 'invalid-run-id', runId: recorded.runId, issue: recorded.issue }
      }

      const paths = runPaths(runsRoot, String(runId))
      const main = readIfExists(paths.events) ?? ''
      // 主日志末尾没有换行说明上次追加中断：不改写它，新的查证事件另存。
      const file: EventFile = main === '' || main.endsWith(NL) ? 'events' : 'recovered-events'
      const target = file === 'events' ? paths.events : paths.recoveredEvents
      const existing = file === 'events' ? main : readIfExists(target) ?? ''
      // 目标文件末尾也缺换行时，再追加会粘在坏行后面；只报告，不改写已有内容。
      if (existing !== '' && !existing.endsWith(NL)) {
        return { status: 'damaged-tail', file }
      }
      appendFileSync(target, `${JSON.stringify(event)}${NL}`, 'utf8')
      return { status: 'appended', file, paths }
    },

    readEvents,
    readManifest,
  }
}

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
  readonly sessions: string
  readonly evidence: string
  readonly candidates: string
  readonly results: string
}

/** 读回事件的结果：末行不完整时标记出来，已写完的事件照常返回。 */
export interface EventReadResult {
  readonly status: 'ok' | 'invalid-run-id'
  readonly issue?: RunIdIssue
  readonly events: readonly ToolCallEvent[]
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
  | { readonly status: 'appended'; readonly paths: RunPaths }
  | { readonly status: 'manifest-missing'; readonly runId: string }
  | { readonly status: 'manifest-invalid'; readonly issues: readonly SchemaIssue[] }
  | { readonly status: 'invalid-run-id'; readonly runId: string; readonly issue: RunIdIssue }

export interface RunStore {
  /** 建立或打开 run：已有 manifest 只读核对，不覆盖。 */
  openRun(manifest: RunManifest): OpenRunResult
  appendEvent(event: ToolCallEvent): AppendEventResult
  readEvents(runId: string): EventReadResult
  readManifest(runId: string): RunManifestReadResult
}

/** run 目录里固定存在的子目录；证据、候选与结果沿用已有布局。 */
const RUN_SUBDIRECTORIES = ['sessions', 'evidence', 'candidates', 'results'] as const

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
      return { status: 'invalid-run-id', issue, events: [], incompleteLine: false }
    }
    const content = readIfExists(runPaths(runsRoot, runId).events)
    if (content === undefined) {
      return { status: 'ok', events: [], incompleteLine: false }
    }

    const events: ToolCallEvent[] = []
    const lines = content.split('\n')
    for (const [index, line] of lines.entries()) {
      if (line === '') continue
      // 完整事件总以换行结束；末行没有换行说明这次追加没写完。
      if (index === lines.length - 1) {
        return { status: 'ok', events, incompleteLine: true }
      }
      const event = parseEventLine(line)
      if (event === undefined) {
        // 坏行只可能来自中断的追加，它之后的内容一律不信任。
        return { status: 'ok', events, incompleteLine: true }
      }
      events.push(event)
    }
    return { status: 'ok', events, incompleteLine: false }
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
          return {
            status: 'input-changed',
            paths,
            manifest: recorded.manifest,
            differences,
          }
        }
        // 同一输入：只补建缺失的目录与空事件文件，manifest 不重写。
        ensureLayout(paths)
        return { status: 'reused', paths, manifest: recorded.manifest }
      }

      ensureLayout(paths)
      writeFileSync(paths.manifest, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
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
      appendFileSync(paths.events, `${JSON.stringify(event)}\n`, 'utf8')
      return { status: 'appended', paths }
    },

    readEvents,
    readManifest,
  }
}

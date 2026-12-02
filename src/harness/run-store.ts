import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { ToolCallEvent } from '../domain/events.js'
import type { RunManifest } from '../domain/run.js'
import { manifestIssues } from '../domain/run.js'
import type { SchemaIssue } from '../domain/schema.js'

/**
 * run 目录的打开、写入与读回。
 *
 * 只做 `node:fs` 的顺序写，不引入队列、缓存或 schema 库：事件按调用顺序
 * 同步追加，落盘顺序与 emit 顺序一致；校验复用 `domain/schema.ts`。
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
  readonly events: readonly ToolCallEvent[]
  readonly incompleteLine: boolean
}

/** 读回 manifest 的结果：缺失、结构不合法与正常三种状态。 */
export type RunManifestReadResult =
  | { readonly status: 'ok'; readonly manifest: RunManifest }
  | { readonly status: 'missing' }
  | { readonly status: 'invalid'; readonly issues: readonly SchemaIssue[] }

export interface RunStore {
  paths(runId: string): RunPaths
  /** 建立 run 目录与空事件文件，并写入 manifest。 */
  openRun(manifest: RunManifest): RunPaths
  appendEvent(event: ToolCallEvent): void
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

export function createRunStore(options: RunStoreOptions): RunStore {
  function paths(runId: string): RunPaths {
    const runDir = path.join(options.runsRoot, runId)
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

  return {
    paths,

    openRun(manifest: RunManifest): RunPaths {
      const runPaths = paths(manifest.runId)
      mkdirSync(runPaths.runDir, { recursive: true })
      for (const directory of RUN_SUBDIRECTORIES) {
        mkdirSync(path.join(runPaths.runDir, directory), { recursive: true })
      }
      writeFileSync(runPaths.manifest, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
      // 重开已有 run 时保留已写事件，只补建缺失的事件文件。
      if (!existsSync(runPaths.events)) {
        writeFileSync(runPaths.events, '', 'utf8')
      }
      return runPaths
    },

    appendEvent(event: ToolCallEvent): void {
      appendFileSync(paths(event.runId).events, `${JSON.stringify(event)}\n`, 'utf8')
    },

    readEvents(runId: string): EventReadResult {
      const content = readIfExists(paths(runId).events)
      if (content === undefined) {
        return { events: [], incompleteLine: false }
      }

      const events: ToolCallEvent[] = []
      const lines = content.split('\n')
      for (const [index, line] of lines.entries()) {
        if (line === '') continue
        // 完整事件总以换行结束；末行没有换行说明这次追加没写完。
        if (index === lines.length - 1) {
          return { events, incompleteLine: true }
        }
        const event = parseEventLine(line)
        if (event === undefined) {
          // 坏行只可能来自中断的追加，它之后的内容一律不信任。
          return { events, incompleteLine: true }
        }
        events.push(event)
      }
      return { events, incompleteLine: false }
    },

    readManifest(runId: string): RunManifestReadResult {
      const content = readIfExists(paths(runId).manifest)
      if (content === undefined) {
        return { status: 'missing' }
      }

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
    },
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

import { createHash } from 'node:crypto'

import { validate, type Schema, type SchemaIssue } from './schema.js'
import { TOOL_PHASES, type ToolPhase } from './tool.js'

/**
 * 一次 run 的标识与输入版本。
 *
 * 标识由可读前缀、UTC 时间与短随机组成；时钟与随机源作为参数注入，
 * 测试固定两者即可复现同一 id。manifest 记录本次输入的代码、规则与配置版本，
 * 落盘与目录由 harness 的 run store 负责，这里只做纯函数，便于单测与复用。
 */

/** 生成标识时可注入的时钟与随机源；省略时用系统实现。 */
export interface IdSource {
  readonly now?: () => number
  readonly random?: () => string
}

const SHORT_RANDOM_LENGTH = 6

function compactUtc(milliseconds: number): string {
  const iso = new Date(milliseconds).toISOString()
  const date = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}`
  const time = `${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`
  return `${date}T${time}Z`
}

function shortRandom(random: () => string): string {
  const cleaned = random()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, SHORT_RANDOM_LENGTH)
  return cleaned.padEnd(SHORT_RANDOM_LENGTH, '0')
}

function defaultRandom(): string {
  return Math.random().toString(36).slice(2)
}

function scopedId(prefix: string, source: IdSource): string {
  const now = source.now ?? Date.now
  const random = source.random ?? defaultRandom
  return `${prefix}-${compactUtc(now())}-${shortRandom(random)}`
}

/** 生成 run 标识，例如 `run-20261202T101530Z-a1b2c3`。 */
export function newRunId(source: IdSource = {}): string {
  return scopedId('run', source)
}

/** 生成会话标识，例如 `session-20261202T101530Z-a1b2c3`。 */
export function newSessionId(source: IdSource = {}): string {
  return scopedId('session', source)
}

/** 生成用例标识，例如 `case-20261202T101530Z-a1b2c3`；可用作运行时临时用例 id。 */
export function newCaseId(source: IdSource = {}): string {
  return scopedId('case', source)
}

/** runId 不合法的原因；`code` 供调用方分支，`message` 供直接展示。 */
export interface RunIdIssue {
  readonly code: 'not-a-string' | 'empty' | 'path-separator' | 'relative-path' | 'not-a-name'
  readonly message: string
}

const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * 校验 runId 能否作为 `runs/` 下的单一目录名。
 *
 * 合法的 id 必须是单段名字：不含路径分隔符、不是 `.`/`..`、不以点开头，
 * 因此拼出来的路径不会落到 runs 之外。所有接受 runId 的入口共用这一判定。
 */
export function runIdIssue(runId: unknown): RunIdIssue | undefined {
  if (typeof runId !== 'string') {
    return { code: 'not-a-string', message: 'runId must be a string' }
  }
  if (runId.trim() === '') {
    return { code: 'empty', message: 'runId must not be empty' }
  }
  if (runId.includes('/') || runId.includes('\\')) {
    return { code: 'path-separator', message: 'runId must be a single path segment' }
  }
  if (runId === '.' || runId === '..') {
    return { code: 'relative-path', message: 'runId must not be a relative path reference' }
  }
  if (!RUN_ID_PATTERN.test(runId)) {
    return { code: 'not-a-name', message: 'runId must match [A-Za-z0-9][A-Za-z0-9._-]*' }
  }
  return undefined
}

/** manifest 的落盘版本号；字段变化时递增，旧 manifest 不静默复用。 */
export const RUN_MANIFEST_VERSION = '1'

/** run 对应的 PR 标识与三个提交点。 */
export interface RunManifestPr {
  readonly baseRef: string
  readonly headRef: string
  readonly baseSha: string
  readonly headSha: string
  readonly mergeBase: string
}

/** 登记进 manifest 的工具名与版本，用于核对本次 run 的执行契约。 */
export interface RunManifestTool {
  readonly name: string
  readonly version: string
}

/** run 目录里 `manifest.json` 的内容：输入版本 + 本次执行契约。 */
export interface RunManifest {
  readonly version: string
  readonly runId: string
  readonly pr: RunManifestPr
  readonly knowledgeVersion: string
  readonly configDigest: string
  readonly tools: readonly RunManifestTool[]
  readonly phases: readonly ToolPhase[]
  readonly startedAt: number
}

/** 建 manifest 的输入：配置只用来算摘要，不整份落盘。 */
export interface RunManifestInput {
  readonly runId: string
  readonly pr: RunManifestPr
  readonly knowledgeVersion: string
  readonly config: Readonly<Record<string, unknown>>
  readonly tools: readonly {
    readonly name: string
    readonly version: string
    readonly phases: readonly ToolPhase[]
  }[]
  readonly startedAt: number
}

const RUN_MANIFEST_SCHEMA: Schema = {
  type: 'object',
  properties: {
    version: { type: 'string', enum: [RUN_MANIFEST_VERSION] },
    runId: { type: 'string' },
    pr: {
      type: 'object',
      properties: {
        baseRef: { type: 'string' },
        headRef: { type: 'string' },
        baseSha: { type: 'string' },
        headSha: { type: 'string' },
        mergeBase: { type: 'string' },
      },
      required: ['baseRef', 'headRef', 'baseSha', 'headSha', 'mergeBase'],
    },
    knowledgeVersion: { type: 'string' },
    configDigest: { type: 'string' },
    tools: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          version: { type: 'string' },
        },
        required: ['name', 'version'],
      },
    },
    phases: { type: 'array', items: { type: 'string', enum: TOOL_PHASES } },
    startedAt: { type: 'number' },
  },
  required: [
    'version',
    'runId',
    'pr',
    'knowledgeVersion',
    'configDigest',
    'tools',
    'phases',
    'startedAt',
  ],
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableValue)
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
    entries.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    return Object.fromEntries(entries.map(([key, item]) => [key, stableValue(item)]))
  }
  return value
}

/** 配置摘要：键排序后取 SHA-256，只覆盖显式字段，不含凭据与路径。 */
export function configDigest(config: Readonly<Record<string, unknown>>): string {
  const serialized = JSON.stringify(stableValue(config))
  return createHash('sha256').update(serialized).digest('hex')
}

function emptyTextIssue(path: string, value: unknown): SchemaIssue | undefined {
  if (typeof value !== 'string' || value.trim() !== '') return undefined
  return { path, message: 'must not be empty' }
}

/** 校验 manifest 结构并指出空值字段，返回可序列化的问题列表。 */
export function manifestIssues(manifest: RunManifest): readonly SchemaIssue[] {
  const issues = validate(RUN_MANIFEST_SCHEMA, manifest)
  const empty: (SchemaIssue | undefined)[] = [
    emptyTextIssue('$.runId', manifest.runId),
    emptyTextIssue('$.pr.baseSha', manifest.pr?.baseSha),
    emptyTextIssue('$.pr.headSha', manifest.pr?.headSha),
    emptyTextIssue('$.pr.mergeBase', manifest.pr?.mergeBase),
    emptyTextIssue('$.knowledgeVersion', manifest.knowledgeVersion),
    emptyTextIssue('$.configDigest', manifest.configDigest),
  ]
  for (const issue of empty) {
    if (issue) issues.push(issue)
  }
  return issues
}

function manifestPhases(tools: RunManifestInput['tools']): readonly ToolPhase[] {
  return TOOL_PHASES.filter((phase) => tools.some((tool) => tool.phases.includes(phase)))
}

/** 组装 manifest 并返回校验问题；问题不阻塞落盘，由调用方决定是否开新 run。 */
export function createRunManifest(input: RunManifestInput): {
  readonly manifest: RunManifest
  readonly issues: readonly SchemaIssue[]
} {
  const manifest: RunManifest = {
    version: RUN_MANIFEST_VERSION,
    runId: input.runId,
    pr: input.pr,
    knowledgeVersion: input.knowledgeVersion,
    configDigest: configDigest(input.config),
    tools: input.tools.map((tool) => ({ name: tool.name, version: tool.version })),
    phases: manifestPhases(input.tools),
    startedAt: input.startedAt,
  }
  return { manifest, issues: manifestIssues(manifest) }
}

/** 参与输入版本核对的字段；顺序即差异报告的固定顺序。 */
export type ManifestVersionField =
  | 'baseSha'
  | 'headSha'
  | 'mergeBase'
  | 'knowledgeVersion'
  | 'configDigest'

/** 一处输入版本差异：manifest 里记的值与本次输入的实际值。 */
export interface ManifestDifference {
  readonly field: ManifestVersionField
  readonly recorded: string
  readonly current: string
}

/** 本次输入的实际版本，用来和已落盘的 manifest 对比。 */
export interface InputVersion {
  readonly pr: {
    readonly baseSha: string
    readonly headSha: string
    readonly mergeBase: string
  }
  readonly knowledgeVersion: string
  readonly config: Readonly<Record<string, unknown>>
}

/**
 * 核对 manifest 与本次输入；返回空数组表示可复用同一 run。
 * 任一字段变化都单独列出，由调用方决定开新 run 并给出明确结果。
 */
export function compareManifest(
  manifest: RunManifest,
  current: InputVersion,
): readonly ManifestDifference[] {
  return differences(manifest, {
    pr: current.pr,
    knowledgeVersion: current.knowledgeVersion,
    configDigest: configDigest(current.config),
  })
}

/**
 * 核对两份 manifest 的输入版本，已落盘 manifest 在这里只读。
 * 用于重开 run：同一输入可复用，任一字段漂移都由调用方新开 run。
 */
export function compareManifestInputs(
  recorded: RunManifest,
  current: RunManifest,
): readonly ManifestDifference[] {
  return differences(recorded, current)
}

interface RecordedVersion {
  readonly pr: { readonly baseSha: string; readonly headSha: string; readonly mergeBase: string }
  readonly knowledgeVersion: string
  readonly configDigest: string
}

function differences(
  recorded: RunManifest,
  current: RecordedVersion,
): readonly ManifestDifference[] {
  const currentValues: Readonly<Record<ManifestVersionField, string>> = {
    baseSha: current.pr.baseSha,
    headSha: current.pr.headSha,
    mergeBase: current.pr.mergeBase,
    knowledgeVersion: current.knowledgeVersion,
    configDigest: current.configDigest,
  }
  const recordedValues: Readonly<Record<ManifestVersionField, string>> = {
    baseSha: recorded.pr.baseSha,
    headSha: recorded.pr.headSha,
    mergeBase: recorded.pr.mergeBase,
    knowledgeVersion: recorded.knowledgeVersion,
    configDigest: recorded.configDigest,
  }

  const differences: ManifestDifference[] = []
  const fields: readonly ManifestVersionField[] = [
    'baseSha',
    'headSha',
    'mergeBase',
    'knowledgeVersion',
    'configDigest',
  ]
  for (const field of fields) {
    if (recordedValues[field] !== currentValues[field]) {
      differences.push({ field, recorded: recordedValues[field], current: currentValues[field] })
    }
  }
  return differences
}

/**
 * 一次会话的登记信息。Stage 1 只落 manifest 与事件，会话记录由 Stage 2 写入；
 * 这里先固定标识字段，避免下游重复定义。
 */
export interface SessionRecord {
  readonly sessionId: string
  readonly runId: string
  readonly caseId?: string
  readonly phase: ToolPhase
  readonly startedAt: number
}

/**
 * 中断后可读回的最简状态：最后一次调用、调用层的配对结果与未确认的写调用。
 *
 * 这里只描述「调用是否配对且以 ok 结束」，不代表业务用例通过；业务结论
 * 由调用方按断言与证据给出（见 `checkpoint.ts` 的恢复入口）。
 * 每次工具调用事件后覆盖写一条，恢复只读最后一条。
 */
export interface Checkpoint {
  readonly version: string
  readonly runId: string
  readonly sessionId: string
  readonly caseId?: string
  readonly phase: ToolPhase
  readonly at: number
  readonly lastCallId?: string
  /** 开始与结束事件都齐的 callId。 */
  readonly pairedCallIds: readonly string[]
  /** 该用例的全部调用都已配对且结束在 `ok`；仅调用层结论。 */
  readonly pairedCaseIds: readonly string[]
  /** 只有开始事件、缺结束事件的 callId。 */
  readonly pendingCallIds: readonly string[]
  /** 结束在 `ok` 之外（失败或取消）的 callId。 */
  readonly failedCallIds: readonly string[]
  /** 结束在取消路径（`CANCELLED`）的 callId。 */
  readonly cancelledCallIds: readonly string[]
  /** 写调用里未配对或结束非 `ok` 的 callId，恢复时先查证。 */
  readonly pendingWriteCallIds: readonly string[]
}

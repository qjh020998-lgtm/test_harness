import { readFileSync, writeFileSync } from 'node:fs'

import type { ToolCallEvent } from '../domain/events.js'
import type { Checkpoint } from '../domain/run.js'
import { validate, type Schema, type SchemaIssue } from '../domain/schema.js'
import { TOOL_PHASES, type ToolPhase } from '../domain/tool.js'
import { pairCallEvents } from './event-log.js'

/**
 * 检查点：每次工具调用事件后覆盖写一条，中断后读出最后一条即可知道
 * 最后 `callId`、已完成用例与未确认的写调用。构造与重算都是纯函数，
 * 落盘只是 `node:fs` 覆盖写。
 */

/** 检查点的落盘版本号；字段变化时递增，旧检查点由恢复侧显式处理。 */
export const CHECKPOINT_VERSION = '1'

const CHECKPOINT_SCHEMA: Schema = {
  type: 'object',
  properties: {
    version: { type: 'string', enum: [CHECKPOINT_VERSION] },
    runId: { type: 'string' },
    sessionId: { type: 'string' },
    caseId: { type: 'string' },
    phase: { type: 'string', enum: TOOL_PHASES },
    at: { type: 'number' },
    lastCallId: { type: 'string' },
    pairedCallIds: { type: 'array', items: { type: 'string' } },
    pairedCaseIds: { type: 'array', items: { type: 'string' } },
    pendingCallIds: { type: 'array', items: { type: 'string' } },
    failedCallIds: { type: 'array', items: { type: 'string' } },
    pendingWriteCallIds: { type: 'array', items: { type: 'string' } },
  },
  required: [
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
  ],
}

/** 构造检查点的输入：调用方按事件给出的调用层结论与未确认写调用。 */
export interface CheckpointInput {
  readonly runId: string
  readonly sessionId: string
  readonly caseId?: string
  readonly phase: ToolPhase
  readonly at: number
  readonly lastCallId?: string
  readonly pairedCallIds: readonly string[]
  readonly pairedCaseIds: readonly string[]
  readonly pendingCallIds: readonly string[]
  readonly failedCallIds: readonly string[]
  readonly pendingWriteCallIds: readonly string[]
}

/** 从已落盘事件重算检查点的输入；`writeTools` 指明哪些工具名是写操作。 */
export interface CheckpointFromEventsInput {
  readonly runId: string
  readonly sessionId: string
  readonly phase: ToolPhase
  readonly at: number
  readonly events: readonly ToolCallEvent[]
  readonly writeTools: readonly string[]
}

function unique(values: readonly string[]): readonly string[] {
  const seen: string[] = []
  for (const value of values) {
    if (!seen.includes(value)) seen.push(value)
  }
  return seen
}

/** 校验检查点结构并指出空标识，返回可序列化的问题列表。 */
export function checkpointIssues(checkpoint: Checkpoint): readonly SchemaIssue[] {
  const issues = validate(CHECKPOINT_SCHEMA, checkpoint)
  for (const [path, value] of [
    ['$.runId', checkpoint.runId],
    ['$.sessionId', checkpoint.sessionId],
  ] as const) {
    if (value.trim() === '') {
      issues.push({ path, message: 'must not be empty' })
    }
  }
  return issues
}

/** 组装一条检查点，去重时保留首次出现的顺序。 */
export function createCheckpoint(input: CheckpointInput): {
  readonly checkpoint: Checkpoint
  readonly issues: readonly SchemaIssue[]
} {
  const checkpoint: Checkpoint = {
    version: CHECKPOINT_VERSION,
    runId: input.runId,
    sessionId: input.sessionId,
    ...(input.caseId === undefined ? {} : { caseId: input.caseId }),
    phase: input.phase,
    at: input.at,
    ...(input.lastCallId === undefined ? {} : { lastCallId: input.lastCallId }),
    pairedCallIds: unique(input.pairedCallIds),
    pairedCaseIds: unique(input.pairedCaseIds),
    pendingCallIds: unique(input.pendingCallIds),
    failedCallIds: unique(input.failedCallIds),
    pendingWriteCallIds: unique(input.pendingWriteCallIds),
  }
  return { checkpoint, issues: checkpointIssues(checkpoint) }
}

function pairedCases(events: readonly ToolCallEvent[], paired: ReadonlySet<string>): string[] {
  const order: string[] = []
  const callIdsByCase = new Map<string, string[]>()
  for (const event of events) {
    const caseId = event.caseId
    if (caseId === undefined) continue
    if (!order.includes(caseId)) order.push(caseId)
    const callIds = callIdsByCase.get(caseId) ?? []
    if (!callIds.includes(event.callId)) callIds.push(event.callId)
    callIdsByCase.set(caseId, callIds)
  }

  return order.filter((caseId) =>
    (callIdsByCase.get(caseId) ?? []).every((callId) => paired.has(callId)),
  )
}

function writeCallIds(
  events: readonly ToolCallEvent[],
  unpaired: readonly string[],
  writeTools: readonly string[],
): string[] {
  return unpaired.filter((callId) =>
    events.some((event) => event.callId === callId && writeTools.includes(event.tool)),
  )
}

/** 从事件重算检查点：未配对的写调用即恢复时要先查证的副作用。 */
export function checkpointFromEvents(input: CheckpointFromEventsInput): {
  readonly checkpoint: Checkpoint
  readonly issues: readonly SchemaIssue[]
} {
  const { pairs, unpaired } = pairCallEvents(input.events)
  const lastEvent = input.events.at(-1)

  return createCheckpoint({
    runId: input.runId,
    sessionId: input.sessionId,
    ...(lastEvent?.caseId === undefined ? {} : { caseId: lastEvent.caseId }),
    phase: input.phase,
    at: input.at,
    ...(lastEvent === undefined ? {} : { lastCallId: lastEvent.callId }),
    pairedCallIds: pairs.map((pair) => pair.callId),
    pairedCaseIds: pairedCases(
      input.events,
      new Set(pairs.map((pair) => pair.callId)),
    ),
    pendingCallIds: unpaired,
    failedCallIds: input.events.flatMap((event) =>
      event.type === 'tool.call.finished' && event.status !== 'ok' ? [event.callId] : [],
    ),
    pendingWriteCallIds: writeCallIds(input.events, unpaired, input.writeTools),
  })
}

/** 覆盖写检查点；中断只会丢掉正在写的这一条，前一条仍可读。 */
export function writeCheckpoint(file: string, checkpoint: Checkpoint): void {
  writeFileSync(file, `${JSON.stringify(checkpoint, null, 2)}\n`, 'utf8')
}

/** 读回最后一条检查点；文件缺失或损坏时返回 `undefined`。 */
export function readCheckpoint(file: string): Checkpoint | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Checkpoint
  } catch {
    return undefined
  }
}

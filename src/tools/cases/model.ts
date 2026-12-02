import { validate, type Schema } from '../../domain/schema.js'

/** 用例工具的契约版本；候选脚本与已审核用例都带 `scriptVersion`。 */
export const CASES_TOOL_VERSION = '1.0.0'
export const CANDIDATE_SCRIPT_VERSION = 1

/** 语义定位：按可访问角色与名称匹配当前快照里的元素，不记录易漂移的 DOM 路径。 */
export interface SemanticTarget {
  readonly role: string
  readonly name: string
}

/** 显式业务断言：页面可见性、元素缺失或页面文本，不依赖实现细节。 */
export type CaseAssertion =
  | { readonly kind: 'visible'; readonly target: SemanticTarget }
  | { readonly kind: 'hidden'; readonly target: SemanticTarget }
  | { readonly kind: 'absent'; readonly target: SemanticTarget }
  | { readonly kind: 'text-contains'; readonly text: string }
  | { readonly kind: 'text-absent'; readonly text: string }

export type CaseStep =
  | { readonly action: 'navigate'; readonly url: string }
  | { readonly action: 'click'; readonly target: SemanticTarget }
  | { readonly action: 'fill'; readonly target: SemanticTarget; readonly value: string }
  | { readonly action: 'select'; readonly target: SemanticTarget; readonly value: string }
  | { readonly action: 'assert'; readonly assertion: CaseAssertion }
  | { readonly action: 'screenshot' }

/** 已审核用例：只从回归目录读取，人工审核后才进入该目录。 */
export interface ReviewedCase {
  readonly kind: 'reviewed'
  readonly version: string
  readonly caseId: string
  readonly title: string
  readonly moduleId: string
  readonly journeyId: string
  readonly role: string
  readonly reviewedBy?: string
  readonly reviewedAt?: string
  readonly steps: readonly CaseStep[]
}

/** 候选脚本：写入本次 run 目录，人工审核前不会出现在已审核用例里。 */
export interface CandidateCase {
  readonly kind: 'candidate'
  readonly scriptVersion: number
  readonly caseId: string
  readonly title: string
  readonly moduleId: string
  readonly journeyId: string
  readonly role: string
  readonly steps: readonly CaseStep[]
}

export interface CaseSource {
  readonly path: string
  readonly version: string
  readonly caseId: string
}

export type CaseGapCode = 'CASE_NOT_FOUND' | 'NO_CASES_FOR_MODULE' | 'NO_CASES_FOR_ROLE'

/** 候选脚本与已存盘候选共用的最小文本字段规则，避免保存成功却读不回来。 */
export const CANDIDATE_TEXT_FIELDS = ['title', 'moduleId', 'journeyId', 'role'] as const

export type CandidateTextField = (typeof CANDIDATE_TEXT_FIELDS)[number]

export function candidateTextIssues(
  values: Readonly<Partial<Record<CandidateTextField, unknown>>>,
): readonly string[] {
  const issues: string[] = []
  for (const field of CANDIDATE_TEXT_FIELDS) {
    const value = values[field]
    if (typeof value !== 'string' || value.length === 0) {
      issues.push(`candidate ${field} must be a non-empty string`)
    }
  }
  return issues
}

/** 查询不到已审核用例时返回缺口，调用方据此决定补写规格或新增用例。 */
export interface CaseGap {
  readonly code: CaseGapCode
  readonly key: string
  readonly message: string
}

const TARGET_SCHEMA: Schema = {
  type: 'object',
  properties: { role: { type: 'string' }, name: { type: 'string' } },
  required: ['role', 'name'],
}

const ASSERTION_SCHEMA: Schema = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      enum: ['visible', 'hidden', 'absent', 'text-contains', 'text-absent'],
    },
    target: TARGET_SCHEMA,
    text: { type: 'string' },
  },
  required: ['kind'],
}

export const CASE_STEP_SCHEMA: Schema = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['navigate', 'click', 'fill', 'select', 'assert', 'screenshot'],
    },
    url: { type: 'string' },
    target: TARGET_SCHEMA,
    value: { type: 'string' },
    assertion: ASSERTION_SCHEMA,
  },
  required: ['action'],
}

export const CASE_GAP_SCHEMA: Schema = {
  type: 'object',
  properties: {
    code: {
      type: 'string',
      enum: ['CASE_NOT_FOUND', 'NO_CASES_FOR_MODULE', 'NO_CASES_FOR_ROLE'],
    },
    key: { type: 'string' },
    message: { type: 'string' },
  },
  required: ['code', 'key', 'message'],
}

export const CASE_SOURCE_SCHEMA: Schema = {
  type: 'object',
  properties: {
    path: { type: 'string' },
    version: { type: 'string' },
    caseId: { type: 'string' },
  },
  required: ['path', 'version', 'caseId'],
}

export const REVIEWED_CASE_SCHEMA: Schema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['reviewed'] },
    version: { type: 'string' },
    caseId: { type: 'string' },
    title: { type: 'string' },
    moduleId: { type: 'string' },
    journeyId: { type: 'string' },
    role: { type: 'string' },
    reviewedBy: { type: 'string' },
    reviewedAt: { type: 'string' },
    steps: { type: 'array', items: CASE_STEP_SCHEMA },
  },
  required: ['kind', 'version', 'caseId', 'title', 'moduleId', 'journeyId', 'role', 'steps'],
}

export const EVIDENCE_REF_SCHEMA: Schema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['file', 'screenshot', 'trace', 'log'] },
    ref: { type: 'string' },
  },
  required: ['kind', 'ref'],
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function readTarget(value: unknown): SemanticTarget | null {
  if (!isRecord(value) || !isText(value.role) || !isText(value.name)) return null
  return { role: value.role, name: value.name }
}

function readAssertion(value: unknown): CaseAssertion | null {
  if (!isRecord(value)) return null
  if (value.kind === 'text-contains' || value.kind === 'text-absent') {
    return typeof value.text === 'string' ? { kind: value.kind, text: value.text } : null
  }
  if (value.kind === 'visible' || value.kind === 'hidden' || value.kind === 'absent') {
    const target = readTarget(value.target)
    return target === null ? null : { kind: value.kind, target }
  }
  return null
}

function readStep(value: unknown, index: number, issues: string[]): CaseStep | null {
  if (!isRecord(value)) {
    issues.push(`steps[${index}]: expected object`)
    return null
  }

  switch (value.action) {
    case 'navigate':
      if (!isText(value.url)) {
        issues.push(`steps[${index}]: navigate requires a non-empty url`)
        return null
      }
      return { action: 'navigate', url: value.url }
    case 'click': {
      const target = readTarget(value.target)
      if (target === null) {
        issues.push(`steps[${index}]: click requires a semantic target with role and name`)
        return null
      }
      return { action: 'click', target }
    }
    case 'fill':
    case 'select': {
      const target = readTarget(value.target)
      if (target === null || typeof value.value !== 'string') {
        issues.push(`steps[${index}]: ${value.action} requires a target and a string value`)
        return null
      }
      return { action: value.action, target, value: value.value }
    }
    case 'assert': {
      const assertion = readAssertion(value.assertion)
      if (assertion === null) {
        issues.push(`steps[${index}]: assert requires a supported assertion`)
        return null
      }
      return { action: 'assert', assertion }
    }
    case 'screenshot':
      return { action: 'screenshot' }
    default:
      issues.push(`steps[${index}]: unknown action "${String(value.action)}"`)
      return null
  }
}

export interface ParsedSteps {
  readonly ok: boolean
  readonly steps: readonly CaseStep[]
  readonly issues: readonly string[]
}

/** 把 schema 无法表达的步骤约束集中成一份问题列表。 */
export function parseCaseSteps(value: unknown): ParsedSteps {
  if (!Array.isArray(value)) {
    return { ok: false, steps: [], issues: ['steps: expected array'] }
  }

  const issues: string[] = []
  const steps: CaseStep[] = []
  for (let index = 0; index < value.length; index += 1) {
    const step = readStep(value[index], index, issues)
    if (step !== null) steps.push(step)
  }

  if (steps.length > 0 && !steps.some((step) => step.action === 'assert')) {
    issues.push('steps: candidate scripts require at least one explicit business assertion')
  }

  return { ok: issues.length === 0, steps, issues }
}

/** 先校验 schema 形状，再补语义约束；供保存入参与已存盘候选共用。 */
export function validateCandidateSteps(value: unknown): readonly string[] {
  const shapeIssues = validate(
    { type: 'array', items: CASE_STEP_SCHEMA },
    value,
    '$.steps',
  ).map((issue) => `${issue.path}: ${issue.message}`)
  return shapeIssues.length > 0 ? shapeIssues : parseCaseSteps(value).issues
}

import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'

import { validate } from '../../domain/schema.js'
import {
  CANDIDATE_SCRIPT_VERSION,
  REVIEWED_CASE_SCHEMA,
  candidateTextIssues,
  parseCaseSteps,
  validateCandidateSteps,
  type CandidateCase,
  type CaseGap,
  type CaseSource,
  type ReviewedCase,
} from './model.js'
import type { ReplayAssertionResult, ReplayStepResult } from './replay.js'

export interface ReviewedCaseStoreOptions {
  /** 只读的回归目录；候选脚本永远不写到这里。 */
  readonly rootDir: string
}

export interface ReviewedCaseFilter {
  readonly caseId?: string
  readonly moduleId?: string
  readonly role?: string
}

export interface ReviewedCaseEntry extends ReviewedCase {
  readonly source: CaseSource
}

export interface ReviewedCaseReadResult {
  readonly cases: readonly ReviewedCaseEntry[]
  readonly gaps: readonly CaseGap[]
}

export interface ReviewedCaseStore {
  read(filter: ReviewedCaseFilter): Promise<ReviewedCaseReadResult>
}

/** 用例 ID 同时是文件名；只允许字母数字开头，避免路径穿越与隐藏文件。 */
export const CASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export function isSafeCaseId(value: string): boolean {
  return CASE_ID_PATTERN.test(value)
}

export interface RunArtifact {
  readonly ref: string
  readonly path: string
}

export interface RunCaseStoreOptions {
  /** 本次 run 的产物目录。 */
  readonly rootDir: string
}

export interface RunCaseStore {
  saveCandidate(candidate: CandidateCase): Promise<RunArtifact>
  readCandidate(caseId: string): Promise<CandidateCase | undefined>
  writeResult(caseId: string, record: CaseResultRecord): Promise<RunArtifact>
}

export interface CaseResultRecord {
  readonly schemaVersion: number
  readonly caseId: string
  readonly title: string
  readonly moduleId: string
  readonly journeyId: string
  readonly role: string
  readonly scriptVersion: number
  readonly runId: string
  readonly sessionId: string
  readonly status: 'passed' | 'failed'
  readonly steps: readonly ReplayStepResult[]
  readonly assertions: readonly ReplayAssertionResult[]
  readonly callIds: readonly string[]
  readonly evidence: readonly { readonly kind: string; readonly ref: string }[]
  /** 证据引用相对本次 run 的证据根目录。 */
  readonly evidenceRoot: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalidCandidate(file: string, reason: string): Error {
  return new Error(`candidate script "${file}" is invalid: ${reason}`)
}

function readCandidateRecord(file: string, expectedCaseId: string, parsed: unknown): CandidateCase {
  if (!isRecord(parsed)) throw invalidCandidate(file, 'expected object')

  const record = parsed
  if (record.kind !== 'candidate') throw invalidCandidate(file, 'kind must be "candidate"')
  if (record.scriptVersion !== CANDIDATE_SCRIPT_VERSION) {
    throw invalidCandidate(file, `unsupported scriptVersion ${String(record.scriptVersion)}`)
  }
  if (
    typeof record.caseId !== 'string' ||
    !isSafeCaseId(record.caseId) ||
    record.caseId !== expectedCaseId
  ) {
    throw invalidCandidate(file, `caseId does not match the file name "${expectedCaseId}"`)
  }

  const fieldIssues = candidateTextIssues(record)
  if (fieldIssues.length > 0) throw invalidCandidate(file, fieldIssues.join('; '))

  const stepIssues = validateCandidateSteps(record.steps)
  if (stepIssues.length > 0) throw invalidCandidate(file, stepIssues.join('; '))

  return {
    kind: 'candidate',
    scriptVersion: CANDIDATE_SCRIPT_VERSION,
    caseId: record.caseId,
    title: record.title as string,
    moduleId: record.moduleId as string,
    journeyId: record.journeyId as string,
    role: record.role as string,
    steps: record.steps as CandidateCase['steps'],
  }
}

/** run 产物存储：候选脚本只写 `candidates/`，不接触回归目录。 */
export function createRunCaseStore(options: RunCaseStoreOptions): RunCaseStore {
  const candidateArtifact = (caseId: string): RunArtifact => {
    const ref = `candidates/${caseId}.json`
    return { ref, path: path.join(options.rootDir, ...ref.split('/')) }
  }
  const resultArtifact = (caseId: string): RunArtifact => {
    const ref = `results/${caseId}.json`
    return { ref, path: path.join(options.rootDir, ...ref.split('/')) }
  }

  return {
    async saveCandidate(candidate) {
      const target = candidateArtifact(candidate.caseId)
      await mkdir(path.dirname(target.path), { recursive: true })
      await writeFile(target.path, JSON.stringify(candidate, null, 2) + '\n', 'utf8')
      return target
    },

    async readCandidate(caseId) {
      const target = candidateArtifact(caseId)
      let content: string
      try {
        content = await readFile(target.path, 'utf8')
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return undefined
        throw cause
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(content)
      } catch (cause) {
        throw invalidCandidate(target.ref, cause instanceof Error ? cause.message : String(cause))
      }
      return readCandidateRecord(target.ref, caseId, parsed)
    },

    async writeResult(caseId, record) {
      const target = resultArtifact(caseId)
      await mkdir(path.dirname(target.path), { recursive: true })
      await writeFile(target.path, JSON.stringify(record, null, 2) + '\n', 'utf8')
      return target
    },
  }
}

function describeIssues(issues: readonly { path: string; message: string }[]): string {
  return issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')
}

/** 从回归目录读取单份用例文件，文件内容必须是完整的已审核用例。 */
async function readCaseFile(directory: string, file: string): Promise<ReviewedCase> {
  const target = path.join(directory, file)
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(target, 'utf8'))
  } catch (cause) {
    throw new Error(
      `reviewed case "${file}" is not readable JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }

  const issues = validate(REVIEWED_CASE_SCHEMA, parsed)
  if (issues.length > 0) {
    throw new Error(`reviewed case "${file}" does not match the case schema: ${describeIssues(issues)}`)
  }

  const record = parsed as Record<string, unknown>
  const steps = parseCaseSteps(record.steps)
  if (!steps.ok) {
    throw new Error(`reviewed case "${file}" has invalid steps: ${steps.issues.join('; ')}`)
  }

  const reviewed: ReviewedCase = {
    kind: 'reviewed',
    version: record.version as string,
    caseId: record.caseId as string,
    title: record.title as string,
    moduleId: record.moduleId as string,
    journeyId: record.journeyId as string,
    role: record.role as string,
    steps: steps.steps,
    ...(typeof record.reviewedBy === 'string' ? { reviewedBy: record.reviewedBy } : {}),
    ...(typeof record.reviewedAt === 'string' ? { reviewedAt: record.reviewedAt } : {}),
  }
  return reviewed
}

function gapsFor(
  filter: ReviewedCaseFilter,
  reviewed: readonly ReviewedCaseEntry[],
): readonly CaseGap[] {
  if (reviewed.length > 0) return []

  if (filter.caseId !== undefined) {
    return [
      {
        code: 'CASE_NOT_FOUND',
        key: filter.caseId,
        message: `no reviewed case "${filter.caseId}"`,
      },
    ]
  }
  if (filter.role !== undefined) {
    const key = `${filter.moduleId ?? '*'}:${filter.role}`
    return [
      {
        code: 'NO_CASES_FOR_ROLE',
        key,
        message:
          filter.moduleId === undefined
            ? `no reviewed cases for role "${filter.role}"`
            : `no reviewed cases for module "${filter.moduleId}" and role "${filter.role}"`,
      },
    ]
  }
  if (filter.moduleId !== undefined) {
    return [
      {
        code: 'NO_CASES_FOR_MODULE',
        key: filter.moduleId,
        message: `no reviewed cases for module "${filter.moduleId}"`,
      },
    ]
  }
  return []
}

/** 已审核用例存储：按文件名稳定排序，任何文件损坏都显式失败。 */
export function createReviewedCaseStore(options: ReviewedCaseStoreOptions): ReviewedCaseStore {
  return {
    async read(filter) {
      const entries = await readdir(options.rootDir, { withFileTypes: true })
      const files = entries
        .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
        .map((entry) => entry.name)
        .sort()

      const reviewed: ReviewedCaseEntry[] = []
      for (const file of files) {
        const parsed = await readCaseFile(options.rootDir, file)
        if (filter.caseId !== undefined && parsed.caseId !== filter.caseId) continue
        if (filter.moduleId !== undefined && parsed.moduleId !== filter.moduleId) continue
        if (filter.role !== undefined && parsed.role !== filter.role) continue
        reviewed.push({
          ...parsed,
          source: {
            path: file.split(path.sep).join('/'),
            version: parsed.version,
            caseId: parsed.caseId,
          },
        })
      }

      return { cases: reviewed, gaps: gapsFor(filter, reviewed) }
    },
  }
}

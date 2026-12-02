import { defineTool, TOOL_PHASES, type ToolDefinition, type ToolHandlerResult } from '../../domain/tool.js'
import type { Schema } from '../../domain/schema.js'
import {
  CANDIDATE_SCRIPT_VERSION,
  CASE_GAP_SCHEMA,
  CASE_SOURCE_SCHEMA,
  CASE_STEP_SCHEMA,
  CASES_TOOL_VERSION,
  EVIDENCE_REF_SCHEMA,
  candidateTextIssues,
  validateCandidateSteps,
  type CandidateCase,
  type ReviewedCase,
} from './model.js'
import { replayScript, type ReplayContextFactory } from './replay.js'
import {
  createReviewedCaseStore,
  createRunCaseStore,
  isSafeCaseId,
} from './store.js'

export const CASES_READ_REVIEWED_TOOL = 'cases.read-reviewed'
export const CASES_SAVE_CANDIDATE_TOOL = 'cases.save-candidate'
export const CASES_REPLAY_TOOL = 'cases.replay'

export interface CaseToolOptions {
  /** 已审核用例目录（回归集），只读。 */
  readonly reviewedDir: string
  /** 本次 run 的产物目录；候选脚本与回放结果只写这里。 */
  readonly runDir: string
  /** 每次回放申请一个新浏览器上下文；由装配层注入。 */
  readonly replay: ReplayContextFactory
}

export interface ReadReviewedInput {
  readonly caseId?: string
  readonly moduleId?: string
  readonly role?: string
}

export interface ReadReviewedOutput {
  readonly cases: readonly (ReviewedCase & {
    readonly source: { path: string; version: string; caseId: string }
  })[]
  readonly gaps: readonly {
    readonly code: string
    readonly key: string
    readonly message: string
  }[]
}

const REVIEWED_ENTRY_SCHEMA: Schema = {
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
    source: CASE_SOURCE_SCHEMA,
  },
  required: ['kind', 'version', 'caseId', 'title', 'moduleId', 'journeyId', 'role', 'steps', 'source'],
}

export interface CaseTools {
  readonly readReviewed: ToolDefinition
  readonly saveCandidate: ToolDefinition
  readonly replay: ToolDefinition
}

function invalidParams(
  message: string,
  details: Readonly<Record<string, unknown>>,
): ToolHandlerResult<never> {
  return {
    status: 'error',
    error: { code: 'INVALID_PARAMS', message, retryable: false, details },
  }
}

function createReadReviewedTool(options: CaseToolOptions): ToolDefinition {
  const store = createReviewedCaseStore({ rootDir: options.reviewedDir })

  return defineTool<ReadReviewedInput, ReadReviewedOutput>({
    name: CASES_READ_REVIEWED_TOOL,
    version: CASES_TOOL_VERSION,
    description:
      'Read versioned reviewed cases from the regression store together with their source references.',
    kind: 'read',
    phases: TOOL_PHASES,
    capabilities: ['read:project'],
    inputSchema: {
      type: 'object',
      properties: {
        caseId: { type: 'string' },
        moduleId: { type: 'string' },
        role: { type: 'string' },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        cases: { type: 'array', items: REVIEWED_ENTRY_SCHEMA },
        gaps: { type: 'array', items: CASE_GAP_SCHEMA },
      },
      required: ['cases', 'gaps'],
    },
    handler: async ({ input }) => ({ output: await store.read(input) }),
  })
}

export interface SaveCandidateInput {
  readonly caseId: string
  readonly title: string
  readonly moduleId: string
  readonly journeyId: string
  readonly role: string
  readonly steps: readonly unknown[]
}

export interface SaveCandidateOutput {
  readonly caseId: string
  readonly kind: 'candidate'
  readonly ref: string
  readonly stepCount: number
  readonly assertionCount: number
}

function createSaveCandidateTool(options: CaseToolOptions): ToolDefinition {
  const store = createRunCaseStore({ rootDir: options.runDir })

  return defineTool<SaveCandidateInput, SaveCandidateOutput>({
    name: CASES_SAVE_CANDIDATE_TOOL,
    version: CASES_TOOL_VERSION,
    description:
      'Save a candidate script with semantic locators and explicit business assertions into the current run directory.',
    kind: 'write',
    phases: ['explore', 'diagnose'],
    capabilities: ['write:project'],
    inputSchema: {
      type: 'object',
      properties: {
        caseId: { type: 'string' },
        title: { type: 'string' },
        moduleId: { type: 'string' },
        journeyId: { type: 'string' },
        role: { type: 'string' },
        steps: { type: 'array', items: CASE_STEP_SCHEMA },
      },
      required: ['caseId', 'title', 'moduleId', 'journeyId', 'role', 'steps'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        caseId: { type: 'string' },
        kind: { type: 'string', enum: ['candidate'] },
        ref: { type: 'string' },
        stepCount: { type: 'integer' },
        assertionCount: { type: 'integer' },
      },
      required: ['caseId', 'kind', 'ref', 'stepCount', 'assertionCount'],
    },
    handler: async ({ input }) => {
      if (!isSafeCaseId(input.caseId)) {
        return invalidParams(`invalid case id "${input.caseId}"`, {
          reason: 'invalid-case-id',
          caseId: input.caseId,
        })
      }

      const fieldIssues = candidateTextIssues(input)
      if (fieldIssues.length > 0) {
        return invalidParams(`candidate script "${input.caseId}" is invalid`, {
          issues: [...fieldIssues],
        })
      }

      const issues = validateCandidateSteps(input.steps)
      if (issues.length > 0) {
        return invalidParams(`candidate script "${input.caseId}" is invalid`, { issues })
      }

      const candidate: CandidateCase = {
        kind: 'candidate',
        scriptVersion: CANDIDATE_SCRIPT_VERSION,
        caseId: input.caseId,
        title: input.title,
        moduleId: input.moduleId,
        journeyId: input.journeyId,
        role: input.role,
        steps: input.steps as CandidateCase['steps'],
      }
      const saved = await store.saveCandidate(candidate)

      return {
        output: {
          caseId: candidate.caseId,
          kind: 'candidate',
          ref: saved.ref,
          stepCount: candidate.steps.length,
          assertionCount: candidate.steps.filter((step) => step.action === 'assert').length,
        },
        evidence: [{ kind: 'file', ref: saved.ref }],
      }
    },
  })
}

/** 装配用例工具；已审核存储与本次 run 目录是两处独立边界。 */
export function createCaseTools(options: CaseToolOptions): CaseTools {
  return {
    readReviewed: createReadReviewedTool(options),
    saveCandidate: createSaveCandidateTool(options),
    replay: createReplayTool(options),
  }
}

export interface ReplayInput {
  readonly caseId: string
  readonly sessionId?: string
}

export interface ReplayOutput {
  readonly caseId: string
  readonly title: string
  readonly moduleId: string
  readonly journeyId: string
  readonly role: string
  readonly runId: string
  readonly sessionId: string
  readonly status: 'passed' | 'failed'
  readonly steps: readonly {
    readonly index: number
    readonly action: string
    readonly status: 'ok' | 'failed'
    readonly callId?: string
    readonly errorCode?: string
  }[]
  readonly assertions: readonly {
    readonly step: number
    readonly kind: string
    readonly status: 'ok' | 'failed'
    readonly message?: string
  }[]
  readonly callIds: readonly string[]
  readonly evidence: readonly {
    readonly kind: 'file' | 'screenshot' | 'trace' | 'log'
    readonly ref: string
  }[]
  readonly resultRef: string
}

const REPLAY_STEP_SCHEMA: Schema = {
  type: 'object',
  properties: {
    index: { type: 'integer' },
    action: { type: 'string' },
    status: { type: 'string', enum: ['ok', 'failed'] },
    callId: { type: 'string' },
    errorCode: { type: 'string' },
  },
  required: ['index', 'action', 'status'],
}

const REPLAY_ASSERTION_SCHEMA: Schema = {
  type: 'object',
  properties: {
    step: { type: 'integer' },
    kind: { type: 'string' },
    status: { type: 'string', enum: ['ok', 'failed'] },
    message: { type: 'string' },
  },
  required: ['step', 'kind', 'status'],
}

function createReplayTool(options: CaseToolOptions): ToolDefinition {
  const store = createRunCaseStore({ rootDir: options.runDir })

  return defineTool<ReplayInput, ReplayOutput>({
    name: CASES_REPLAY_TOOL,
    version: CASES_TOOL_VERSION,
    description:
      'Replay a saved candidate script in a new browser context and write its per-step assertion result into the run directory.',
    kind: 'write',
    phases: ['explore', 'diagnose'],
    capabilities: ['browser', 'write:project'],
    inputSchema: {
      type: 'object',
      properties: { caseId: { type: 'string' }, sessionId: { type: 'string' } },
      required: ['caseId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        caseId: { type: 'string' },
        title: { type: 'string' },
        moduleId: { type: 'string' },
        journeyId: { type: 'string' },
        role: { type: 'string' },
        runId: { type: 'string' },
        sessionId: { type: 'string' },
        status: { type: 'string', enum: ['passed', 'failed'] },
        steps: { type: 'array', items: REPLAY_STEP_SCHEMA },
        assertions: { type: 'array', items: REPLAY_ASSERTION_SCHEMA },
        callIds: { type: 'array', items: { type: 'string' } },
        evidence: { type: 'array', items: EVIDENCE_REF_SCHEMA },
        resultRef: { type: 'string' },
      },
      required: [
        'caseId',
        'title',
        'moduleId',
        'journeyId',
        'role',
        'runId',
        'sessionId',
        'status',
        'steps',
        'assertions',
        'callIds',
        'evidence',
        'resultRef',
      ],
    },
    handler: async ({ input, context, callId }) => {
      if (!isSafeCaseId(input.caseId)) {
        return invalidParams(`invalid case id "${input.caseId}"`, {
          reason: 'invalid-case-id',
          caseId: input.caseId,
        })
      }

      const candidate = await store.readCandidate(input.caseId)
      if (candidate === undefined) {
        return invalidParams(`candidate script "${input.caseId}" is not in this run`, {
          reason: 'case-not-found',
          caseId: input.caseId,
        })
      }

      const replayContext = {
        runId: context.runId,
        sessionId: input.sessionId ?? `replay-${callId}`,
        caseId: candidate.caseId,
        phase: 'explore' as const,
        capabilities: ['browser' as const],
      }

      let opened
      try {
        opened = await options.replay(replayContext)
      } catch (cause) {
        return {
          status: 'error',
          error: {
            code: 'HANDLER_FAILED',
            message: `could not open a browser context for "${candidate.caseId}"`,
            retryable: true,
            details: { caseId: candidate.caseId, cause: describeCause(cause) },
          },
        }
      }

      let outcome
      let closeFailure: string | undefined
      try {
        outcome = await replayScript(candidate.steps, opened.browser)
      } finally {
        try {
          await opened.close()
        } catch (cause) {
          closeFailure = describeCause(cause)
        }
      }

      const written = await store.writeResult(candidate.caseId, {
        schemaVersion: CANDIDATE_SCRIPT_VERSION,
        caseId: candidate.caseId,
        title: candidate.title,
        moduleId: candidate.moduleId,
        journeyId: candidate.journeyId,
        role: candidate.role,
        scriptVersion: candidate.scriptVersion,
        runId: context.runId,
        sessionId: replayContext.sessionId,
        status: outcome.status,
        steps: outcome.steps,
        assertions: outcome.assertions,
        callIds: outcome.callIds,
        evidence: outcome.evidence,
        evidenceRoot: 'evidence',
      })

      if (closeFailure !== undefined) {
        return {
          status: 'error',
          error: {
            code: 'HANDLER_FAILED',
            message: `replay context for "${candidate.caseId}" could not be released`,
            retryable: true,
            details: {
              reason: 'context-close-failed',
              caseId: candidate.caseId,
              resultRef: written.ref,
              cause: closeFailure,
            },
          },
        }
      }

      return {
        output: {
          caseId: candidate.caseId,
          title: candidate.title,
          moduleId: candidate.moduleId,
          journeyId: candidate.journeyId,
          role: candidate.role,
          runId: context.runId,
          sessionId: replayContext.sessionId,
          status: outcome.status,
          steps: outcome.steps,
          assertions: outcome.assertions,
          callIds: outcome.callIds,
          evidence: outcome.evidence,
          resultRef: written.ref,
        },
        evidence: outcome.evidence,
      }
    },
  })
}

function describeCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

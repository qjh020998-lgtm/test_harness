import {
  defineTool,
  type ToolDefinition,
  type ToolHandler,
  type ToolHandlerResult,
} from '../../domain/tool.js'
import type { Schema } from '../../domain/schema.js'
import { scopeMatches, type BrowserSession, type SessionResult, type Snapshot } from './session.js'

/** 浏览器工具只在探索与诊断阶段、且会话被授予 browser 能力时可用。 */
export const BROWSER_TOOL_PHASES = ['explore', 'diagnose'] as const

export const BROWSER_TOOL_NAMES = [
  'browser.navigate',
  'browser.snapshot',
  'browser.click',
  'browser.fill',
  'browser.select',
  'browser.assert',
  'browser.screenshot',
] as const

const ELEMENT_SCHEMA: Schema = {
  type: 'object',
  properties: {
    ref: { type: 'string' },
    role: { type: 'string' },
    name: { type: 'string' },
    tag: { type: 'string' },
    value: { type: 'string' },
  },
  required: ['ref', 'role', 'name', 'tag'],
}

const SNAPSHOT_SCHEMA: Schema = {
  type: 'object',
  properties: {
    snapshotId: { type: 'string' },
    url: { type: 'string' },
    title: { type: 'string' },
    elements: { type: 'array', items: ELEMENT_SCHEMA },
  },
  required: ['snapshotId', 'url', 'title', 'elements'],
}

const URL_RESULT_SCHEMA: Schema = {
  type: 'object',
  properties: { url: { type: 'string' } },
  required: ['url'],
}

const TARGET_INPUT_SCHEMA: Schema = {
  type: 'object',
  properties: { ref: { type: 'string' } },
  required: ['ref'],
}

const VALUE_INPUT_SCHEMA: Schema = {
  type: 'object',
  properties: { ref: { type: 'string' }, value: { type: 'string' } },
  required: ['ref', 'value'],
}

function snapshotOutput(snapshot: Snapshot): SnapshotOutput {
  return {
    snapshotId: snapshot.id,
    url: snapshot.url,
    title: snapshot.title,
    elements: snapshot.elements.map((element) => ({ ...element })),
  }
}

function toResult<T, Output>(
  result: SessionResult<T>,
  map: (value: T) => Output,
): ToolHandlerResult<Output> {
  if (!result.ok) {
    return { status: 'error', error: result.error, evidence: result.evidence }
  }
  return { output: map(result.value), evidence: result.evidence }
}

export interface NavigateOutput {
  readonly url: string
  readonly title: string
}

export interface SnapshotOutput {
  readonly snapshotId: string
  readonly url: string
  readonly title: string
  readonly elements: readonly Snapshot['elements'][number][]
}

export interface UrlOutput {
  readonly url: string
}

export interface AssertOutput {
  readonly kind: string
}

export interface ScreenshotOutput {
  readonly ref: string
  readonly url: string
}

/** 调用上下文必须与证据目录身份一致，避免证据写到其他 run/session/case。 */
function guardedHandler(session: BrowserSession, tool: ToolDefinition): ToolHandler<unknown, unknown> {
  return async (args) => {
    if (!scopeMatches(args.context, session.scope)) {
      return {
        status: 'error',
        error: {
          code: 'INVALID_PARAMS',
          message: 'run context does not match the browser session evidence scope',
          retryable: false,
          details: {
            expected: session.scope,
            actual: {
              runId: args.context.runId,
              sessionId: args.context.sessionId,
              caseId: args.context.caseId,
            },
          },
        },
        evidence: [],
      }
    }
    return tool.handler(args)
  }
}

/** 把同一浏览器会话的观察、操作与断言注册为工具定义。 */
export function createBrowserTools(session: BrowserSession): readonly ToolDefinition[] {
  const tools: readonly ToolDefinition[] = [
    defineTool<{ url: string }, NavigateOutput>({
      name: 'browser.navigate',
      version: '1.0.0',
      description: 'Navigate within the allowed origin and return the landed url and title.',
      kind: 'write',
      phases: BROWSER_TOOL_PHASES,
      capabilities: ['browser'],
      inputSchema: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
      outputSchema: {
        type: 'object',
        properties: { url: { type: 'string' }, title: { type: 'string' } },
        required: ['url', 'title'],
      },
      handler: async ({ input }) =>
        toResult(await session.navigate(input.url), (value) => ({
          url: value.url,
          title: value.title,
        })),
    }),

    defineTool<Record<string, never>, SnapshotOutput>({
      name: 'browser.snapshot',
      version: '1.0.0',
      description: 'Observe interactive elements and return the refs usable in the next action.',
      kind: 'read',
      phases: BROWSER_TOOL_PHASES,
      capabilities: ['browser'],
      inputSchema: { type: 'object', properties: {} },
      outputSchema: SNAPSHOT_SCHEMA,
      handler: async () => toResult(await session.observe(), snapshotOutput),
    }),

    defineTool<{ ref: string }, UrlOutput>({
      name: 'browser.click',
      version: '1.0.0',
      description: 'Click an element from the current snapshot; all refs become stale afterwards.',
      kind: 'write',
      phases: BROWSER_TOOL_PHASES,
      capabilities: ['browser'],
      inputSchema: TARGET_INPUT_SCHEMA,
      outputSchema: URL_RESULT_SCHEMA,
      handler: async ({ input }) =>
        toResult(await session.click(input.ref), (value) => ({ url: value.url })),
    }),

    defineTool<{ ref: string; value: string }, UrlOutput>({
      name: 'browser.fill',
      version: '1.0.0',
      description: 'Fill an input from the current snapshot; all refs become stale afterwards.',
      kind: 'write',
      phases: BROWSER_TOOL_PHASES,
      capabilities: ['browser'],
      inputSchema: VALUE_INPUT_SCHEMA,
      outputSchema: URL_RESULT_SCHEMA,
      handler: async ({ input }) =>
        toResult(await session.fill(input.ref, input.value), (value) => ({ url: value.url })),
    }),

    defineTool<{ ref: string; value: string }, UrlOutput>({
      name: 'browser.select',
      version: '1.0.0',
      description: 'Select an option in a select element from the current snapshot.',
      kind: 'write',
      phases: BROWSER_TOOL_PHASES,
      capabilities: ['browser'],
      inputSchema: VALUE_INPUT_SCHEMA,
      outputSchema: URL_RESULT_SCHEMA,
      handler: async ({ input }) =>
        toResult(await session.select(input.ref, input.value), (value) => ({ url: value.url })),
    }),

    defineTool<{ kind: string; ref?: string; text?: string }, AssertOutput>({
      name: 'browser.assert',
      version: '1.0.0',
      description: 'Assert a visible element or page text against the current page state.',
      kind: 'read',
      phases: BROWSER_TOOL_PHASES,
      capabilities: ['browser'],
      inputSchema: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['visible', 'hidden', 'text-contains', 'text-absent'],
          },
          ref: { type: 'string' },
          text: { type: 'string' },
        },
        required: ['kind'],
      },
      outputSchema: {
        type: 'object',
        properties: { kind: { type: 'string' } },
        required: ['kind'],
      },
      handler: async ({ input }) =>
        toResult(
          await session.assert({
            kind: input.kind as 'visible' | 'hidden' | 'text-contains' | 'text-absent',
            ref: input.ref,
            text: input.text,
          }),
          (value) => ({ kind: value.kind }),
        ),
    }),

    defineTool<Record<string, never>, ScreenshotOutput>({
      name: 'browser.screenshot',
      version: '1.0.0',
      description: 'Save a screenshot of the current page and return its evidence reference.',
      kind: 'read',
      phases: BROWSER_TOOL_PHASES,
      capabilities: ['browser'],
      inputSchema: { type: 'object', properties: {} },
      outputSchema: {
        type: 'object',
        properties: { ref: { type: 'string' }, url: { type: 'string' } },
        required: ['ref', 'url'],
      },
      handler: async () =>
        toResult(await session.screenshot(), (value) => ({ ref: value.ref, url: value.url })),
    }),
  ]

  return tools.map((tool) => ({ ...tool, handler: guardedHandler(session, tool) }))
}

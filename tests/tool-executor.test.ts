import { describe, expect, it } from 'vitest'
import { setImmediate } from 'node:timers/promises'

import type { RunContext } from '../src/domain/context.js'
import type { ToolCallEvent } from '../src/domain/events.js'
import { defineTool, type ToolCapability, type ToolPhase } from '../src/domain/tool.js'
import { createMemoryAdapter } from '../src/tools/adapters/memory.js'
import { createEventLog } from '../src/harness/event-log.js'
import { createOfflineRuntime } from '../src/harness/offline-runtime.js'
import { createToolExecutor } from '../src/tools/executor.js'
import { createToolRegistry } from '../src/tools/registry.js'

interface NoteInput {
  path: string
}

interface NoteOutput {
  path: string
  note: string
  error?: string
}

const context: RunContext = {
  runId: 'run-1',
  sessionId: 'session-1',
  caseId: 'case-1',
  phase: 'explore',
  capabilities: ['read:project'],
}

function noteTool(options: {
  phases?: readonly ToolPhase[]
  capabilities?: readonly ToolCapability[]
  handler?: (input: NoteInput) => Promise<unknown>
} = {}) {
  const calls: NoteInput[] = []
  const tool = defineTool<NoteInput, NoteOutput>({
    name: 'sample.read-note',
    version: '1.0.0',
    kind: 'read',
    phases: options.phases ?? ['plan', 'explore'],
    capabilities: options.capabilities ?? ['read:project'],
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        note: { type: 'string' },
        error: { type: 'string' },
      },
      required: ['path', 'note'],
    },
    handler: async ({ input }) => {
      calls.push({ path: input.path })
      if (options.handler) {
        return (await options.handler(input)) as { output: NoteOutput }
      }
      return { output: { path: input.path, note: 'hello' } }
    },
  })

  const registry = createToolRegistry()
  registry.register(tool)
  return { tool, registry, calls }
}

describe('createToolExecutor', () => {
  it('returns a contract-shaped result and brackets the call with events', async () => {
    const { registry } = noteTool()
    const events: ToolCallEvent[] = []
    let clock = 1000
    const executor = createToolExecutor({
      registry,
      emit: (event) => events.push(event),
      now: () => clock,
      nextCallId: () => 'call-1',
    })

    const pending = executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })
    clock = 1007
    const result = await pending

    expect(result).toEqual({
      status: 'ok',
      callId: 'call-1',
      tool: 'sample.read-note',
      version: '1.0.0',
      durationMs: 7,
      output: { path: 'a.ts', note: 'hello' },
      evidence: [],
    })
    expect(events).toEqual([
      {
        type: 'tool.call.started',
        callId: 'call-1',
        tool: 'sample.read-note',
        version: '1.0.0',
        runId: 'run-1',
        sessionId: 'session-1',
        caseId: 'case-1',
        phase: 'explore',
        at: 1000,
      },
      {
        type: 'tool.call.finished',
        callId: 'call-1',
        tool: 'sample.read-note',
        version: '1.0.0',
        runId: 'run-1',
        sessionId: 'session-1',
        caseId: 'case-1',
        phase: 'explore',
        at: 1007,
        status: 'ok',
        durationMs: 7,
      },
    ])
  })

  it('rejects invalid input without calling the handler', async () => {
    const { registry, calls } = noteTool()
    const events: ToolCallEvent[] = []
    const executor = createToolExecutor({ registry, emit: (event) => events.push(event) })

    const result = await executor.execute({ tool: 'sample.read-note', input: {}, context })

    expect(result).toMatchObject({
      status: 'error',
      tool: 'sample.read-note',
      version: '1.0.0',
      error: {
        code: 'INVALID_PARAMS',
        message: 'invalid input for tool "sample.read-note"',
        retryable: false,
        details: { issues: [{ path: '$.path', message: 'missing required property "path"' }] },
      },
    })
    expect(calls).toEqual([])
    expect(events.at(-1)).toMatchObject({
      type: 'tool.call.finished',
      status: 'error',
      errorCode: 'INVALID_PARAMS',
    })
  })

  it('rejects a phase the tool is not allowed in', async () => {
    const { registry, calls } = noteTool({ phases: ['plan'] })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'PHASE_NOT_ALLOWED',
        message: 'tool "sample.read-note" is not allowed in phase "explore"',
        retryable: false,
        details: { phase: 'explore', allowedPhases: ['plan'] },
      },
    })
    expect(calls).toEqual([])
  })

  it('rejects a call when the session lacks a required capability', async () => {
    const { registry, calls } = noteTool({ capabilities: ['read:project', 'browser'] })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'MISSING_CAPABILITY',
        message: 'tool "sample.read-note" requires capabilities: browser',
        retryable: false,
        details: { missing: ['browser'] },
      },
    })
    expect(calls).toEqual([])
  })

  it('reports a call cancelled before it starts without calling the handler', async () => {
    const { registry, calls } = noteTool()
    const controller = new AbortController()
    controller.abort()
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({
      tool: 'sample.read-note',
      input: { path: 'a.ts' },
      context,
      signal: controller.signal,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: { code: 'CANCELLED', message: 'tool call was cancelled', retryable: false },
    })
    expect(calls).toEqual([])
  })

  it('reports a call cancelled while the handler is still running', async () => {
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { registry } = noteTool({
      handler: async () => {
        await gate
        return { output: { path: 'a.ts', note: 'late' } }
      },
    })
    const controller = new AbortController()
    const executor = createToolExecutor({ registry })

    const pending = executor.execute({
      tool: 'sample.read-note',
      input: { path: 'a.ts' },
      context,
      signal: controller.signal,
    })
    controller.abort()
    const result = await pending

    expect(result).toMatchObject({ status: 'error', error: { code: 'CANCELLED' } })
    release()
  })

  it('reports cancelled when the handler aborts after producing output', async () => {
    const controller = new AbortController()
    const { registry } = noteTool({
      handler: async () => {
        controller.abort()
        return { output: { path: 'a.ts', note: 'done' } }
      },
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({
      tool: 'sample.read-note',
      input: { path: 'a.ts' },
      context,
      signal: controller.signal,
    })

    expect(result).toMatchObject({ status: 'error', error: { code: 'CANCELLED' } })
  })

  it('finishes a cancelled call before a handler that synchronously aborts settles', async () => {
    const controller = new AbortController()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { registry } = noteTool({
      handler: async () => {
        controller.abort()
        await gate
        return { output: { path: 'a.ts', note: 'late' } }
      },
    })
    const log = createEventLog()
    const executor = createToolExecutor({ registry, emit: log.emit })
    const pending = executor.execute({
      tool: 'sample.read-note',
      input: { path: 'a.ts' },
      context,
      signal: controller.signal,
    })

    try {
      await expect(Promise.race([pending, setImmediate('handler still pending')])).resolves.toMatchObject({
        status: 'error',
        error: { code: 'CANCELLED' },
      })
    } finally {
      release()
      await pending
    }

    expect(log.pairing()).toMatchObject({
      unpaired: [],
      pairs: [{
        started: { type: 'tool.call.started', runId: 'run-1', sessionId: 'session-1', caseId: 'case-1' },
        finished: { type: 'tool.call.finished', status: 'error', errorCode: 'CANCELLED' },
      }],
    })
    expect(log.events()).toHaveLength(2)
  })

  it('prefers cancellation over a handler failure when the signal aborts first', async () => {
    const controller = new AbortController()
    const { registry } = noteTool({
      handler: async () => {
        controller.abort()
        throw new Error('boom')
      },
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({
      tool: 'sample.read-note',
      input: { path: 'a.ts' },
      context,
      signal: controller.signal,
    })

    expect(result).toMatchObject({ status: 'error', error: { code: 'CANCELLED' } })
  })

  it('normalizes a handler that throws a non-Error value', async () => {
    const { registry } = noteTool({
      handler: async () => {
        throw 'boom'
      },
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({
      status: 'error',
      error: { code: 'HANDLER_FAILED', message: 'tool "sample.read-note" handler failed: boom' },
    })
  })

  it('returns HANDLER_FAILED and finishes the call when the thrown value cannot be converted to text', async () => {
    const { registry } = noteTool({
      handler: async () => {
        throw Object.create(null)
      },
    })
    const log = createEventLog()
    const executor = createToolExecutor({ registry, emit: log.emit })

    await expect(executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context }))
      .resolves.toMatchObject({ status: 'error', error: { code: 'HANDLER_FAILED', retryable: true } })
    expect(log.pairing()).toMatchObject({
      unpaired: [],
      pairs: [{ finished: { status: 'error', errorCode: 'HANDLER_FAILED' } }],
    })
  })

  it('passes handler evidence through to the caller', async () => {
    const tool = defineTool<{ path: string }, { path: string }>({
      name: 'sample.with-evidence',
      version: '1.0.0',
      kind: 'read',
      phases: ['explore'],
      capabilities: ['read:project'],
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      outputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      handler: async ({ input }) => ({
        output: { path: input.path },
        evidence: [{ kind: 'file', ref: 'runs/run-1/notes.txt' }],
      }),
    })
    const registry = createToolRegistry()
    registry.register(tool)
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.with-evidence', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({
      status: 'ok',
      output: { path: 'a.ts' },
      evidence: [{ kind: 'file', ref: 'runs/run-1/notes.txt' }],
    })
  })

  it('keeps a successful result whose diagnostic error field is unset', async () => {
    const { registry } = noteTool({
      handler: async (input) => ({
        output: { path: input.path, note: 'hello' },
        error: undefined,
      }),
    })
    const log = createEventLog()
    const executor = createToolExecutor({ registry, emit: log.emit })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({
      status: 'ok',
      output: { path: 'a.ts', note: 'hello' },
      evidence: [],
    })
    expect(log.pairing()).toMatchObject({
      unpaired: [],
      pairs: [{ finished: { status: 'ok' } }],
    })
  })

  it('keeps a successful result whose diagnostic error field is populated', async () => {
    const { registry } = noteTool({
      handler: async (input) => ({
        output: { path: input.path, note: 'hello' },
        error: { code: 'DEPRECATION', message: 'legacy field' },
      }),
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({ status: 'ok', output: { path: 'a.ts', note: 'hello' } })
  })

  it('keeps a successful result whose output contains an error field', async () => {
    const { registry } = noteTool({
      handler: async (input) => ({
        output: { path: input.path, note: 'hello', error: 'nested diagnostic' },
      }),
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({
      status: 'ok',
      output: { path: 'a.ts', note: 'hello', error: 'nested diagnostic' },
    })
  })

  it('prefers a present output over a failure marker in the same result', async () => {
    const { registry } = noteTool({
      handler: async (input) => ({
        output: { path: input.path, note: 'hello' },
        status: 'error',
        error: { code: 'INVALID_PARAMS', message: 'contradictory', retryable: false },
      }),
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({ status: 'ok', output: { path: 'a.ts', note: 'hello' } })
  })

  it('returns an explicitly marked handler failure with its evidence', async () => {
    const tool = defineTool<{ path: string }, { path: string }>({
      name: 'sample.rejecting',
      version: '1.0.0',
      kind: 'read',
      phases: ['explore'],
      capabilities: ['read:project'],
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
      outputSchema: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
      handler: async () => ({
        status: 'error',
        error: {
          code: 'INVALID_PARAMS',
          message: 'path is outside the project',
          retryable: false,
          details: { reason: 'outside-project' },
        },
        evidence: [{ kind: 'screenshot', ref: 'runs/run-1/outside.png' }],
      }),
    })
    const registry = createToolRegistry()
    registry.register(tool)
    const log = createEventLog()
    const executor = createToolExecutor({ registry, emit: log.emit })

    const result = await executor.execute({
      tool: 'sample.rejecting',
      input: { path: '../a.ts' },
      context,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        message: 'path is outside the project',
        retryable: false,
        details: { reason: 'outside-project' },
      },
      evidence: [{ kind: 'screenshot', ref: 'runs/run-1/outside.png' }],
    })
    expect(result).not.toHaveProperty('output')
    expect(log.events()).toHaveLength(2)
    expect(log.pairing()).toMatchObject({
      unpaired: [],
      pairs: [{ finished: { status: 'error', errorCode: 'INVALID_PARAMS' } }],
    })
  })

  it('omits evidence from a handler failure that does not carry any', async () => {
    const { registry } = noteTool({
      handler: async () => ({
        status: 'error',
        error: {
          code: 'INVALID_PARAMS',
          message: 'no project selected',
          retryable: false,
        },
      }),
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({ status: 'error', error: { code: 'INVALID_PARAMS' } })
    expect(result).not.toHaveProperty('evidence')
  })

  it('validates the shape of an explicit handler failure', async () => {
    const { registry } = noteTool({
      handler: async () => ({
        status: 'error',
        error: { code: 'NOT_A_TOOL_ERROR', message: 'malformed', retryable: false },
      }),
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'OUTPUT_INVALID',
        details: { issues: [{ path: '$', message: 'expected object' }] },
      },
    })
  })

  it('rejects non-array failure evidence through the output-validation path', async () => {
    const { registry } = noteTool({
      handler: async () => ({
        status: 'error',
        error: { code: 'INVALID_PARAMS', message: 'bad evidence', retryable: false },
        evidence: 'runs/run-1/failure.png',
      }),
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({ status: 'error', error: { code: 'OUTPUT_INVALID' } })
  })

  it('rejects failure evidence entries with an unknown kind', async () => {
    const { registry } = noteTool({
      handler: async () => ({
        status: 'error',
        error: { code: 'INVALID_PARAMS', message: 'bad evidence', retryable: false },
        evidence: [{ kind: 'video', ref: 'runs/run-1/failure.webm' }],
      }),
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({ status: 'error', error: { code: 'OUTPUT_INVALID' } })
  })

  it('keeps an error-only legacy result on the output-validation path', async () => {
    const { registry } = noteTool({
      handler: async () => ({
        error: {
          code: 'INVALID_PARAMS',
          message: 'path is outside the project',
          retryable: false,
        },
      }),
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({ status: 'error', error: { code: 'OUTPUT_INVALID' } })
  })

  it('prefers cancellation over an explicit handler failure', async () => {
    const controller = new AbortController()
    const { registry } = noteTool({
      handler: async () => {
        controller.abort()
        return {
          status: 'error',
          error: { code: 'INVALID_PARAMS', message: 'late failure', retryable: false },
          evidence: [{ kind: 'screenshot', ref: 'runs/run-1/late.png' }],
        }
      },
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({
      tool: 'sample.read-note',
      input: { path: 'a.ts' },
      context,
      signal: controller.signal,
    })

    expect(result).toMatchObject({ status: 'error', error: { code: 'CANCELLED' } })
    expect(result).not.toHaveProperty('evidence')
  })

  it('wraps a throwing handler as a retryable failure', async () => {
    const { registry } = noteTool({
      handler: async () => {
        throw new Error('disk unavailable')
      },
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'HANDLER_FAILED',
        message: 'tool "sample.read-note" handler failed: disk unavailable',
        retryable: true,
        details: { cause: 'disk unavailable' },
      },
    })
  })

  it('rejects output that does not match the declared schema', async () => {
    const { registry } = noteTool({
      handler: async () => ({ output: { path: 42 } }),
    })
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'OUTPUT_INVALID',
        message: 'tool "sample.read-note" produced output that does not match its schema',
        retryable: false,
        details: {
          issues: [
            { path: '$.path', message: 'expected string' },
            { path: '$.note', message: 'missing required property "note"' },
          ],
        },
      },
    })
  })

  it('returns OUTPUT_INVALID and finishes the call when a handler returns no result', async () => {
    const { registry } = noteTool({ handler: async () => undefined })
    const log = createEventLog()
    const executor = createToolExecutor({ registry, emit: log.emit })

    await expect(executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context }))
      .resolves.toMatchObject({
        status: 'error',
        error: { code: 'OUTPUT_INVALID', details: { issues: [{ path: '$', message: 'expected object' }] } },
      })
    expect(log.pairing()).toMatchObject({
      unpaired: [],
      pairs: [{ finished: { status: 'error', errorCode: 'OUTPUT_INVALID' } }],
    })
  })

  it('reports an unknown tool without emitting call events', async () => {
    const { registry } = noteTool()
    const events: ToolCallEvent[] = []
    const executor = createToolExecutor({ registry, emit: (event) => events.push(event) })

    const result = await executor.execute({ tool: 'sample.missing', input: {}, context })

    expect(result).toEqual({
      status: 'error',
      callId: expect.stringMatching(/^call-\d+$/),
      tool: 'sample.missing',
      version: 'unknown',
      durationMs: 0,
      error: {
        code: 'UNKNOWN_TOOL',
        message: 'unknown tool "sample.missing"',
        retryable: false,
        details: { name: 'sample.missing' },
      },
    })
    expect(events).toEqual([])
  })

  it('generates unique call ids and timestamps when no overrides are given', async () => {
    const { registry } = noteTool()
    const executor = createToolExecutor({ registry })

    const first = await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })
    const second = await executor.execute({ tool: 'sample.read-note', input: { path: 'b.ts' }, context })

    expect(first.status).toBe('ok')
    expect(second.status).toBe('ok')
    expect(first.callId).toMatch(/^call-\d+$/)
    expect(second.callId).not.toBe(first.callId)
    expect(first.durationMs).toBeGreaterThanOrEqual(0)
  })
})

describe('createMemoryAdapter', () => {
  it('reads a seeded file through the shared executor contract', async () => {
    const adapter = createMemoryAdapter({ 'notes/welcome.md': 'hello' })
    const registry = createToolRegistry()
    registry.register(adapter.tool)
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({
      tool: 'memory.read-text',
      input: { path: 'notes/welcome.md' },
      context,
    })

    expect(result).toMatchObject({
      status: 'ok',
      output: { path: 'notes/welcome.md', found: true, content: 'hello', bytes: 5 },
    })
  })

  it('reports a missing file as an empty result rather than a failure', async () => {
    const adapter = createMemoryAdapter()
    const registry = createToolRegistry()
    registry.register(adapter.tool)
    const executor = createToolExecutor({ registry })

    const result = await executor.execute({
      tool: 'memory.read-text',
      input: { path: 'notes/missing.md' },
      context,
    })

    expect(result).toMatchObject({
      status: 'ok',
      output: { path: 'notes/missing.md', found: false },
    })
    expect(adapter.files.has('notes/missing.md')).toBe(false)
  })
})

describe('call event log', () => {
  it('pairs the start and finish of successful and cancelled calls by callId', async () => {
    const log = createEventLog()
    const { registry } = noteTool()
    const controller = new AbortController()
    const executor = createToolExecutor({ registry, emit: log.emit })

    await executor.execute({ tool: 'sample.read-note', input: { path: 'a.ts' }, context })
    controller.abort()
    await executor.execute({
      tool: 'sample.read-note',
      input: { path: 'b.ts' },
      context,
      signal: controller.signal,
    })

    const { pairs, unpaired } = log.pairing()

    expect(unpaired).toEqual([])
    expect(log.events()).toHaveLength(4)
    expect(pairs).toHaveLength(2)
    expect(pairs.map((pair) => pair.finished.status)).toEqual(['ok', 'error'])
    expect(pairs.map((pair) => pair.finished.errorCode)).toEqual([undefined, 'CANCELLED'])
    for (const pair of pairs) {
      expect(pair.started.callId).toBe(pair.finished.callId)
      expect(pair.started.runId).toBe('run-1')
      expect(pair.finished.sessionId).toBe('session-1')
      expect(pair.finished.caseId).toBe('case-1')
    }
  })

  it('reports a call whose finish event never arrived as unpaired', () => {
    const log = createEventLog()

    log.emit({
      type: 'tool.call.started',
      callId: 'call-9',
      tool: 'sample.read-note',
      version: '1.0.0',
      runId: 'run-1',
      sessionId: 'session-1',
      phase: 'plan',
      at: 1,
    })

    expect(log.pairing()).toEqual({ pairs: [], unpaired: ['call-9'] })
  })
  it('passes the generated callId to the handler so evidence can be attributed to the call', async () => {
    let received: string | undefined
    const tool = defineTool<Record<string, never>, { ok: boolean }>({
      name: 'sample.evidence',
      version: '1.0.0',
      kind: 'read',
      phases: ['explore'],
      capabilities: ['read:project'],
      inputSchema: { type: 'object', properties: {} },
      outputSchema: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
      },
      handler: async ({ callId }) => {
        received = callId
        return { output: { ok: true } }
      },
    })
    const registry = createToolRegistry()
    registry.register(tool)
    const executor = createToolExecutor({ registry, nextCallId: () => 'call-evidence-1' })

    const result = await executor.execute({ tool: 'sample.evidence', input: {}, context })

    expect(result).toMatchObject({ status: 'ok', callId: 'call-evidence-1' })
    expect(received).toBe('call-evidence-1')
  })
})

describe('createOfflineRuntime', () => {
  it('returns INVALID_PARAMS when the memory tool receives an inherited path', async () => {
    const runtime = createOfflineRuntime({ files: { 'notes/welcome.md': 'hello' } })

    const result = await runtime.call('memory.read-text', Object.create({ path: 'notes/welcome.md' }), context)

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        details: { issues: [{ path: '$.path', message: 'missing required property "path"' }] },
      },
    })
  })

  it('runs the read-only sample tool offline through the shared executor', async () => {
    const runtime = createOfflineRuntime({
      files: { 'notes/welcome.md': 'hello' },
      nextCallId: () => 'call-1',
    })

    const result = await runtime.call('memory.read-text', { path: 'notes/welcome.md' }, context)

    expect(result).toMatchObject({
      status: 'ok',
      callId: 'call-1',
      tool: 'memory.read-text',
      output: { path: 'notes/welcome.md', found: true, content: 'hello', bytes: 5 },
    })

    const { pairs, unpaired } = runtime.events.pairing()
    expect(unpaired).toEqual([])
    for (const pair of pairs) {
      expect(pair).toMatchObject({
        callId: 'call-1',
        started: { runId: 'run-1', sessionId: 'session-1', caseId: 'case-1', phase: 'explore' },
        finished: { status: 'ok' },
      })
    }
    expect(pairs).toHaveLength(1)
  })

  it('records a cancelled call in the same log', async () => {
    const runtime = createOfflineRuntime({ files: { 'notes/welcome.md': 'hello' } })
    const controller = new AbortController()
    controller.abort()

    const result = await runtime.call(
      'memory.read-text',
      { path: 'notes/welcome.md' },
      context,
      controller.signal,
    )

    expect(result).toMatchObject({ status: 'error', error: { code: 'CANCELLED' } })

    const { pairs, unpaired } = runtime.events.pairing()
    expect(unpaired).toEqual([])
    expect(pairs.map((pair) => pair.finished)).toMatchObject([
      { status: 'error', errorCode: 'CANCELLED' },
    ])
  })
})

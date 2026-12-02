import { describe, expect, it } from 'vitest'

import { defineTool, type ToolDefinition } from '../src/domain/tool.js'
import { createToolRegistry } from '../src/tools/registry.js'

function sampleTool(overrides: { name?: string; version?: string; description?: string } = {}): ToolDefinition {
  return defineTool<{ path: string }, { path: string; content: string }>({
    name: overrides.name ?? 'sample.read-note',
    version: overrides.version ?? '1.0.0',
    description: overrides.description,
    kind: 'read',
    phases: ['plan', 'explore'],
    capabilities: ['read:project'],
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
    outputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
    handler: async ({ input }) => ({ output: { path: input.path, content: 'note' } }),
  })
}

describe('createToolRegistry', () => {
  it('resolves a registered tool by name', () => {
    const tool = sampleTool()
    const registry = createToolRegistry()

    expect(registry.register(tool)).toEqual({ ok: true, tool })

    expect(registry.get('sample.read-note')).toMatchObject({
      name: 'sample.read-note',
      version: '1.0.0',
      kind: 'read',
      phases: ['plan', 'explore'],
      capabilities: ['read:project'],
    })
  })

  it('reports an unknown tool name instead of inventing a definition', () => {
    const registry = createToolRegistry()

    expect(registry.get('sample.missing')).toBeUndefined()
    expect(registry.has('sample.missing')).toBe(false)
  })

  it('lists tools in registration order', () => {
    const registry = createToolRegistry()
    registry.register(sampleTool({ name: 'sample.first' }))
    registry.register(sampleTool({ name: 'sample.second' }))

    expect(registry.list().map((tool) => tool.name)).toEqual(['sample.first', 'sample.second'])
    expect(registry.has('sample.first')).toBe(true)
  })

  it('rejects a duplicate name with a structured error', () => {
    const registry = createToolRegistry()
    registry.register(sampleTool({ version: '1.0.0' }))

    const result = registry.register(sampleTool({ version: '2.0.0' }))

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'TOOL_ALREADY_REGISTERED',
        message: 'tool "sample.read-note" is already registered',
        retryable: false,
        details: { name: 'sample.read-note', registeredVersion: '1.0.0' },
      },
    })
  })

  it('keeps the original registration usable after a duplicate', () => {
    const registry = createToolRegistry()
    registry.register(sampleTool({ version: '1.0.0', description: 'first' }))
    registry.register(sampleTool({ version: '2.0.0', description: 'second' }))

    expect(registry.list()).toHaveLength(1)
    expect(registry.get('sample.read-note')).toMatchObject({ version: '1.0.0', description: 'first' })
  })
})

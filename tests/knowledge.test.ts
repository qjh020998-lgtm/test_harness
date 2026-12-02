import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import type { RunContext } from '../src/domain/context.js'
import type { KnowledgeBase, KnowledgeRef } from '../src/domain/knowledge.js'
import {
  createKnowledgeTools,
  KNOWLEDGE_LOOKUP_TOOL,
  KNOWLEDGE_MAP_PATHS_TOOL,
} from '../src/tools/knowledge/index.js'
import { createToolExecutor, type ToolExecutor } from '../src/tools/executor.js'
import { createToolRegistry } from '../src/tools/registry.js'

const SOURCE_PATH = 'src/tools/knowledge/samples/invite-permissions.v1.ts'
const KNOWLEDGE_VERSION = '1.0.0'

const context: RunContext = {
  runId: 'run-knowledge',
  sessionId: 'session-knowledge',
  caseId: 'case-invite-permissions',
  phase: 'plan',
  capabilities: ['read:project'],
}

function runtime(base?: KnowledgeBase): ToolExecutor {
  const tools = createKnowledgeTools(base ? { base } : {})
  const registry = createToolRegistry()
  registry.register(tools.mapPaths)
  registry.register(tools.lookup)
  return createToolExecutor({ registry })
}

function moduleRef(entryId: string): KnowledgeRef {
  return { path: SOURCE_PATH, version: KNOWLEDGE_VERSION, entryId }
}

describe('knowledge.map-paths', () => {
  it('maps repository paths to their module with a source reference', async () => {
    const executor = runtime()

    const result = await executor.execute({
      tool: KNOWLEDGE_MAP_PATHS_TOOL,
      input: { paths: ['src/members/list.ts', 'src/invite/access-policy.ts'] },
      context,
    })

    expect(result).toMatchObject({
      status: 'ok',
      tool: KNOWLEDGE_MAP_PATHS_TOOL,
      output: {
        knowledgeVersion: KNOWLEDGE_VERSION,
        matches: [
          { path: 'src/members/list.ts', moduleId: 'members', ref: moduleRef('members') },
          {
            path: 'src/invite/access-policy.ts',
            moduleId: 'members',
            ref: moduleRef('members'),
          },
        ],
        gaps: [],
      },
    })
  })

  it('normalizes Windows path separators before matching', async () => {
    const executor = runtime()

    const result = await executor.execute({
      tool: KNOWLEDGE_MAP_PATHS_TOOL,
      input: { paths: ['src\\members\\list.ts'] },
      context,
    })

    expect(result).toMatchObject({
      status: 'ok',
      output: {
        matches: [{ path: 'src/members/list.ts', moduleId: 'members' }],
        gaps: [],
      },
    })
  })

  it('reports an unmapped path as an explicit gap', async () => {
    const executor = runtime()

    const result = await executor.execute({
      tool: KNOWLEDGE_MAP_PATHS_TOOL,
      input: { paths: ['docs/readme.md'] },
      context,
    })

    expect(result).toMatchObject({
      status: 'ok',
      output: {
        matches: [],
        gaps: [{ code: 'UNMAPPED_PATH', key: 'docs/readme.md' }],
      },
    })
    if (result.status !== 'ok') return
    const output = result.output as { gaps: readonly { message: string }[] }
    expect(output.gaps[0]?.message).toContain('docs/readme.md')
  })

  it('matches modules declared with a trailing slash or an exact file path', async () => {
    const base: KnowledgeBase = {
      version: 'test-1',
      sourcePath: 'tests/fixtures/knowledge/custom.ts',
      roles: ['admin'],
      modules: [
        { id: 'docs', title: 'Docs', paths: ['docs/'], journeyIds: [] },
        { id: 'root-file', title: 'Root file', paths: ['README.md'], journeyIds: [] },
      ],
      rules: [],
    }
    const executor = runtime(base)

    const result = await executor.execute({
      tool: KNOWLEDGE_MAP_PATHS_TOOL,
      input: { paths: ['docs/guide.md', 'README.md'] },
      context,
    })

    expect(result).toMatchObject({
      status: 'ok',
      output: {
        knowledgeVersion: 'test-1',
        matches: [
          {
            path: 'docs/guide.md',
            moduleId: 'docs',
            ref: { path: 'tests/fixtures/knowledge/custom.ts', version: 'test-1', entryId: 'docs' },
          },
          {
            path: 'README.md',
            moduleId: 'root-file',
            ref: {
              path: 'tests/fixtures/knowledge/custom.ts',
              version: 'test-1',
              entryId: 'root-file',
            },
          },
        ],
        gaps: [],
      },
    })
  })

  it('reports invalid input through the unified entry', async () => {
    const executor = runtime()

    const result = await executor.execute({
      tool: KNOWLEDGE_MAP_PATHS_TOOL,
      input: { paths: 'src/members/list.ts' },
      context,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        details: { issues: [{ path: '$.paths', message: 'expected array' }] },
      },
    })
  })
})

describe('knowledge.lookup', () => {
  it('returns the role rules for a module with source references', async () => {
    const executor = runtime()

    const result = await executor.execute({
      tool: KNOWLEDGE_LOOKUP_TOOL,
      input: { moduleId: 'members' },
      context,
    })

    expect(result).toMatchObject({
      status: 'ok',
      tool: KNOWLEDGE_LOOKUP_TOOL,
      output: {
        knowledgeVersion: KNOWLEDGE_VERSION,
        module: {
          id: 'members',
          title: 'Members and invitations',
          journeyIds: ['members.invite'],
          ref: moduleRef('members'),
        },
        rules: [
          {
            id: 'members.invite.admin-allowed',
            moduleId: 'members',
            journeyId: 'members.invite',
            role: 'admin',
            condition: 'An admin opens the members page.',
            expected:
              'The admin can submit an invite and the member list shows the email as pending.',
            ref: moduleRef('members.invite.admin-allowed'),
          },
          {
            id: 'members.invite.member-denied',
            moduleId: 'members',
            journeyId: 'members.invite',
            role: 'member',
            condition: 'A regular member opens the members page.',
            expected: 'No invite entry point is visible to the member.',
            ref: moduleRef('members.invite.member-denied'),
          },
        ],
        gaps: [],
      },
    })
  })

  it('filters the rules to the requested role', async () => {
    const executor = runtime()

    const result = await executor.execute({
      tool: KNOWLEDGE_LOOKUP_TOOL,
      input: { moduleId: 'members', role: 'admin' },
      context,
    })

    expect(result).toMatchObject({
      status: 'ok',
      output: {
        rules: [{ id: 'members.invite.admin-allowed', role: 'admin' }],
        gaps: [],
      },
    })
  })

  it('reports an unknown module as an explicit gap', async () => {
    const executor = runtime()

    const result = await executor.execute({
      tool: KNOWLEDGE_LOOKUP_TOOL,
      input: { moduleId: 'billing' },
      context,
    })

    expect(result).toMatchObject({
      status: 'ok',
      output: {
        rules: [],
        gaps: [{ code: 'UNKNOWN_MODULE', key: 'billing' }],
      },
    })
    if (result.status !== 'ok') return
    const output = result.output as { module?: unknown; gaps: readonly { message: string }[] }
    expect(output.module).toBeUndefined()
    expect(output.gaps[0]?.message).toContain('billing')
  })

  it('reports an unknown role as an explicit gap', async () => {
    const executor = runtime()

    const result = await executor.execute({
      tool: KNOWLEDGE_LOOKUP_TOOL,
      input: { moduleId: 'members', role: 'guest' },
      context,
    })

    expect(result).toMatchObject({
      status: 'ok',
      output: {
        module: { id: 'members' },
        rules: [],
        gaps: [{ code: 'UNKNOWN_ROLE', key: 'guest' }],
      },
    })
  })

  it('reports a gap when a known role has no rule for the module', async () => {
    const base: KnowledgeBase = {
      version: 'test-2',
      sourcePath: 'tests/fixtures/knowledge/partial.ts',
      roles: ['admin', 'member'],
      modules: [
        {
          id: 'members',
          title: 'Members',
          paths: ['src/members'],
          journeyIds: ['members.invite'],
        },
        { id: 'billing', title: 'Billing', paths: ['src/billing'], journeyIds: [] },
      ],
      rules: [
        {
          id: 'members.invite.admin-allowed',
          moduleId: 'members',
          journeyId: 'members.invite',
          role: 'admin',
          condition: 'An admin opens the members page.',
          expected: 'The admin can invite.',
        },
      ],
    }
    const executor = runtime(base)

    const member = await executor.execute({
      tool: KNOWLEDGE_LOOKUP_TOOL,
      input: { moduleId: 'members', role: 'member' },
      context,
    })

    expect(member).toMatchObject({
      status: 'ok',
      output: {
        module: { id: 'members' },
        rules: [],
        gaps: [{ code: 'NO_RULES_FOR_ROLE', key: 'member' }],
      },
    })

    const empty = await executor.execute({
      tool: KNOWLEDGE_LOOKUP_TOOL,
      input: { moduleId: 'billing' },
      context,
    })

    expect(empty).toMatchObject({
      status: 'ok',
      output: {
        module: { id: 'billing' },
        rules: [],
        gaps: [{ code: 'NO_RULES_FOR_ROLE', key: 'billing' }],
      },
    })
  })

  it('points every reference at a source file that defines the entry', async () => {
    const executor = runtime()

    const result = await executor.execute({
      tool: KNOWLEDGE_LOOKUP_TOOL,
      input: { moduleId: 'members' },
      context,
    })

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    const output = result.output as { module: { ref: KnowledgeRef }; rules: readonly { ref: KnowledgeRef }[] }
    const refs = [output.module.ref, ...output.rules.map((rule) => rule.ref)]

    for (const ref of refs) {
      const sourceFile = path.resolve(ref.path)
      expect(existsSync(sourceFile)).toBe(true)
      expect(ref.version).toBe(KNOWLEDGE_VERSION)
      expect(readFileSync(sourceFile, 'utf8')).toContain(ref.entryId)
    }
  })

  it('reports invalid input through the unified entry', async () => {
    const executor = runtime()

    const result = await executor.execute({
      tool: KNOWLEDGE_LOOKUP_TOOL,
      input: { moduleId: 7 },
      context,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        details: { issues: [{ path: '$.moduleId', message: 'expected string' }] },
      },
    })
  })
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { RunContext } from '../src/domain/context.js'
import type { ToolCallEvent } from '../src/domain/events.js'
import { createChangesTool, CHANGES_DIFF_TOOL, parseNameStatus } from '../src/tools/changes/index.js'
import { createToolExecutor, type ToolExecutor } from '../src/tools/executor.js'
import { createToolRegistry } from '../src/tools/registry.js'
import {
  createCopyChangeRepo,
  createGitlinkChangeRepo,
  createInvitePrRepo,
  createUnrelatedHistoryRepo,
  INVITE_PR,
  type InvitePrRepo,
} from './fixtures/changes/invite-pr.js'

const context: RunContext = {
  runId: 'run-changes',
  sessionId: 'session-changes',
  caseId: 'case-invite-permissions',
  phase: 'explore',
  capabilities: ['read:project'],
}

interface Runtime {
  readonly executor: ToolExecutor
  readonly events: ToolCallEvent[]
}

function runtimeFor(projectRoot: string): Runtime {
  const registry = createToolRegistry()
  const registered = registry.register(createChangesTool({ projectRoot }))
  if (!registered.ok) throw new Error(`failed to register ${CHANGES_DIFF_TOOL}`)

  const events: ToolCallEvent[] = []
  let sequence = 0
  const executor = createToolExecutor({
    registry,
    emit: (event) => events.push(event),
    nextCallId: () => {
      sequence += 1
      return `changes-call-${sequence}`
    },
  })
  return { executor, events }
}

describe('changes.diff', () => {
  let tempRoot: string
  let repo: InvitePrRepo

  beforeAll(() => {
    tempRoot = mkdtempSync(path.join(tmpdir(), 'testagent-changes-'))
    repo = createInvitePrRepo(path.join(tempRoot, 'invite-pr'))
  }, 30_000)

  afterAll(() => {
    rmSync(tempRoot, { recursive: true, force: true })
  })

  it('reads the PR change set from the merge base to head', async () => {
    const { executor } = runtimeFor(repo.root)

    const result = await executor.execute({
      tool: CHANGES_DIFF_TOOL,
      input: { base: INVITE_PR.baseRef, head: INVITE_PR.headRef },
      context,
    })

    expect(result).toEqual({
      status: 'ok',
      callId: 'changes-call-1',
      tool: CHANGES_DIFF_TOOL,
      version: '1.0.0',
      durationMs: expect.any(Number),
      output: {
        projectRoot: path.resolve(repo.root),
        base: { ref: 'main', sha: 'a34bdb873351e3be52a3d81b7794deed9293169f' },
        head: {
          ref: 'feature/invite-permissions',
          sha: 'dbeadc867fb3da7fe82e7a492f2615910fc0c8a9',
        },
        mergeBase: '42e00746a28e820c5d733c3cbed147c7b737859a',
        changes: [
          {
            status: 'renamed',
            gitStatus: 'R100',
            path: 'src/invite/access-policy.ts',
            oldPath: 'src/invite/permissions.ts',
            similarity: 100,
          },
          { status: 'added', gitStatus: 'A', path: 'src/invite/audience.ts' },
          { status: 'deleted', gitStatus: 'D', path: 'src/invite/legacy.ts' },
          { status: 'modified', gitStatus: 'M', path: 'src/members/list.ts' },
        ],
      },
      evidence: [],
    })
  })

  it('excludes changes that only landed on the base after branching', async () => {
    const { executor } = runtimeFor(repo.root)

    const result = await executor.execute({
      tool: CHANGES_DIFF_TOOL,
      input: { base: INVITE_PR.baseRef, head: INVITE_PR.headRef },
      context,
    })

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    const output = result.output as { changes: readonly { path: string }[] }
    expect(output.changes.map((change) => change.path)).not.toContain('README.md')
  })

  it('defaults the project root to the configured project', async () => {
    const { executor } = runtimeFor(repo.root)

    const result = await executor.execute({
      tool: CHANGES_DIFF_TOOL,
      input: { base: INVITE_PR.baseRef, head: INVITE_PR.headRef },
      context,
    })

    expect(result).toMatchObject({
      status: 'ok',
      output: { projectRoot: path.resolve(repo.root) },
    })
  })

  it('rejects a request for a project outside the configured scope', async () => {
    const { executor } = runtimeFor(repo.root)
    const outside = path.join(tempRoot, 'another-project')

    const result = await executor.execute({
      tool: CHANGES_DIFF_TOOL,
      input: { projectRoot: outside, base: INVITE_PR.baseRef, head: INVITE_PR.headRef },
      context,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        retryable: false,
        details: {
          reason: 'project-outside-scope',
          projectRoot: path.resolve(outside),
          allowedRoot: path.resolve(repo.root),
        },
      },
    })
    expect(result).not.toHaveProperty('evidence')
  })

  it('rejects a subdirectory offered as the project root', async () => {
    const subdirectory = path.join(repo.root, 'src')
    const { executor } = runtimeFor(subdirectory)

    const result = await executor.execute({
      tool: CHANGES_DIFF_TOOL,
      input: { base: INVITE_PR.baseRef, head: INVITE_PR.headRef },
      context,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        retryable: false,
        details: { reason: 'project-not-a-repository' },
      },
    })
  })

  it('rejects a project root that is not a Git repository', async () => {
    const empty = path.join(tempRoot, 'not-a-repository')
    mkdirSync(empty, { recursive: true })
    const { executor } = runtimeFor(empty)

    const result = await executor.execute({
      tool: CHANGES_DIFF_TOOL,
      input: { base: 'main', head: 'main' },
      context,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        retryable: false,
        details: { reason: 'project-not-a-repository' },
      },
    })
  })

  it('rejects an unknown revision instead of diffing an empty tree', async () => {
    const { executor } = runtimeFor(repo.root)

    const result = await executor.execute({
      tool: CHANGES_DIFF_TOOL,
      input: { base: 'missing-base', head: INVITE_PR.headRef },
      context,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        retryable: false,
        details: { reason: 'unknown-revision', ref: 'missing-base' },
      },
    })
  })

  it('rejects an unknown head revision', async () => {
    const { executor } = runtimeFor(repo.root)

    const result = await executor.execute({
      tool: CHANGES_DIFF_TOOL,
      input: { base: INVITE_PR.baseRef, head: 'missing-head' },
      context,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        retryable: false,
        details: { reason: 'unknown-revision', ref: 'missing-head' },
      },
    })
  })

  it('rejects revisions that have no merge base', async () => {
    const unrelated = createUnrelatedHistoryRepo(path.join(tempRoot, 'unrelated'))
    const { executor } = runtimeFor(unrelated.root)

    const result = await executor.execute({
      tool: CHANGES_DIFF_TOOL,
      input: { base: unrelated.baseRef, head: unrelated.headRef },
      context,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        retryable: false,
        details: { reason: 'no-merge-base' },
      },
    })
  }, 30_000)

  it('reports invalid input through the unified entry', async () => {
    const { executor } = runtimeFor(repo.root)

    const result = await executor.execute({
      tool: CHANGES_DIFF_TOOL,
      input: { head: INVITE_PR.headRef },
      context,
    })

    expect(result).toMatchObject({
      status: 'error',
      error: {
        code: 'INVALID_PARAMS',
        message: `invalid input for tool "${CHANGES_DIFF_TOOL}"`,
        retryable: false,
        details: {
          issues: [{ path: '$.base', message: 'missing required property "base"' }],
        },
      },
    })
  })

  it('records a paired call event for the diff read', async () => {
    const { executor, events } = runtimeFor(repo.root)

    await executor.execute({
      tool: CHANGES_DIFF_TOOL,
      input: { base: INVITE_PR.baseRef, head: INVITE_PR.headRef },
      context,
    })

    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({
      type: 'tool.call.started',
      callId: 'changes-call-1',
      tool: CHANGES_DIFF_TOOL,
      runId: 'run-changes',
      sessionId: 'session-changes',
      caseId: 'case-invite-permissions',
    })
    expect(events[1]).toMatchObject({
      type: 'tool.call.finished',
      callId: 'changes-call-1',
      status: 'ok',
    })
  })

  it('reports gitlink changes even when the repository ignores submodules', async () => {
    const gitlink = createGitlinkChangeRepo(path.join(tempRoot, 'gitlink'))
    const { executor } = runtimeFor(gitlink.root)

    const result = await executor.execute({
      tool: CHANGES_DIFF_TOOL,
      input: { base: gitlink.baseRef, head: gitlink.headRef },
      context,
    })

    expect(result).toMatchObject({
      status: 'ok',
      output: {
        changes: [{ status: 'modified', gitStatus: 'M', path: 'sample-component' }],
      },
    })
  }, 30_000)

  it('keeps the fixed commits when the environment requests SHA-256', () => {
    const hostileConfig = path.join(tempRoot, 'hostile.gitconfig')
    writeFileSync(
      hostileConfig,
      [
        '[commit]',
        '\tgpgsign = true',
        '[init]',
        '\tdefaultObjectFormat = sha256',
        '[core]',
        '\tautocrlf = true',
      ].join('\n'),
      'utf8',
    )

    const previousHash = process.env.GIT_DEFAULT_HASH
    const previousGlobal = process.env.GIT_CONFIG_GLOBAL
    process.env.GIT_DEFAULT_HASH = 'sha256'
    process.env.GIT_CONFIG_GLOBAL = hostileConfig

    try {
      const pinned = createInvitePrRepo(path.join(tempRoot, 'sha256-requested'))

      expect(pinned.baseSha).toBe('a34bdb873351e3be52a3d81b7794deed9293169f')
      expect(pinned.headSha).toBe('dbeadc867fb3da7fe82e7a492f2615910fc0c8a9')
      expect(pinned.mergeBaseSha).toBe('42e00746a28e820c5d733c3cbed147c7b737859a')
    } finally {
      if (previousHash === undefined) {
        delete process.env.GIT_DEFAULT_HASH
      } else {
        process.env.GIT_DEFAULT_HASH = previousHash
      }
      if (previousGlobal === undefined) {
        delete process.env.GIT_CONFIG_GLOBAL
      } else {
        process.env.GIT_CONFIG_GLOBAL = previousGlobal
      }
    }
  }, 30_000)

  it('consumes both paths of a real Git copy record', () => {
    const copy = createCopyChangeRepo(path.join(tempRoot, 'copy'))

    expect(parseNameStatus(copy.nameStatus)).toEqual([
      {
        status: 'added',
        gitStatus: 'C100',
        path: 'copied-readme.md',
        copiedFrom: 'README.md',
        similarity: 100,
      },
    ])
  }, 30_000)

  it('rejects an incomplete rename record instead of inventing a path', () => {
    expect(() => parseNameStatus('R100\0old.ts\0')).toThrow(/incomplete/i)
  })

  it('rejects an incomplete copy record instead of inventing a path', () => {
    expect(() => parseNameStatus('C100\0README.md\0')).toThrow(/incomplete/i)
  })

  it('rejects an unsupported status record', () => {
    expect(() => parseNameStatus('X\0file.ts\0')).toThrow(/unsupported/i)
  })

  it('rejects a rename record without a similarity score', () => {
    expect(() => parseNameStatus('R\0old.ts\0new.ts\0')).toThrow(/similarity/i)
  })

  it('rejects a similarity score above the Git range', () => {
    expect(() => parseNameStatus('R101\0old.ts\0new.ts\0')).toThrow(/similarity/i)
  })

  it('rejects a single-path record that is missing its path', () => {
    expect(() => parseNameStatus('M\0')).toThrow(/incomplete/i)
  })

  it('rejects a similarity score on a record that has no source path', () => {
    expect(() => parseNameStatus('M100\0file.ts\0')).toThrow(/unexpected/i)
  })

  it('returns no entries for an empty diff', () => {
    expect(parseNameStatus('')).toEqual([])
  })
})

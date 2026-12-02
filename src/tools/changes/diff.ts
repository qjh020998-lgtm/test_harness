import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import type { ChangeEntry, ChangeSet, ChangeStatus } from '../../domain/changes.js'
import type { ToolDefinition, ToolHandlerFailure, ToolHandlerResult } from '../../domain/tool.js'
import { TOOL_PHASES, defineTool } from '../../domain/tool.js'

const execFileAsync = promisify(execFile)

export const CHANGES_DIFF_TOOL = 'changes.diff'
export const CHANGES_DIFF_VERSION = '1.0.0'

export interface ChangesInput {
  /** 目标项目根目录；省略时使用工具绑定的项目。 */
  readonly projectRoot?: string
  readonly base: string
  readonly head: string
}

export interface ChangesToolOptions {
  /** 工具只能读取这个项目；它就是差异读取的边界。 */
  readonly projectRoot: string
}

interface GitOutcome {
  readonly ok: boolean
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

async function runGit(
  cwd: string,
  args: readonly string[],
  signal: AbortSignal | undefined,
): Promise<GitOutcome> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      signal,
    })
    return { ok: true, exitCode: 0, stdout, stderr: '' }
  } catch (cause) {
    const failure = cause as { code?: unknown; stdout?: unknown; stderr?: unknown }
    if (typeof failure.code !== 'number') {
      throw new Error(`git is not runnable: ${String(cause)}`)
    }
    return {
      ok: false,
      exitCode: failure.code,
      stdout: typeof failure.stdout === 'string' ? failure.stdout : '',
      stderr: typeof failure.stderr === 'string' ? failure.stderr : '',
    }
  }
}

/** 规范化已存在的路径；不存在的路径按字面解析，便于先拒绝越界请求。 */
function canonical(target: string): string {
  try {
    return realpathSync.native(target)
  } catch {
    return path.resolve(target)
  }
}

function rejection(reason: string, details: Readonly<Record<string, unknown>>): ToolHandlerFailure {
  return {
    status: 'error',
    error: {
      code: 'INVALID_PARAMS',
      message: `changes.diff rejected the request: ${reason}`,
      retryable: false,
      details: { reason, ...details },
    },
  }
}

/** 状态字母到领域状态的映射；副本与类型变化按其可观察效果归类。 */
const STATUS_BY_LETTER: Readonly<Record<string, ChangeStatus>> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  T: 'modified',
  C: 'added',
}

const STATUS_RECORD_PATTERN = /^([A-Z])(\d*)$/

/**
 * 解析 `git diff --name-status -z` 的输出。NUL 分隔后，重命名与复制条目为
 * `<letter><score>,sourcePath,targetPath`，其余为 `<letter>,path`。不完整或
 * 未知记录直接拒绝，避免拼出一条看似合法的伪变更。
 */
export function parseNameStatus(output: string): ChangeEntry[] {
  const tokens = output.split('\0').filter((token) => token.length > 0)
  const changes: ChangeEntry[] = []

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] as string
    const record = STATUS_RECORD_PATTERN.exec(token)
    if (record === null) {
      throw new Error(`unsupported git status record "${token}"`)
    }

    const letter = record[1] as string
    const score = record[2] as string
    const status = STATUS_BY_LETTER[letter]
    if (status === undefined) {
      throw new Error(`unsupported git status record "${token}"`)
    }

    if (letter === 'R' || letter === 'C') {
      if (score.length === 0) {
        throw new Error(`missing similarity score in git status record "${token}"`)
      }
      const sourcePath = tokens[index + 1]
      const targetPath = tokens[index + 2]
      if (sourcePath === undefined || targetPath === undefined) {
        throw new Error(
          `incomplete ${letter === 'R' ? 'rename' : 'copy'} record in git status output`,
        )
      }

      const similarity = Number(score)
      if (similarity > 100) {
        throw new Error(`invalid similarity score in git status record "${token}"`)
      }
      changes.push(
        letter === 'R'
          ? { status, gitStatus: token, path: targetPath, oldPath: sourcePath, similarity }
          : { status, gitStatus: token, path: targetPath, copiedFrom: sourcePath, similarity },
      )
      index += 2
      continue
    }

    if (score.length > 0) {
      throw new Error(`unexpected similarity score in git status record "${token}"`)
    }
    const path = tokens[index + 1]
    if (path === undefined) {
      throw new Error(`incomplete git status record "${token}"`)
    }

    changes.push({ status, gitStatus: token, path })
    index += 1
  }

  changes.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
  return changes
}

async function resolveRevision(
  projectRoot: string,
  ref: string,
  signal: AbortSignal | undefined,
): Promise<string | null> {
  const result = await runGit(
    projectRoot,
    ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`],
    signal,
  )
  if (!result.ok) return null
  const sha = result.stdout.trim()
  return sha.length > 0 ? sha : null
}

async function readChangeSet(
  allowedRoot: string,
  input: ChangesInput,
  signal: AbortSignal | undefined,
): Promise<ToolHandlerResult<ChangeSet>> {
  const requestedRoot =
    input.projectRoot === undefined ? allowedRoot : path.resolve(allowedRoot, input.projectRoot)

  if (path.relative(canonical(allowedRoot), canonical(requestedRoot)) !== '') {
    return rejection('project-outside-scope', {
      projectRoot: requestedRoot,
      allowedRoot,
    })
  }

  const topLevel = await runGit(requestedRoot, ['rev-parse', '--show-toplevel'], signal)
  if (!topLevel.ok) {
    return rejection('project-not-a-repository', { projectRoot: requestedRoot })
  }
  const topLevelPath = topLevel.stdout.trim()
  if (path.relative(canonical(topLevelPath), canonical(requestedRoot)) !== '') {
    return rejection('project-not-a-repository', {
      projectRoot: requestedRoot,
      topLevel: topLevelPath,
    })
  }

  const baseSha = await resolveRevision(requestedRoot, input.base, signal)
  if (baseSha === null) {
    return rejection('unknown-revision', { ref: input.base })
  }

  const headSha = await resolveRevision(requestedRoot, input.head, signal)
  if (headSha === null) {
    return rejection('unknown-revision', { ref: input.head })
  }

  const mergeBase = await runGit(requestedRoot, ['merge-base', baseSha, headSha], signal)
  if (!mergeBase.ok) {
    if (mergeBase.exitCode === 1) {
      return rejection('no-merge-base', { base: baseSha, head: headSha })
    }
    throw new Error(`git merge-base failed: ${mergeBase.stderr.trim()}`)
  }
  const mergeBaseSha = mergeBase.stdout.trim()

  const diff = await runGit(
    requestedRoot,
    [
      'diff',
      '--name-status',
      '-z',
      '-M',
      '--no-color',
      // 仓库配置 diff.ignoreSubmodules 不能隐藏固定提交间的 gitlink 变化。
      '--ignore-submodules=none',
      mergeBaseSha,
      headSha,
      '--',
    ],
    signal,
  )
  if (!diff.ok) {
    throw new Error(`git diff failed: ${diff.stderr.trim()}`)
  }

  return {
    output: {
      projectRoot: requestedRoot,
      base: { ref: input.base, sha: baseSha },
      head: { ref: input.head, sha: headSha },
      mergeBase: mergeBaseSha,
      changes: parseNameStatus(diff.stdout),
    },
  }
}

/**
 * Git 差异工具。项目根目录在注册时绑定，调用方无法读取别的项目；
 * 读取始终从 base 与 head 的合并基点到 head。
 */
export function createChangesTool(options: ChangesToolOptions): ToolDefinition {
  const allowedRoot = path.resolve(options.projectRoot)

  return defineTool<ChangesInput, ChangeSet>({
    name: CHANGES_DIFF_TOOL,
    version: CHANGES_DIFF_VERSION,
    description:
      'Read the local Git change set between the merge base of base/head and head, including renames.',
    kind: 'read',
    phases: TOOL_PHASES,
    capabilities: ['read:project'],
    inputSchema: {
      type: 'object',
      properties: {
        projectRoot: { type: 'string' },
        base: { type: 'string' },
        head: { type: 'string' },
      },
      required: ['base', 'head'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        projectRoot: { type: 'string' },
        base: {
          type: 'object',
          properties: { ref: { type: 'string' }, sha: { type: 'string' } },
          required: ['ref', 'sha'],
        },
        head: {
          type: 'object',
          properties: { ref: { type: 'string' }, sha: { type: 'string' } },
          required: ['ref', 'sha'],
        },
        mergeBase: { type: 'string' },
        changes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              status: {
                type: 'string',
                enum: ['added', 'modified', 'deleted', 'renamed'],
              },
              gitStatus: { type: 'string' },
              path: { type: 'string' },
              oldPath: { type: 'string' },
              copiedFrom: { type: 'string' },
              similarity: { type: 'integer' },
            },
            required: ['status', 'gitStatus', 'path'],
          },
        },
      },
      required: ['projectRoot', 'base', 'head', 'mergeBase', 'changes'],
    },
    handler: async ({ input, signal }) => readChangeSet(allowedRoot, input, signal),
  })
}

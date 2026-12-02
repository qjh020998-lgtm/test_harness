import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * Deterministic Git fixture for the "member invitation permissions" PR.
 *
 * The history is:
 *   main:    A (initial) ──────────────── D (docs only)
 *   feature:            └─ B (invite) ── C (rename + delete)
 *
 * `baseRef` points at D while `headRef` points at C, so the change set must be
 * read from the merge base A. The commits use fixed author/committer identities
 * and dates, so their SHAs are stable across machines and checkout paths.
 */
export const INVITE_PR = {
  baseRef: 'main',
  headRef: 'feature/invite-permissions',
  /** Commit A, the merge base of `main` and the feature branch. */
  mergeBaseSha: '42e00746a28e820c5d733c3cbed147c7b737859a',
  /** Commit D on `main`; only touches README.md. */
  baseSha: 'a34bdb873351e3be52a3d81b7794deed9293169f',
  /** Commit C on the feature branch. */
  headSha: 'dbeadc867fb3da7fe82e7a492f2615910fc0c8a9',
} as const

export interface InvitePrRepo {
  readonly root: string
  readonly baseRef: string
  readonly headRef: string
  readonly baseSha: string
  readonly headSha: string
  readonly mergeBaseSha: string
}

const AUTHOR_NAME = 'TestAgent Fixture'
const AUTHOR_EMAIL = 'fixture@example.test'

function fixtureEnv(date: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_AUTHOR_NAME: AUTHOR_NAME,
    GIT_AUTHOR_EMAIL: AUTHOR_EMAIL,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: AUTHOR_NAME,
    GIT_COMMITTER_EMAIL: AUTHOR_EMAIL,
    GIT_COMMITTER_DATE: date,
  }
}

function git(root: string, args: readonly string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    env: env ?? process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function write(root: string, relativePath: string, content: string): void {
  const target = path.join(root, relativePath)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content, 'utf8')
}

function commit(root: string, message: string, date: string): void {
  git(root, ['add', '--all'])
  git(root, ['commit', '--no-gpg-sign', '--quiet', '-m', message], fixtureEnv(date))
}

function initRepo(root: string): void {
  mkdirSync(root, { recursive: true })
  git(root, ['init', '--quiet', '--initial-branch=main'])
  // Repo-local settings keep the history independent of the machine's
  // core.autocrlf / file-mode / signing defaults.
  git(root, ['config', 'user.name', AUTHOR_NAME])
  git(root, ['config', 'user.email', AUTHOR_EMAIL])
  git(root, ['config', 'core.autocrlf', 'false'])
  git(root, ['config', 'core.fileMode', 'false'])
  git(root, ['config', 'commit.gpgsign', 'false'])
  git(root, ['config', 'tag.gpgsign', 'false'])
}

/**
 * Build the invitation PR repository under `root` and return the fixed
 * base/head/merge-base commits that callers should pass to `changes.diff`.
 */
export function createInvitePrRepo(root: string): InvitePrRepo {
  initRepo(root)

  write(
    root,
    'README.md',
    '# Invite members\n\nSample app used by the TestAgent change-set fixture.\n',
  )
  write(
    root,
    'src/members/list.ts',
    [
      'export interface Member {',
      '  readonly email: string',
      '}',
      '',
      'export const members: readonly Member[] = []',
      '',
    ].join('\n'),
  )
  write(
    root,
    'src/invite/permissions.ts',
    [
      "export type Role = 'admin' | 'member'",
      '',
      'export function canInvite(role: Role): boolean {',
      "  return role === 'admin'",
      '}',
      '',
    ].join('\n'),
  )
  write(root, 'src/invite/legacy.ts', 'export const legacyInviteFlow = false\n')
  commit(root, 'feat: initial member list', '2026-12-01T09:00:00+0000')

  git(root, ['switch', '--quiet', '--create', INVITE_PR.headRef])

  write(
    root,
    'src/members/list.ts',
    [
      'export interface Member {',
      '  readonly email: string',
      '}',
      '',
      'export const members: readonly Member[] = []',
      '',
      'export const pendingInvites: readonly string[] = []',
      '',
    ].join('\n'),
  )
  write(
    root,
    'src/invite/audience.ts',
    [
      'export function normalizeInviteEmail(email: string): string {',
      '  return email.trim().toLowerCase()',
      '}',
      '',
    ].join('\n'),
  )
  commit(root, 'feat: track pending invitations', '2026-12-01T09:10:00+0000')

  git(root, ['mv', 'src/invite/permissions.ts', 'src/invite/access-policy.ts'])
  git(root, ['rm', '--quiet', 'src/invite/legacy.ts'])
  commit(root, 'refactor: rename permission policy', '2026-12-01T09:20:00+0000')

  git(root, ['switch', '--quiet', INVITE_PR.baseRef])
  write(
    root,
    'README.md',
    '# Invite members\n\nSample app used by the TestAgent change-set fixture.\n\nLocal setup notes live in the wiki.\n',
  )
  commit(root, 'docs: add setup note', '2026-12-01T09:30:00+0000')

  const baseSha = git(root, ['rev-parse', INVITE_PR.baseRef]).trim()
  const headSha = git(root, ['rev-parse', INVITE_PR.headRef]).trim()
  const mergeBaseSha = git(root, ['merge-base', INVITE_PR.baseRef, INVITE_PR.headRef]).trim()

  return {
    root,
    baseRef: INVITE_PR.baseRef,
    headRef: INVITE_PR.headRef,
    baseSha,
    headSha,
    mergeBaseSha,
  }
}

export interface UnrelatedHistoryRepo {
  readonly root: string
  readonly baseRef: string
  readonly headRef: string
}

/**
 * Build a repository whose branches have unrelated roots, so callers can
 * verify that a missing merge base is reported instead of guessed.
 */
export function createUnrelatedHistoryRepo(root: string): UnrelatedHistoryRepo {
  initRepo(root)
  write(root, 'README.md', '# Unrelated history\n')
  commit(root, 'feat: first root', '2026-12-02T09:00:00+0000')

  git(root, ['switch', '--quiet', '--orphan', 'feature/unrelated'])
  git(root, ['rm', '--quiet', '-r', '--ignore-unmatch', '.'])
  write(root, 'src/other.ts', 'export const other = true\n')
  commit(root, 'feat: second root', '2026-12-02T09:10:00+0000')

  return { root, baseRef: 'main', headRef: 'feature/unrelated' }
}

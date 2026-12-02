import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

/**
 * 已审核用例夹具：模拟 `regression/` 里由人工审核过的版本化用例。
 * 数据保持普通对象，测试可以按需改动后写入临时目录。
 */
export const ADMIN_REVIEWED_CASE = {
  kind: 'reviewed',
  version: '1.0.0',
  caseId: 'members.invite.admin-allowed',
  title: '管理员邀请测试邮箱后看到待接受',
  moduleId: 'members',
  journeyId: 'members.invite',
  role: 'admin',
  reviewedBy: 'owner',
  reviewedAt: '2026-12-01',
  steps: [
    { action: 'navigate', url: '/login' },
    { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'admin' },
    { action: 'click', target: { role: 'button', name: '登录' } },
    { action: 'fill', target: { role: 'textbox', name: '邀请邮箱' }, value: 'new.member@example.test' },
    { action: 'click', target: { role: 'button', name: '邀请成员' } },
    {
      action: 'assert',
      assertion: { kind: 'text-contains', text: 'new.member@example.test — 待接受' },
    },
    {
      action: 'assert',
      assertion: { kind: 'visible', target: { role: 'button', name: '邀请成员' } },
    },
  ],
} as const

export const MEMBER_REVIEWED_CASE = {
  kind: 'reviewed',
  version: '1.0.0',
  caseId: 'members.invite.member-denied',
  title: '普通成员没有邀请入口',
  moduleId: 'members',
  journeyId: 'members.invite',
  role: 'member',
  reviewedBy: 'owner',
  reviewedAt: '2026-12-01',
  steps: [
    { action: 'navigate', url: '/login' },
    { action: 'select', target: { role: 'combobox', name: '角色' }, value: 'member' },
    { action: 'click', target: { role: 'button', name: '登录' } },
    {
      action: 'assert',
      assertion: { kind: 'absent', target: { role: 'textbox', name: '邀请邮箱' } },
    },
    {
      action: 'assert',
      assertion: { kind: 'absent', target: { role: 'button', name: '邀请成员' } },
    },
    { action: 'assert', assertion: { kind: 'text-absent', text: '邀请邮箱' } },
  ],
} as const

export interface ReviewedFixtureFile {
  readonly file: string
  readonly value: unknown
}

export const REVIEWED_FIXTURES: readonly ReviewedFixtureFile[] = [
  { file: 'admin-invite.json', value: ADMIN_REVIEWED_CASE },
  { file: 'member-view.json', value: MEMBER_REVIEWED_CASE },
]

/** 把默认夹具写进一个已审核用例目录。 */
export async function writeReviewedCases(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true })
  for (const fixture of REVIEWED_FIXTURES) {
    await writeReviewedFile(directory, fixture.file, fixture.value)
  }
}

export async function writeReviewedFile(
  directory: string,
  file: string,
  value: unknown,
): Promise<string> {
  const target = path.join(directory, file)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(
    target,
    typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n',
    'utf8',
  )
  return target
}

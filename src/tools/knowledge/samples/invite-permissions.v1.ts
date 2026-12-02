import type { KnowledgeBase } from '../../../domain/knowledge.js'

export const INVITE_KNOWLEDGE_VERSION = '1.0.0'

/** 仓库相对路径，查询结果里的每个引用都指回这个文件。 */
export const INVITE_KNOWLEDGE_SOURCE =
  'src/tools/knowledge/samples/invite-permissions.v1.ts'

/**
 * 邀请权限样例知识（v1）。条目按模块和流程组织，角色规则直接来自
 * 产品规则：管理员可以邀请，普通成员没有邀请入口。
 */
export const INVITE_KNOWLEDGE: KnowledgeBase = {
  version: INVITE_KNOWLEDGE_VERSION,
  sourcePath: INVITE_KNOWLEDGE_SOURCE,
  roles: ['admin', 'member'],
  modules: [
    {
      id: 'members',
      title: 'Members and invitations',
      paths: ['src/members', 'src/invite'],
      journeyIds: ['members.invite'],
    },
  ],
  rules: [
    {
      id: 'members.invite.admin-allowed',
      moduleId: 'members',
      journeyId: 'members.invite',
      role: 'admin',
      condition: 'An admin opens the members page.',
      expected: 'The admin can submit an invite and the member list shows the email as pending.',
    },
    {
      id: 'members.invite.member-denied',
      moduleId: 'members',
      journeyId: 'members.invite',
      role: 'member',
      condition: 'A regular member opens the members page.',
      expected: 'No invite entry point is visible to the member.',
    },
  ],
}

import type {
  KnowledgeBase,
  KnowledgeGap,
  KnowledgeRef,
  KnowledgeRule,
} from '../../domain/knowledge.js'
import type { Schema } from '../../domain/schema.js'
import type { ToolDefinition } from '../../domain/tool.js'
import { TOOL_PHASES, defineTool } from '../../domain/tool.js'
import { INVITE_KNOWLEDGE } from './samples/invite-permissions.v1.js'

export const KNOWLEDGE_MAP_PATHS_TOOL = 'knowledge.map-paths'
export const KNOWLEDGE_LOOKUP_TOOL = 'knowledge.lookup'
export const KNOWLEDGE_TOOL_VERSION = '1.0.0'

export interface KnowledgeToolOptions {
  /** 默认加载版本化邀请权限样例；测试和后续阶段可替换知识库。 */
  readonly base?: KnowledgeBase
}

export interface KnowledgeTools {
  readonly mapPaths: ToolDefinition
  readonly lookup: ToolDefinition
}

export interface PathMatch {
  readonly path: string
  readonly moduleId: string
  readonly ref: KnowledgeRef
}

export interface MapPathsOutput {
  readonly knowledgeVersion: string
  readonly matches: readonly PathMatch[]
  readonly gaps: readonly KnowledgeGap[]
}

export interface ResolvedModule {
  readonly id: string
  readonly title: string
  readonly journeyIds: readonly string[]
  readonly ref: KnowledgeRef
}

export interface ResolvedRule extends KnowledgeRule {
  readonly ref: KnowledgeRef
}

export interface LookupOutput {
  readonly knowledgeVersion: string
  readonly module?: ResolvedModule
  readonly rules: readonly ResolvedRule[]
  readonly gaps: readonly KnowledgeGap[]
}

function refFor(base: KnowledgeBase, entryId: string): KnowledgeRef {
  return { path: base.sourcePath, version: base.version, entryId }
}

const KNOWLEDGE_REF_SCHEMA: Schema = {
  type: 'object',
  properties: {
    path: { type: 'string' },
    version: { type: 'string' },
    entryId: { type: 'string' },
  },
  required: ['path', 'version', 'entryId'],
}

const KNOWLEDGE_GAP_SCHEMA: Schema = {
  type: 'object',
  properties: {
    code: {
      type: 'string',
      enum: ['UNMAPPED_PATH', 'UNKNOWN_MODULE', 'UNKNOWN_ROLE', 'NO_RULES_FOR_ROLE'],
    },
    key: { type: 'string' },
    message: { type: 'string' },
  },
  required: ['code', 'key', 'message'],
}

/** 差异路径和知识路径统一用 `/` 分隔，Windows 输入也能直接匹配。 */
export function normalizeRepoPath(value: string): string {
  return value.replaceAll('\\', '/').replace(/^\.\//, '')
}

function moduleMatchesPath(modulePath: string, filePath: string): boolean {
  const root = normalizeRepoPath(modulePath).replace(/\/+$/, '')
  return filePath === root || filePath.startsWith(`${root}/`)
}

function createMapPathsTool(base: KnowledgeBase): ToolDefinition {
  return defineTool<{ paths: readonly string[] }, MapPathsOutput>({
    name: KNOWLEDGE_MAP_PATHS_TOOL,
    version: KNOWLEDGE_TOOL_VERSION,
    description: 'Map repository-relative paths to knowledge modules with source references.',
    kind: 'read',
    phases: TOOL_PHASES,
    capabilities: ['read:project'],
    inputSchema: {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' } },
      },
      required: ['paths'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        knowledgeVersion: { type: 'string' },
        matches: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              moduleId: { type: 'string' },
              ref: KNOWLEDGE_REF_SCHEMA,
            },
            required: ['path', 'moduleId', 'ref'],
          },
        },
        gaps: {
          type: 'array',
          items: KNOWLEDGE_GAP_SCHEMA,
        },
      },
      required: ['knowledgeVersion', 'matches', 'gaps'],
    },
    handler: async ({ input }) => {
      const matches: PathMatch[] = []
      const gaps: KnowledgeGap[] = []

      for (const requestedPath of input.paths) {
        const filePath = normalizeRepoPath(requestedPath)
        const modules = base.modules.filter((module) =>
          module.paths.some((modulePath) => moduleMatchesPath(modulePath, filePath)),
        )

        if (modules.length === 0) {
          gaps.push({
            code: 'UNMAPPED_PATH',
            key: filePath,
            message: `no module maps path "${filePath}"`,
          })
          continue
        }

        for (const module of modules) {
          matches.push({ path: filePath, moduleId: module.id, ref: refFor(base, module.id) })
        }
      }

      return { output: { knowledgeVersion: base.version, matches, gaps } }
    },
  })
}

function createLookupTool(base: KnowledgeBase): ToolDefinition {
  return defineTool<{ moduleId: string; role?: string }, LookupOutput>({
    name: KNOWLEDGE_LOOKUP_TOOL,
    version: KNOWLEDGE_TOOL_VERSION,
    description: 'Look up module and role rules, returning source references or explicit gaps.',
    kind: 'read',
    phases: TOOL_PHASES,
    capabilities: ['read:project'],
    inputSchema: {
      type: 'object',
      properties: {
        moduleId: { type: 'string' },
        role: { type: 'string' },
      },
      required: ['moduleId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        knowledgeVersion: { type: 'string' },
        module: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            journeyIds: { type: 'array', items: { type: 'string' } },
            ref: KNOWLEDGE_REF_SCHEMA,
          },
          required: ['id', 'title', 'journeyIds', 'ref'],
        },
        rules: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              moduleId: { type: 'string' },
              journeyId: { type: 'string' },
              role: { type: 'string' },
              condition: { type: 'string' },
              expected: { type: 'string' },
              ref: KNOWLEDGE_REF_SCHEMA,
            },
            required: ['id', 'moduleId', 'journeyId', 'role', 'condition', 'expected', 'ref'],
          },
        },
        gaps: {
          type: 'array',
          items: KNOWLEDGE_GAP_SCHEMA,
        },
      },
      required: ['knowledgeVersion', 'rules', 'gaps'],
    },
    handler: async ({ input }) => {
      const module = base.modules.find((candidate) => candidate.id === input.moduleId)

      if (module === undefined) {
        return {
          output: {
            knowledgeVersion: base.version,
            rules: [],
            gaps: [
              {
                code: 'UNKNOWN_MODULE',
                key: input.moduleId,
                message: `unknown module "${input.moduleId}"`,
              },
            ],
          },
        }
      }

      const resolved: ResolvedModule = {
        id: module.id,
        title: module.title,
        journeyIds: module.journeyIds,
        ref: refFor(base, module.id),
      }

      if (input.role !== undefined && !base.roles.includes(input.role)) {
        return {
          output: {
            knowledgeVersion: base.version,
            module: resolved,
            rules: [],
            gaps: [
              {
                code: 'UNKNOWN_ROLE',
                key: input.role,
                message: `unknown role "${input.role}"`,
              },
            ],
          },
        }
      }

      const rules = base.rules
        .filter((rule) => rule.moduleId === module.id)
        .filter((rule) => input.role === undefined || rule.role === input.role)
        .map((rule) => ({ ...rule, ref: refFor(base, rule.id) }))

      if (rules.length === 0) {
        return {
          output: {
            knowledgeVersion: base.version,
            module: resolved,
            rules,
            gaps: [
              {
                code: 'NO_RULES_FOR_ROLE',
                key: input.role ?? module.id,
                message:
                  input.role === undefined
                    ? `no rules for module "${module.id}"`
                    : `no rules for module "${module.id}" and role "${input.role}"`,
              },
            ],
          },
        }
      }

      return {
        output: { knowledgeVersion: base.version, module: resolved, rules, gaps: [] },
      }
    },
  })
}

/** 装配知识工具；两者共用同一份版本化知识库。 */
export function createKnowledgeTools(options: KnowledgeToolOptions = {}): KnowledgeTools {
  const base = options.base ?? INVITE_KNOWLEDGE
  return { mapPaths: createMapPathsTool(base), lookup: createLookupTool(base) }
}

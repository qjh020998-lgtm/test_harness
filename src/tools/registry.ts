import type { ToolDefinition, ToolError } from '../domain/tool.js'

export type RegisterResult =
  | { readonly ok: true; readonly tool: ToolDefinition }
  | { readonly ok: false; readonly error: ToolError }

export interface ToolRegistry {
  register<Input, Output>(tool: ToolDefinition<Input, Output>): RegisterResult
  get(name: string): ToolDefinition | undefined
  has(name: string): boolean
  list(): readonly ToolDefinition[]
}

/**
 * 按名称管理工具定义。同名注册（无论版本）一律拒绝，且不影响已注册的定义，
 * 避免后续工具悄悄覆盖公共契约。
 */
export function createToolRegistry(): ToolRegistry {
  const tools = new Map<string, ToolDefinition>()

  return {
    register<Input, Output>(tool: ToolDefinition<Input, Output>): RegisterResult {
      const existing = tools.get(tool.name)
      if (existing) {
        return {
          ok: false,
          error: {
            code: 'TOOL_ALREADY_REGISTERED',
            message: `tool "${tool.name}" is already registered`,
            retryable: false,
            details: { name: tool.name, registeredVersion: existing.version },
          },
        }
      }

      // handler 的输入在注册表外已由 inputSchema 校验，注册表只保留统一视图。
      const registered = tool as ToolDefinition
      tools.set(registered.name, registered)
      return { ok: true, tool: registered }
    },

    get(name: string): ToolDefinition | undefined {
      return tools.get(name)
    },

    has(name: string): boolean {
      return tools.has(name)
    },

    list(): readonly ToolDefinition[] {
      return [...tools.values()]
    },
  }
}

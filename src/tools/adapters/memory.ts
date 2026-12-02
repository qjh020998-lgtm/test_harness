import { TOOL_PHASES, defineTool, type ToolDefinition } from '../../domain/tool.js'

export const MEMORY_READ_TEXT_TOOL = 'memory.read-text'

export interface MemoryReadOutput {
  readonly path: string
  readonly found: boolean
  readonly content?: string
  readonly bytes?: number
}

export interface MemoryAdapter {
  readonly tool: ToolDefinition
  readonly files: ReadonlyMap<string, string>
}

/**
 * 内存测试适配器：把一组文本文件交给只读样例工具，验证工具协议与统一执行入口，
 * 不接触真实文件系统。
 */
export function createMemoryAdapter(seed: Readonly<Record<string, string>> = {}): MemoryAdapter {
  const files = new Map(Object.entries(seed))

  const tool = defineTool<{ path: string }, MemoryReadOutput>({
    name: MEMORY_READ_TEXT_TOOL,
    version: '1.0.0',
    description: 'Read a UTF-8 text file from the in-memory test adapter.',
    kind: 'read',
    phases: TOOL_PHASES,
    capabilities: ['read:project'],
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        found: { type: 'boolean' },
        content: { type: 'string' },
        bytes: { type: 'integer' },
      },
      required: ['path', 'found'],
    },
    handler: async ({ input }) => {
      const content = files.get(input.path)
      if (content === undefined) {
        return { output: { path: input.path, found: false } }
      }
      return {
        output: {
          path: input.path,
          found: true,
          content,
          bytes: Buffer.byteLength(content, 'utf8'),
        },
      }
    },
  })

  return { tool, files }
}

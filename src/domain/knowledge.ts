/** 知识条目的来源引用：路径、知识版本和条目 ID 缺一不可。 */
export interface KnowledgeRef {
  readonly path: string
  readonly version: string
  readonly entryId: string
}

/** 模块条目：路径映射、关联流程及其它模块依赖的样例结构。 */
export interface KnowledgeModule {
  readonly id: string
  readonly title: string
  readonly paths: readonly string[]
  readonly journeyIds: readonly string[]
}

/** 业务规则条目：按角色描述前置条件与可观察结果。 */
export interface KnowledgeRule {
  readonly id: string
  readonly moduleId: string
  readonly journeyId: string
  readonly role: string
  readonly condition: string
  readonly expected: string
}

/**
 * 版本化知识库。`sourcePath` 是条目所在文件，查询结果据此为每个条目生成
 * `KnowledgeRef`，调用方可以回到源文件复核。
 */
export interface KnowledgeBase {
  readonly version: string
  readonly sourcePath: string
  readonly roles: readonly string[]
  readonly modules: readonly KnowledgeModule[]
  readonly rules: readonly KnowledgeRule[]
}

export type KnowledgeGapCode =
  | 'UNMAPPED_PATH'
  | 'UNKNOWN_MODULE'
  | 'UNKNOWN_ROLE'
  | 'NO_RULES_FOR_ROLE'

/** 无法映射或无法解析的查询项；缺口是结果的一部分，不用异常表示。 */
export interface KnowledgeGap {
  readonly code: KnowledgeGapCode
  readonly key: string
  readonly message: string
}

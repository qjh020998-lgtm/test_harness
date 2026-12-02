/** 差异从合并基点到 head 的读取结果。 */
export type ChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed'

export interface ChangeEntry {
  readonly status: ChangeStatus
  /** Git 原始状态字母，例如 `R100`；保留它便于区分相似度与未建模的类型变化。 */
  readonly gitStatus: string
  readonly path: string
  /** 重命名前的路径，仅 `renamed` 条目携带。 */
  readonly oldPath?: string
  /** 复制来源路径，仅 Git 报告 copy 时携带。 */
  readonly copiedFrom?: string
  /** 重命名或复制的相似度百分比。 */
  readonly similarity?: number
}

export interface RevisionRef {
  readonly ref: string
  readonly sha: string
}

export interface ChangeSet {
  readonly projectRoot: string
  readonly base: RevisionRef
  readonly head: RevisionRef
  readonly mergeBase: string
  readonly changes: readonly ChangeEntry[]
}

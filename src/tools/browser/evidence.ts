import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import path from 'node:path'

/** 证据文件位置：按 run / session / case 分目录，ref 是相对证据根目录的路径。 */
export interface EvidenceTarget {
  readonly ref: string
  readonly path: string
}

/** 证据目录绑定的运行身份；工具调用必须与它一致，避免证据写错作用域。 */
export interface EvidenceScope {
  readonly runId: string
  readonly sessionId: string
  readonly caseId?: string
}

export interface EvidenceStoreOptions {
  readonly rootDir: string
  readonly runId: string
  readonly sessionId: string
  readonly caseId?: string
}

export interface EvidenceStore {
  readonly root: string
  readonly scope: EvidenceScope
  reserve(kind: 'screenshot' | 'trace', extension: string): EvidenceTarget
  resolve(ref: string): string
}

/**
 * 目录段保留可读前缀，再拼上原始身份摘要，避免不同身份经字符规整后共用一个目录。
 * `.`/`..` 与空值仍收敛为固定段，保证不会构造越级路径。
 */
function segment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]+/g, '_')
  const safe = cleaned.length === 0 || cleaned === '.' || cleaned === '..' ? 'unnamed' : cleaned
  const digest = createHash('sha256').update(value).digest('hex').slice(0, 8)
  return `${safe}-${digest}`
}

function isInside(directory: string, candidate: string): boolean {
  return candidate === directory || candidate.startsWith(directory + path.sep)
}

const EXTENSION_PATTERN = /^\.[A-Za-z0-9]{1,10}$/

/** 预留证据文件路径并建好目录；写文件由调用方完成，便于 trace 直接写盘。 */
export function createEvidenceStore(options: EvidenceStoreOptions): EvidenceStore {
  const root = path.resolve(options.rootDir)
  const scope: EvidenceScope = {
    runId: options.runId,
    sessionId: options.sessionId,
    ...(options.caseId === undefined ? {} : { caseId: options.caseId }),
  }
  const directory = path.posix.join(
    segment(scope.runId),
    segment(scope.sessionId),
    scope.caseId === undefined ? 'no-case' : segment(scope.caseId),
  )
  const scopeDirectory = path.resolve(root, ...directory.split('/'))
  // 同一 run/session/case 作用域可被多个 store 复用，文件名必须能区分来源。
  const nonce = randomUUID().replaceAll('-', '').slice(0, 8)
  let sequence = 0

  const resolve = (ref: string): string => {
    if (path.isAbsolute(ref)) {
      throw new Error(`evidence ref "${ref}" must be relative`)
    }
    const resolved = path.resolve(root, ref)
    if (!isInside(scopeDirectory, resolved)) {
      throw new Error(`evidence ref "${ref}" escapes the evidence scope`)
    }
    if (existsSync(resolved)) {
      const real = realpathSync.native(resolved)
      if (!isInside(scopeDirectory, real)) {
        throw new Error(`evidence ref "${ref}" escapes the evidence scope through a link`)
      }
    }
    return resolved
  }

  return {
    root,
    scope,
    reserve(kind, extension) {
      if (!EXTENSION_PATTERN.test(extension)) {
        throw new Error(`unsupported evidence extension "${extension}"`)
      }
      mkdirSync(scopeDirectory, { recursive: true })

      let target: EvidenceTarget
      do {
        sequence += 1
        const name = `${String(sequence).padStart(3, '0')}-${nonce}-${kind}${extension}`
        const ref = path.posix.join(directory, name)
        target = { ref, path: path.join(root, ref) }
      } while (existsSync(target.path))

      return target
    },
    resolve,
  }
}

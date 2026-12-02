import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { createEvidenceStore } from '../src/tools/browser/evidence.js'

import {
  expectError,
  expectOk,
  findElement,
  openRole,
  startInviteSite,
  type InviteSite,
} from './support/browser-harness.js'

function evidenceOf(
  failure: { evidence?: readonly { kind: string; ref: string }[] },
  kind: 'screenshot' | 'trace',
): { kind: string; ref: string } | undefined {
  return failure.evidence?.find((item) => item.kind === kind)
}

describe('browser tools · 失败证据', () => {
  let site: InviteSite

  beforeAll(async () => {
    site = await startInviteSite()
  })

  afterAll(async () => {
    await site.close()
  })

  it('断言失败时保存截图，并按 callId 与用例关联', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-evidence',
      sessionId: 'session-evidence',
      caseId: 'case-assert-failure',
    })

    try {
      const failure = expectError(
        await admin.call('browser.assert', { kind: 'text-contains', text: '不存在的文案' }),
      )
      expect(failure.error.code).toBe('ASSERTION_FAILED')

      const screenshot = evidenceOf(failure, 'screenshot')
      expect(screenshot).toBeDefined()
      expect(evidenceOf(failure, 'trace')).toBeUndefined()

      const file = admin.evidence.resolve(screenshot!.ref)
      const segments = path.relative(admin.evidenceRoot, path.dirname(file)).split(path.sep)
      expect(segments).toHaveLength(3)
      expect(segments[0]).toMatch(/^run-evidence-[0-9a-f]{8}$/)
      expect(segments[1]).toMatch(/^session-evidence-[0-9a-f]{8}$/)
      expect(segments[2]).toMatch(/^case-assert-failure-[0-9a-f]{8}$/)
      const bytes = await readFile(file)
      expect(bytes.subarray(0, 4).toString('hex')).toBe('89504e47')

      const pairing = admin.runtime.events.pairing()
      expect(pairing.unpaired).toEqual([])
      const pair = pairing.pairs.find((item) => item.callId === failure.callId)
      expect(pair?.started.caseId).toBe('case-assert-failure')
      expect(pair?.started.runId).toBe('run-evidence')
      expect(pair?.finished.status).toBe('error')
      expect(pair?.finished.errorCode).toBe('ASSERTION_FAILED')
    } finally {
      await admin.close()
    }
  })

  it('启用 trace 时每次失败都保留可定位的 trace 文件', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-evidence',
      sessionId: 'session-trace',
      caseId: 'case-trace-failure',
      trace: true,
    })

    try {
      const first = expectError(
        await admin.call('browser.assert', { kind: 'text-absent', text: '验收团队' }),
      )
      expect(first.error.code).toBe('ASSERTION_FAILED')

      const second = expectError(
        await admin.call('browser.assert', { kind: 'text-contains', text: '不存在的文案' }),
      )
      expect(second.error.code).toBe('ASSERTION_FAILED')
      expect(second.evidence?.map((item) => item.kind).sort()).toEqual(['screenshot', 'trace'])

      const firstTrace = evidenceOf(first, 'trace')
      const secondTrace = evidenceOf(second, 'trace')
      expect(firstTrace).toBeDefined()
      expect(secondTrace).toBeDefined()
      expect(firstTrace!.ref).not.toBe(secondTrace!.ref)

      for (const trace of [firstTrace!, secondTrace!]) {
        expect(trace.ref).toMatch(
          /^run-evidence-[0-9a-f]{8}\/session-trace-[0-9a-f]{8}\/case-trace-failure-[0-9a-f]{8}\//,
        )
        const bytes = await readFile(admin.evidence.resolve(trace.ref))
        expect(bytes.length).toBeGreaterThan(0)
        expect(bytes.subarray(0, 2).toString()).toBe('PK')
        expect(bytes.includes(Buffer.from('trace.trace'))).toBe(true)
      }
    } finally {
      await admin.close()
    }
  })

  it('过期 ref 失败同样带截图证据', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-evidence',
      sessionId: 'session-stale',
      caseId: 'case-stale-evidence',
    })

    try {
      const staleInput = findElement(admin.initialSnapshot, 'input', '邀请邮箱')
      expectOk(await admin.call('browser.snapshot', {}))

      const failure = expectError(
        await admin.call('browser.fill', { ref: staleInput.ref, value: 'stale@example.test' }),
      )
      expect(failure.error.code).toBe('STALE_REF')

      const screenshot = evidenceOf(failure, 'screenshot')
      expect(screenshot).toBeDefined()
      const bytes = await readFile(admin.evidence.resolve(screenshot!.ref))
      expect(bytes.subarray(0, 4).toString('hex')).toBe('89504e47')

      const pair = admin.runtime.events
        .pairing()
        .pairs.find((item) => item.callId === failure.callId)
      expect(pair?.finished.errorCode).toBe('STALE_REF')
    } finally {
      await admin.close()
    }
  })

  it('未发生失败时关闭启用 trace 的会话不产生证据也不报错', async () => {
    const admin = await openRole({
      site,
      role: 'member',
      runId: 'run-evidence',
      sessionId: 'session-clean',
      caseId: 'case-clean-close',
      trace: true,
    })

    await admin.close()
  })
})

describe('证据目录', () => {
  it('按 run、session 与用例分段，未提供用例时回退到 no-case', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'evidence-store-'))

    try {
      const store = createEvidenceStore({ rootDir: root, runId: 'run-x', sessionId: 'session-x' })
      const target = store.reserve('screenshot', '.png')

      expect(target.ref).toMatch(
        /^run-x-[0-9a-f]{8}\/session-x-[0-9a-f]{8}\/no-case\/001-[0-9a-f]{8}-screenshot\.png$/,
      )
      expect(store.resolve(target.ref)).toBe(path.join(root, target.ref))

      await writeFile(target.path, Buffer.from('evidence'))
      expect((await readFile(store.resolve(target.ref))).toString()).toBe('evidence')

      const withCase = createEvidenceStore({
        rootDir: root,
        runId: 'run-x',
        sessionId: 'session-x',
        caseId: 'case/with space',
      })
      expect(withCase.reserve('trace', '.zip').ref).toMatch(
        /^run-x-[0-9a-f]{8}\/session-x-[0-9a-f]{8}\/case_with_space-[0-9a-f]{8}\/001-[0-9a-f]{8}-trace\.zip$/,
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

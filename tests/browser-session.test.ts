import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { RunContext } from '../src/domain/context.js'
import { createBrowserRuntime } from '../src/harness/browser-runtime.js'
import { createEvidenceStore, type EvidenceStore } from '../src/tools/browser/evidence.js'
import {
  createBrowserSession,
  type BrowserSession,
  type Snapshot,
} from '../src/tools/browser/session.js'
import { createFakeDriver, type FakeDriver } from './support/fake-driver.js'

const ORIGIN = 'http://allowed.test'

let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'browser-session-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function storeFor(caseId = 'case-a'): EvidenceStore {
  return createEvidenceStore({ rootDir: root, runId: 'run-a', sessionId: 'session-a', caseId })
}

async function openSession(
  driver: FakeDriver,
  options: { trace?: boolean; caseId?: string } = {},
): Promise<{ session: BrowserSession; store: EvidenceStore }> {
  const store = storeFor(options.caseId)
  const session = await createBrowserSession({
    origin: ORIGIN,
    driver,
    evidence: store,
    trace: options.trace,
  })
  return { session, store }
}

async function snapshotWithButton(session: BrowserSession): Promise<Snapshot> {
  const snapshot = await session.observe()
  if (!snapshot.ok) throw new Error(`snapshot failed: ${snapshot.error.message}`)
  return snapshot.value
}

describe('浏览器会话 · 失败取证与边界', () => {
  it('驱动异常统一转为带截图的步骤失败', async () => {
    const driver = createFakeDriver({
      url: () => `${ORIGIN}/team`,
      observe: async () => [{ handle: '0', role: 'button', name: '邀请成员', tag: 'button' }],
      isVisible: async () => {
        throw new Error('driver exploded')
      },
    })
    const { session, store } = await openSession(driver)
    const snapshot = await snapshotWithButton(session)
    const ref = snapshot.elements[0]!.ref

    const result = await session.assert({ kind: 'visible', ref })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('STEP_FAILED')
    expect(result.error.details).toMatchObject({ step: 'assert', ref, cause: 'driver exploded' })
    expect(result.evidence.map((item) => item.kind)).toEqual(['screenshot'])
    const screenshot = result.evidence[0]!
    expect((await readFile(store.resolve(screenshot.ref))).length).toBeGreaterThan(0)
  })

  it('取证失败记录原因并保留原错误', async () => {
    const driver = createFakeDriver({
      url: () => `${ORIGIN}/team`,
      screenshot: async () => {
        throw new Error('screenshot unavailable')
      },
      startTrace: async () => {},
      stopTrace: async () => {
        throw new Error('trace unavailable')
      },
    })
    const { session } = await openSession(driver, { trace: true })

    const result = await session.assert({ kind: 'text-contains', text: 'absent' })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('ASSERTION_FAILED')
    expect(result.error.details).toMatchObject({
      kind: 'text-contains',
      text: 'absent',
      present: false,
    })
    const failures = (result.error.details as { evidenceCaptureFailures?: readonly string[] })
      .evidenceCaptureFailures
    expect(failures).toHaveLength(2)
    expect(failures?.[0]).toContain('screenshot: screenshot unavailable')
    expect(failures?.[1]).toContain('trace: trace unavailable')
    expect(result.evidence).toEqual([])
  })

  it('回退失败时关闭会话并拒绝后续调用', async () => {
    const driver = createFakeDriver({
      url: () => 'http://outside.test/landed',
      goto: async () => {
        throw new Error('cannot recover')
      },
    })
    const { session } = await openSession(driver)

    const result = await session.observe()

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('NAVIGATION_BLOCKED')
    expect(result.error.details).toMatchObject({
      landedAt: 'http://outside.test/landed',
      recoveryError: 'cannot recover',
      sessionClosed: true,
    })
    expect(driver.calls).toContain('close')
    expect(driver.closed).toBe(true)

    const again = await session.observe()
    expect(again.ok).toBe(false)
    if (again.ok) return
    expect(again.error.code).toBe('STEP_FAILED')
    expect(again.error.details).toMatchObject({ step: 'snapshot', reason: 'session-closed' })
  })

  it('驱动记录的被拦截导航转为导航拒绝并回退', async () => {
    let current = `${ORIGIN}/team`
    const queue: { url: string; at: number }[] = []
    const driver = createFakeDriver({
      url: () => current,
      observe: async () => [{ handle: '0', role: 'link', name: '外部链接', tag: 'a' }],
      click: async () => {
        queue.push({ url: 'http://outside.test/next', at: 1 })
      },
      goto: async (url) => {
        current = url
      },
      takeBlockedNavigations: () => queue.splice(0, queue.length),
    })
    const { session } = await openSession(driver)
    const snapshot = await snapshotWithButton(session)

    const result = await session.click(snapshot.elements[0]!.ref)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('NAVIGATION_BLOCKED')
    expect(result.error.details).toMatchObject({
      step: 'click',
      blockedUrl: 'http://outside.test/next',
      recovered: true,
    })
    expect(driver.url()).toBe('about:blank')
  })

  it('清理时 trace 停止失败仍释放驱动，且重复关闭安全', async () => {
    const driver = createFakeDriver({
      url: () => `${ORIGIN}/team`,
      startTrace: async () => {},
      stopTrace: async () => {
        throw new Error('stop failed')
      },
    })
    const { session } = await openSession(driver, { trace: true })

    await expect(session.close()).rejects.toThrow(/cleanup failed: trace: stop failed/)
    expect(driver.closed).toBe(true)
    await expect(session.close()).rejects.toThrow(/cleanup failed: trace: stop failed/)
    expect(driver.calls.filter((call) => call === 'close')).toHaveLength(1)
  })

  it('关闭后的调用不触碰页面、不写证据', async () => {
    const driver = createFakeDriver({ url: () => `${ORIGIN}/team` })
    const { session } = await openSession(driver)
    await session.close()
    const callsBefore = [...driver.calls]

    const result = await session.observe()

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('STEP_FAILED')
    expect(result.error.details).toMatchObject({ step: 'snapshot', reason: 'session-closed' })
    expect(result.evidence).toEqual([])
    expect(driver.calls).toEqual(callsBefore)
    expect(await readdir(root, { recursive: true })).toEqual([])
  })

  it('迟到的拦截记录在下一次调用入口按待处理事件报告', async () => {
    let current = `${ORIGIN}/team`
    let observations = 0
    const queue: { url: string; at: number }[] = []
    const driver = createFakeDriver({
      url: () => current,
      observe: async () => {
        observations += 1
        return [{ handle: '0', role: 'button', name: '提交', tag: 'button' }]
      },
      goto: async (url) => {
        current = url
      },
      takeBlockedNavigations: () => queue.splice(0, queue.length),
    })
    const { session } = await openSession(driver)
    const snapshot = await snapshotWithButton(session)
    const observationsBefore = observations

    queue.push({ url: 'http://outside.test/late', at: 5 })
    const result = await session.observe()

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('NAVIGATION_BLOCKED')
    expect(result.error.details).toMatchObject({
      pending: true,
      blockedUrl: 'http://outside.test/late',
      recovered: true,
    })
    expect(driver.url()).toBe('about:blank')
    expect(observations).toBe(observationsBefore)

    const stale = await session.click(snapshot.elements[0]!.ref)
    expect(stale.ok).toBe(false)
    if (stale.ok) return
    expect(stale.error.code).toBe('STALE_REF')
  })

  it('并发关闭只释放一次且共享同一结果', async () => {
    let closes = 0
    const driver = createFakeDriver({
      url: () => `${ORIGIN}/team`,
      close: async () => {
        closes += 1
        await new Promise((resolve) => setTimeout(resolve, 20))
      },
    })
    const { session } = await openSession(driver)

    await Promise.all([session.close(), session.close()])

    expect(closes).toBe(1)
  })

  it('run context 与证据身份不一致时拒绝调用且不写证据', async () => {
    const { session } = await openSession(createFakeDriver(), { caseId: 'case-a' })
    const runtime = createBrowserRuntime({ session })
    const context: RunContext = {
      runId: 'run-a',
      sessionId: 'session-a',
      caseId: 'case-b',
      phase: 'explore',
      capabilities: ['browser'],
    }

    const result = await runtime.call('browser.snapshot', {}, context)

    expect(result.status).toBe('error')
    if (result.status !== 'error') return
    expect(result.error.code).toBe('INVALID_PARAMS')
    expect(result.error.details).toMatchObject({
      expected: { runId: 'run-a', sessionId: 'session-a', caseId: 'case-a' },
      actual: { runId: 'run-a', sessionId: 'session-a', caseId: 'case-b' },
    })
    expect(await readdir(root, { recursive: true })).toEqual([])
  })
})

describe('证据目录 · 归属与防覆盖', () => {
  it('同范围的两个 store 不互相覆盖', async () => {
    const first = createEvidenceStore({
      rootDir: root,
      runId: 'run-a',
      sessionId: 'session-a',
      caseId: 'case-a',
    })
    const second = createEvidenceStore({
      rootDir: root,
      runId: 'run-a',
      sessionId: 'session-a',
      caseId: 'case-a',
    })

    const firstTarget = first.reserve('screenshot', '.png')
    const secondTarget = second.reserve('screenshot', '.png')

    expect(firstTarget.ref).not.toBe(secondTarget.ref)
    expect(firstTarget.ref).toMatch(
      /^run-a-[0-9a-f]{8}\/session-a-[0-9a-f]{8}\/case-a-[0-9a-f]{8}\/001-[0-9a-f]{8}-screenshot\.png$/,
    )
    await writeFile(firstTarget.path, 'first')
    await writeFile(secondTarget.path, 'second')
    expect((await readFile(first.resolve(firstTarget.ref))).toString()).toBe('first')
    expect((await readFile(second.resolve(secondTarget.ref))).toString()).toBe('second')
  })

  it('读取证据时绑定自身作用域并校验扩展名', async () => {
    const first = createEvidenceStore({
      rootDir: root,
      runId: 'run-a',
      sessionId: 'session-a',
      caseId: 'case-a',
    })
    const second = createEvidenceStore({
      rootDir: root,
      runId: 'run-a',
      sessionId: 'session-a',
      caseId: 'case-b',
    })

    const target = first.reserve('screenshot', '.png')
    await writeFile(target.path, 'x')

    expect(() => second.resolve(target.ref)).toThrow(/escapes the evidence scope/)
    expect(first.resolve(target.ref)).toBe(target.path)
    expect(() => first.reserve('screenshot', '../evil')).toThrow(/extension/)
  })

  it('拒绝越出根目录的引用，并约束 run、session、case 段', async () => {
    const store = createEvidenceStore({
      rootDir: root,
      runId: '..',
      sessionId: 'a/b',
      caseId: '../c',
    })

    expect(() => store.resolve('../escape.txt')).toThrow(/escapes the evidence scope/)

    const target = store.reserve('trace', '.zip')
    const resolved = store.resolve(target.ref)
    expect(path.relative(root, resolved)).not.toMatch(/^\.\./)
    expect(resolved.startsWith(path.resolve(root) + path.sep)).toBe(true)
  })
})

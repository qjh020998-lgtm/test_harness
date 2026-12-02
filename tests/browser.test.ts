import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'

import { BROWSER_TOOL_NAMES } from '../src/tools/browser/tools.js'
import {
  expectError,
  expectOk,
  findElement,
  openRole,
  startInviteSite,
  type InviteSite,
  type SnapshotOutput,
} from './support/browser-harness.js'

describe('browser tools · 邀请成员流程', () => {
  let site: InviteSite

  beforeAll(async () => {
    site = await startInviteSite()
  })

  afterAll(async () => {
    await site.close()
  })

  it('管理员提交邀请后看到测试邮箱为待接受', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-admin-invite',
    })

    try {
      expect(admin.initialSnapshot.url).toBe(`${site.url}/team`)

      const email = findElement(admin.initialSnapshot, 'input', '邀请邮箱')
      expectOk(await admin.call('browser.fill', { ref: email.ref, value: 'new.member@example.test' }))

      const afterFill = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      const invite = findElement(afterFill, 'button', '邀请成员')
      expectOk(await admin.call('browser.click', { ref: invite.ref }))

      const afterInvite = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      expect(afterInvite.url).toBe(`${site.url}/team`)

      expectOk(
        await admin.call('browser.assert', {
          kind: 'text-contains',
          text: 'new.member@example.test — 待接受',
        }),
      )

      const inviteButton = findElement(afterInvite, 'button', '邀请成员')
      expectOk(await admin.call('browser.assert', { kind: 'visible', ref: inviteButton.ref }))
      expect(site.invitePosts()).toBe(1)
    } finally {
      await admin.close()
    }
  })

  it('普通成员在独立上下文中没有邀请入口，也看不到管理员的邀请数据', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-admin-invite',
    })
    const member = await openRole({
      site,
      role: 'member',
      runId: 'run-invite',
      sessionId: 'session-member',
      caseId: 'case-member-view',
    })

    try {
      const email = findElement(admin.initialSnapshot, 'input', '邀请邮箱')
      expectOk(await admin.call('browser.fill', { ref: email.ref, value: 'new.member@example.test' }))
      const afterFill = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      const invite = findElement(afterFill, 'button', '邀请成员')
      expectOk(await admin.call('browser.click', { ref: invite.ref }))

      expect(member.initialSnapshot.url).toBe(`${site.url}/team`)
      expect(member.initialSnapshot.elements.some((element) => element.name === '邀请成员')).toBe(false)
      expectOk(await member.call('browser.assert', { kind: 'text-absent', text: '邀请成员' }))
      expectOk(
        await member.call('browser.assert', { kind: 'text-absent', text: 'new.member@example.test' }),
      )
    } finally {
      await member.close()
      await admin.close()
    }
  })

  it('拒绝旧快照的 ref，重新观察后才能再次操作', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-stale-ref',
    })

    try {
      const staleEmail = findElement(admin.initialSnapshot, 'input', '邀请邮箱')
      const second = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      expect(second.snapshotId).not.toBe(admin.initialSnapshot.snapshotId)

      const stale = expectError(
        await admin.call('browser.fill', { ref: staleEmail.ref, value: 'stale@example.test' }),
      )
      expect(stale.error.code).toBe('STALE_REF')
      expect(stale.error.details).toMatchObject({
        ref: staleEmail.ref,
        snapshotId: second.snapshotId,
        requiresObservation: true,
      })

      const freshEmail = findElement(second, 'input', '邀请邮箱')
      expectOk(
        await admin.call('browser.fill', { ref: freshEmail.ref, value: 'fresh@example.test' }),
      )

      const third = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      expect(findElement(third, 'input', '邀请邮箱').value).toBe('fresh@example.test')
    } finally {
      await admin.close()
    }
  })

  it('导航限定在允许的 origin 内，并支持同源相对路径', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-navigation',
    })

    try {
      const inside = expectOk<{ url: string; title: string }>(
        await admin.call('browser.navigate', { url: '/login' }),
      )
      expect(inside.url).toBe(`${site.url}/login`)
      expect(inside.title).toContain('登录')

      const outside = `http://localhost:${new URL(site.url).port}/outside`
      const blocked = expectError(await admin.call('browser.navigate', { url: outside }))
      expect(blocked.error.code).toBe('NAVIGATION_BLOCKED')
      expect(blocked.error.details).toMatchObject({
        requested: outside,
        allowedOrigin: site.origin,
      })
      expect(site.outsideHits()).toBe(0)

      const stayed = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      expect(stayed.url).toBe(`${site.url}/login`)
    } finally {
      await admin.close()
    }
  })

  it('跳转离开允许的 origin 时中止导航并回到安全页面', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-redirect-out',
    })

    try {
      const blocked = expectError(
        await admin.call('browser.navigate', { url: '/redirect-out' }),
      )
      expect(blocked.error.code).toBe('NAVIGATION_BLOCKED')
      expect(blocked.error.details).toMatchObject({ step: 'navigate', recovered: true })
      expect(String(blocked.error.details?.blockedUrl)).toContain('//localhost:')
      expect(site.outsideHits()).toBe(0)

      const recovered = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      expect(recovered.url).toBe('about:blank')
    } finally {
      await admin.close()
    }
  })

  it('点击引起的跨 origin 跳转也被拦截', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-click-out',
    })

    try {
      const outsideLink = findElement(admin.initialSnapshot, 'a', '外部链接')
      const blocked = expectError(await admin.call('browser.click', { ref: outsideLink.ref }))
      expect(blocked.error.code).toBe('NAVIGATION_BLOCKED')
      expect(blocked.error.details).toMatchObject({ step: 'click', recovered: true })
      expect(String(blocked.error.details?.blockedUrl)).toContain('//localhost:')
      expect(site.outsideHits()).toBe(0)

      const recovered = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      expect(recovered.url).toBe('about:blank')
    } finally {
      await admin.close()
    }
  })

  it('拒绝无法解析的导航地址', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-invalid-url',
    })

    try {
      const blocked = expectError(await admin.call('browser.navigate', { url: 'http://' }))
      expect(blocked.error.code).toBe('NAVIGATION_BLOCKED')
      expect(blocked.error.details).toMatchObject({ reason: 'unparsable' })
    } finally {
      await admin.close()
    }
  })

  it('页面脚本发起的越界跳转同样在请求前被拦截', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-auto-redirect',
    })

    try {
      const blocked = expectError(
        await admin.call('browser.navigate', { url: '/auto-redirect' }),
      )
      expect(blocked.error.code).toBe('NAVIGATION_BLOCKED')
      expect(String(blocked.error.details?.blockedUrl)).toContain('//localhost:')
      expect(site.outsideHits()).toBe(0)

      const recovered = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      expect(recovered.url).toBe('about:blank')
    } finally {
      await admin.close()
    }
  })

  it('同源多跳导航保留浏览器原生重定向并逐跳放行', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-multi-hop',
    })

    try {
      const navigation = expectOk<{ url: string; title: string }>(
        await admin.call('browser.navigate', { url: '/hop/a' }),
      )
      expect(navigation.url).toBe(`${site.url}/hop/c`)
      expect(navigation.title).toContain('多跳完成')
      expect(site.hopHits()).toMatchObject({ a: 1, b: 1, c: 1, outA: 0, outB: 0 })

      const snapshot = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      expect(snapshot.url).toBe(`${site.url}/hop/c`)
    } finally {
      await admin.close()
    }
  })

  it('同源多跳在越界一跳前拦截，之前的同源跳正常到达', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-multi-hop-out',
    })

    try {
      const blocked = expectError(
        await admin.call('browser.navigate', { url: '/hop/out-a' }),
      )
      expect(blocked.error.code).toBe('NAVIGATION_BLOCKED')
      expect(String(blocked.error.details?.blockedUrl)).toContain('//localhost:')
      expect(site.hopHits()).toMatchObject({ outA: 1, outB: 1 })
      expect(site.outsideHits()).toBe(0)

      const recovered = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      expect(recovered.url).toBe('about:blank')
    } finally {
      await admin.close()
    }
  })

  it('同源链接点击仍正常导航', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-same-origin-click',
    })

    try {
      const membersLink = findElement(admin.initialSnapshot, 'a', '成员列表')
      expectOk(await admin.call('browser.click', { ref: membersLink.ref }))

      const after = expectOk<SnapshotOutput>(await admin.call('browser.snapshot', {}))
      expect(after.url).toBe(`${site.url}/team`)
      expect(after.elements.some((element) => element.name === '邀请成员')).toBe(true)
    } finally {
      await admin.close()
    }
  })

  it('重复关闭浏览器会话不报错', async () => {
    const admin = await openRole({
      site,
      role: 'member',
      runId: 'run-invite',
      sessionId: 'session-member',
      caseId: 'case-double-close',
    })

    await admin.close()
    await admin.close()
  })

  it('断言覆盖可见性、隐藏元素与文本存在性', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-assertions',
    })

    try {
      const token = admin.initialSnapshot.elements.find(
        (element) => element.tag === 'input' && element.name === '团队令牌',
      )
      expect(token).toBeDefined()
      expectOk(await admin.call('browser.assert', { kind: 'hidden', ref: token!.ref }))
      expectOk(await admin.call('browser.assert', { kind: 'text-absent', text: '不存在的文案' }))

      const invite = findElement(admin.initialSnapshot, 'button', '邀请成员')
      const failed = expectError(
        await admin.call('browser.assert', { kind: 'hidden', ref: invite.ref }),
      )
      expect(failed.error.code).toBe('ASSERTION_FAILED')
      expect(failed.error.details).toMatchObject({ kind: 'hidden', ref: invite.ref, visible: true })
    } finally {
      await admin.close()
    }
  })

  it('缺少 ref 或 text 的断言返回参数错误', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-assert-params',
    })

    try {
      const missingRef = expectError(await admin.call('browser.assert', { kind: 'visible' }))
      expect(missingRef.error.code).toBe('INVALID_PARAMS')
      expect(missingRef.error.details).toMatchObject({ kind: 'visible', missing: 'ref' })

      const missingText = expectError(await admin.call('browser.assert', { kind: 'text-contains' }))
      expect(missingText.error.code).toBe('INVALID_PARAMS')
      expect(missingText.error.details).toMatchObject({ kind: 'text-contains', missing: 'text' })
    } finally {
      await admin.close()
    }
  })

  it('无法执行操作的目标返回步骤失败', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-step-failed',
    })

    try {
      const link = findElement(admin.initialSnapshot, 'a', '成员列表')
      const failed = expectError(
        await admin.call('browser.fill', { ref: link.ref, value: 'x' }),
      )
      expect(failed.error.code).toBe('STEP_FAILED')
      expect(failed.error.details).toMatchObject({ step: 'fill', ref: link.ref })
    } finally {
      await admin.close()
    }
  })

  it('按需保存截图并返回可复核的证据引用', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-screenshot',
    })

    try {
      const shot = expectOk<{ ref: string; url: string }>(
        await admin.call('browser.screenshot', {}),
      )
      expect(shot.url).toBe(`${site.url}/team`)
      const bytes = await readFile(admin.evidence.resolve(shot.ref))
      expect(bytes.subarray(0, 4).toString('hex')).toBe('89504e47')
    } finally {
      await admin.close()
    }
  })

  it('浏览器工具已注册并受 browser 能力约束', async () => {
    const admin = await openRole({
      site,
      role: 'admin',
      runId: 'run-invite',
      sessionId: 'session-admin',
      caseId: 'case-capability',
    })

    try {
      expect(admin.runtime.registry.list().map((tool) => tool.name)).toEqual([
        ...BROWSER_TOOL_NAMES,
      ])

      const denied = expectError(
        await admin.runtime.executor.execute({
          tool: 'browser.snapshot',
          input: {},
          context: { ...admin.context, capabilities: [] },
        }),
      )
      expect(denied.error.code).toBe('MISSING_CAPABILITY')
    } finally {
      await admin.close()
    }
  })
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { startInviteSite, type InviteSite } from './support/browser-harness.js'

interface Fetched {
  readonly status: number
  readonly html: string
}

async function fetchPage(
  site: InviteSite,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(`${site.url}${path}`, { redirect: 'manual', ...init })
}

async function readPage(response: Response): Promise<Fetched> {
  return { status: response.status, html: await response.text() }
}

async function signIn(site: InviteSite, role: 'admin' | 'member'): Promise<string> {
  const response = await fetchPage(site, '/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ role }).toString(),
  })
  const cookie = response.headers.get('set-cookie')
  if (!cookie) throw new Error('login response did not set a session cookie')
  return cookie.split(';')[0] ?? cookie
}

describe('邀请示例站点 · 展示与验收语义', () => {
  let site: InviteSite

  beforeAll(async () => {
    site = await startInviteSite()
  })

  afterAll(async () => {
    await site.close()
  })

  it('登录页同时说明管理员与普通成员的验收预期', async () => {
    const page = await readPage(await fetchPage(site, '/login'))

    expect(page.status).toBe(200)
    expect(page.html).toContain('name="viewport"')
    expect(page.html).toMatch(/<style>/)
    expect(page.html).toContain('<select name="role" aria-label="角色">')
    expect(page.html).toContain('<option value="admin">管理员</option>')
    expect(page.html).toContain('<option value="member">普通成员</option>')
    expect(page.html).toContain('验收预期')
    expect(page.html).toContain('管理员提交测试邮箱后，在待接受列表中核对结果')
    expect(page.html).toContain('普通成员只读查看团队成员，没有邀请入口')
    expect(page.html).toContain('本示例只使用本地合成数据，不会发送真实邀请邮件')
    expect(page.html).toContain('<button type="submit">登录</button>')
  })

  it('团队页呈现当前角色、成员、邀请表单与待接受状态', async () => {
    const cookie = await signIn(site, 'admin')
    const page = await readPage(await fetchPage(site, '/team', { headers: { cookie } }))

    expect(page.status).toBe(200)
    expect(page.html).toContain('当前角色：<strong>管理员</strong>')
    expect(page.html).toContain('owner@example.test（管理员）')
    expect(page.html).toContain('member@example.test（普通成员）')
    expect(page.html).toContain('<form method="post" action="/invite"')
    expect(page.html).toContain('aria-label="邀请邮箱"')
    expect(page.html).toContain('<button type="submit">邀请成员</button>')
    expect(page.html).toContain('暂无待接受邀请')
    expect(page.html).toContain('<a href="/team">成员列表</a>')
    expect(page.html).toContain('<a href="/redirect-out">外部链接</a>')
    expect(page.html).toContain('aria-label="团队令牌"')
    expect(page.html).toContain('管理员可以邀请测试邮箱，提交后在此核对“待接受”状态')
  })

  it('管理员提交后，待接受列表出现完整状态文案', async () => {
    const cookie = await signIn(site, 'admin')
    const submitted = await fetchPage(site, '/invite', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'new.member@example.test' }).toString(),
    })
    expect(submitted.status).toBe(303)
    expect(submitted.headers.get('location')).toBe('/team')

    const page = await readPage(await fetchPage(site, '/team', { headers: { cookie } }))
    expect(page.html).toContain('new.member@example.test — <span class="pill">待接受</span>')
    expect(page.html).not.toContain('暂无待接受邀请')
    expect(site.invitePosts()).toBeGreaterThan(0)
  })

  it('普通成员页没有邀请控件，也看不到管理员的邀请数据', async () => {
    const adminCookie = await signIn(site, 'admin')
    await fetchPage(site, '/invite', {
      method: 'POST',
      headers: { cookie: adminCookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'member.must.not.see@example.test' }).toString(),
    })

    const memberCookie = await signIn(site, 'member')
    const page = await readPage(await fetchPage(site, '/team', { headers: { cookie: memberCookie } }))

    expect(page.status).toBe(200)
    expect(page.html).toContain('当前角色：<strong>普通成员</strong>')
    expect(page.html).toContain('普通成员只读查看团队成员，没有邀请入口')
    expect(page.html).not.toContain('邀请成员')
    expect(page.html).not.toContain('<form')
    expect(page.html).not.toContain('<button')
    expect(page.html).not.toMatch(/<input[^>]*type="email"/)
    expect(page.html).not.toContain('action="/invite"')
    expect(page.html).not.toContain('member.must.not.see@example.test')
  })

  it('普通成员提交邀请仍被拒绝', async () => {
    const cookie = await signIn(site, 'member')
    const response = await fetchPage(site, '/invite', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'nope@example.test' }).toString(),
    })

    expect(response.status).toBe(403)
    expect(await response.text()).toContain('普通成员不能邀请成员。')
  })

  it('样式提供轻量响应式布局与清晰的键盘焦点', async () => {
    const page = await readPage(await fetchPage(site, '/login'))

    expect(page.html).toMatch(/@media \(max-width: 720px\)/)
    expect(page.html).toMatch(/:focus-visible/)
    expect(page.html).toContain('color-scheme: light')
    expect(page.html).toContain('min-height: 100vh')
  })
})

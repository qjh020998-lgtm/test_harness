import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'

/** 邀请成员示例站点：每个登录会话各有独立的团队数据，用于角色与数据隔离验收。 */
export interface InviteSite {
  readonly url: string
  readonly origin: string
  /** 越界顶层导航若真的发出请求，服务端会记录；拒绝用例用它证明请求未发生。 */
  outsideHits(): number
  /** 邀请表单的落库次数，用于确认拦截没有重复提交写操作。 */
  invitePosts(): number
  /** 多跳导航各跳在服务端被请求的次数，用于证明逐跳放行/拦截。 */
  hopHits(): Readonly<Record<'a' | 'b' | 'c' | 'outA' | 'outB', number>>
  close(): Promise<void>
}

export interface InviteSiteOptions {
  readonly port?: number
}

type Role = 'admin' | 'member'

interface Invite {
  readonly email: string
  readonly status: '待接受'
}

interface SessionState {
  readonly role: Role
  readonly teamName: string
  readonly members: readonly string[]
  readonly invites: Invite[]
}

const MEMBERS = ['owner@example.test（管理员）', 'member@example.test（普通成员）'] as const

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/** 轻量内联样式：无外部依赖，覆盖排版、响应式与键盘焦点。 */
const STYLES = `
*, *::before, *::after { box-sizing: border-box; }
:root {
  color-scheme: light;
  --bg: #f2f5fb;
  --surface: #ffffff;
  --ink: #192235;
  --muted: #4b5974;
  --line: #d9e1ee;
  --accent: #3546c9;
  --accent-strong: #26339c;
  --accent-soft: #e9ecff;
  --pending-bg: #fff3d6;
  --pending-ink: #754705;
  --radius-lg: 18px;
  --radius-md: 12px;
  --shadow: 0 24px 60px -40px rgba(25, 34, 53, 0.55);
}
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  min-height: 100vh;
  background:
    radial-gradient(1100px 520px at 8% -10%, #e4e9ff 0%, rgba(228, 233, 255, 0) 60%),
    radial-gradient(900px 480px at 96% 0%, #e6f6f1 0%, rgba(230, 246, 241, 0) 55%),
    var(--bg);
  color: var(--ink);
  font-family: "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
  font-size: 16px;
  line-height: 1.65;
}
.page { width: min(1040px, 100%); margin: 0 auto; padding: clamp(24px, 4vw, 48px) clamp(16px, 4vw, 32px) 64px; }
.eyebrow {
  margin: 0 0 6px;
  color: var(--accent-strong);
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
h1 { margin: 0 0 10px; font-size: clamp(1.75rem, 3.4vw, 2.4rem); line-height: 1.25; letter-spacing: -0.01em; }
h2 { margin: 0 0 6px; font-size: 1.08rem; line-height: 1.4; }
p { margin: 0; }
.lede { max-width: 60ch; color: var(--muted); }
.app-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--line);
}
.brand { display: inline-flex; align-items: center; gap: 10px; font-weight: 700; letter-spacing: 0.01em; }
.brand-mark {
  width: 26px;
  height: 26px;
  border-radius: 9px;
  background: linear-gradient(135deg, var(--accent) 0%, #6d7cf2 100%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.35);
}
.current-role {
  display: inline-block;
  padding: 6px 14px;
  border: 1px solid #c9d1ff;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent-strong);
  font-size: 0.9rem;
}
.current-role strong { color: inherit; }
.hero { padding: clamp(24px, 4vw, 40px) 0 clamp(20px, 3vw, 28px); }
.nav-links { display: flex; flex-wrap: wrap; gap: 8px 20px; margin-top: 18px; }
.nav-links a { color: var(--accent-strong); font-weight: 600; text-underline-offset: 4px; }
.nav-links a:hover { color: var(--ink); }
.team-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
  gap: 20px;
  align-items: start;
  margin-bottom: 20px;
}
.card {
  padding: clamp(18px, 2.6vw, 28px);
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--surface);
  box-shadow: var(--shadow);
}
.card-copy { margin-bottom: 18px; color: var(--muted); }
.member-list, .invite-list { margin: 12px 0 0; padding: 0; list-style: none; display: grid; gap: 10px; }
.member-list li, .invite-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px 14px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-md);
  background: #f8fafe;
  overflow-wrap: anywhere;
}
.invite-list li { display: block; }
.pill {
  display: inline-block;
  padding: 1px 10px;
  border-radius: 999px;
  background: var(--pending-bg);
  color: var(--pending-ink);
  font-size: 0.85rem;
  font-weight: 600;
}
.empty {
  margin-top: 12px;
  padding: 14px;
  border: 1px dashed #c3ccdf;
  border-radius: var(--radius-md);
  color: var(--muted);
  background: #f8fafe;
}
.field { display: block; margin-bottom: 14px; }
.field-label { display: block; margin-bottom: 6px; color: var(--muted); font-size: 0.9rem; font-weight: 600; }
select, input[type="email"] {
  width: 100%;
  min-height: 44px;
  padding: 9px 12px;
  border: 1px solid #b9c4d8;
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
}
select:hover, input[type="email"]:hover { border-color: #8f9fbd; }
button[type="submit"] {
  min-height: 44px;
  padding: 9px 22px;
  border: 1px solid var(--accent-strong);
  border-radius: var(--radius-md);
  background: var(--accent);
  color: #ffffff;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
  transition: background-color 120ms ease, transform 120ms ease;
}
button[type="submit"]:hover { background: var(--accent-strong); }
button[type="submit"]:active { transform: translateY(1px); }
.login-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: clamp(20px, 4vw, 44px);
  align-items: start;
  margin-top: 28px;
}
.form-hint { margin-top: 14px; color: var(--muted); font-size: 0.9rem; }
.role-list { margin: 14px 0 0; padding: 0; list-style: none; display: grid; gap: 12px; }
.role-item { display: grid; gap: 4px; padding: 14px; border: 1px solid var(--line); border-radius: var(--radius-md); background: #f8fafe; }
.role-tag {
  justify-self: start;
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent-strong);
  font-size: 0.85rem;
  font-weight: 700;
}
.role-tag.member { background: #e3f5ee; color: #0d5c45; }
.role-item p { color: var(--muted); font-size: 0.94rem; }
.note { margin-top: 16px; color: var(--muted); font-size: 0.86rem; }
.pending-card { margin-top: 0; }
:where(a, button, select, input):focus-visible {
  outline: 3px solid var(--accent-strong);
  outline-offset: 2px;
  border-radius: 6px;
}
:where(a, button, select, input):focus:not(:focus-visible) { outline: none; }
@media (max-width: 720px) {
  .team-grid, .login-layout { grid-template-columns: minmax(0, 1fr); }
  .app-header { align-items: flex-start; }
  h1 { letter-spacing: 0; }
  button[type="submit"] { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; }
}
`

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · 邀请验收站点</title>
<style>${STYLES}</style>
</head>
<body>
<div class="page">
${body}
</div>
</body>
</html>`
}

function loginPage(): string {
  return shell(
    '登录',
    `<header class="page-header">
  <p class="eyebrow">本地示例 · 邀请成员验收</p>
  <h1>登录验收站点</h1>
  <p class="lede">选择验收身份进入独立团队，核对管理员与普通成员的界面差异。</p>
</header>
<div class="login-layout">
  <section class="card">
    <h2>选择验收身份</h2>
    <form method="post" action="/login" class="login-form">
      <label class="field">
        <span class="field-label">角色</span>
        <select name="role" aria-label="角色">
          <option value="admin">管理员</option>
          <option value="member">普通成员</option>
        </select>
      </label>
      <button type="submit">登录</button>
    </form>
    <p class="form-hint">每次登录都会创建独立的团队会话，两个角色之间数据互不可见。</p>
  </section>
  <section class="card">
    <h2>验收预期</h2>
    <ul class="role-list">
      <li class="role-item">
        <span class="role-tag">管理员</span>
        <p>管理员提交测试邮箱后，在待接受列表中核对结果。</p>
      </li>
      <li class="role-item">
        <span class="role-tag member">普通成员</span>
        <p>普通成员只读查看团队成员，没有邀请入口。</p>
      </li>
    </ul>
    <p class="note">本示例只使用本地合成数据，不会发送真实邀请邮件。</p>
  </section>
</div>`,
  )
}

function teamPage(state: SessionState): string {
  const invites = state.invites.length === 0
    ? '<p class="empty">暂无待接受邀请。</p>'
    : `<ul class="invite-list">${state.invites
        .map(
          (invite) =>
            `<li>${escapeHtml(invite.email)} — <span class="pill">${invite.status}</span></li>`,
        )
        .join('')}</ul>`
  const members = state.members.map((member) => `<li>${escapeHtml(member)}</li>`)
  const roleLabel = state.role === 'admin' ? '管理员' : '普通成员'
  const rolePanel =
    state.role === 'admin'
      ? `<section class="card">
  <h2>邀请成员</h2>
  <p class="card-copy">管理员可以邀请测试邮箱，提交后在此核对“待接受”状态。</p>
  <form method="post" action="/invite" class="invite-form">
    <label class="field">
      <span class="field-label">邀请邮箱</span>
      <input type="email" name="email" aria-label="邀请邮箱" placeholder="new.member@example.test" autocomplete="off">
    </label>
    <button type="submit">邀请成员</button>
  </form>
</section>`
      : `<section class="card">
  <h2>你的权限</h2>
  <p class="card-copy">普通成员只读查看团队成员，没有邀请入口；也看不到其他团队或管理员的邀请数据。</p>
</section>`

  return shell(
    '验收团队',
    `<header class="app-header">
  <div class="brand">
    <span class="brand-mark" aria-hidden="true"></span>
    <span>邀请验收站点</span>
  </div>
  <p class="current-role">当前角色：<strong>${roleLabel}</strong></p>
</header>
<section class="hero">
  <p class="eyebrow">阶段三 · 浏览器验收示例</p>
  <h1>${escapeHtml(state.teamName)}</h1>
  <p class="lede">本地合成数据，每个登录身份各自拥有独立团队；这里只验证界面与状态，不发送真实邀请邮件。</p>
  <nav class="nav-links"><a href="/team">成员列表</a><a href="/redirect-out">外部链接</a></nav>
</section>
<input type="hidden" aria-label="团队令牌" value="team-token">
<div class="team-grid">
  <section class="card">
    <h2>成员列表</h2>
    <ul class="member-list">${members.join('')}</ul>
  </section>
  ${rolePanel}
</div>
<section class="card pending-card">
  <h2>待接受邀请</h2>
  <p class="card-copy">待接受只是管理员列表上的状态，本示例不发送真实邀请邮件。</p>
  ${invites}
</section>`,
  )
}

function outsidePage(): string {
  return shell('外部站点', '<h1>外部站点</h1><p>这个页面不在允许的 origin 内。</p>')
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

function cookieSessionId(request: IncomingMessage): string | undefined {
  const header = request.headers.cookie
  if (!header) return undefined
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === 'sid' && rest.length > 0) return rest.join('=')
  }
  return undefined
}

function redirect(response: ServerResponse, location: string): void {
  response.writeHead(303, { location })
  response.end()
}

/** 启动示例站点，返回可直接用于浏览器的 origin。 */
export async function startInviteSite(options: InviteSiteOptions = {}): Promise<InviteSite> {
  const sessions = new Map<string, SessionState>()
  let outsideHits = 0
  let invitePosts = 0
  const hopHits = { a: 0, b: 0, c: 0, outA: 0, outB: 0 }

  const server = createServer((request, response) => {
    void handleRequest(request, response).catch((cause: unknown) => {
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      response.end(`internal error: ${String(cause)}`)
    })
  })

  const stateOf = (request: IncomingMessage): SessionState | undefined => {
    const sid = cookieSessionId(request)
    return sid === undefined ? undefined : sessions.get(sid)
  }

  const handleRequest = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const method = request.method ?? 'GET'
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname

    if (method === 'GET' && pathname === '/') {
      redirect(response, '/login')
      return
    }

    if (method === 'GET' && pathname === '/login') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(loginPage())
      return
    }

    if (method === 'POST' && pathname === '/login') {
      const body = new URLSearchParams(await readBody(request))
      const role: Role = body.get('role') === 'member' ? 'member' : 'admin'
      const sid = randomUUID()
      sessions.set(sid, {
        role,
        teamName: '验收团队',
        members: MEMBERS,
        invites: [],
      })
      response.writeHead(303, {
        location: '/team',
        'set-cookie': `sid=${sid}; Path=/; HttpOnly; SameSite=Lax`,
      })
      response.end()
      return
    }

    if (method === 'GET' && pathname === '/team') {
      const state = stateOf(request)
      if (!state) {
        redirect(response, '/login')
        return
      }
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(teamPage(state))
      return
    }

    if (method === 'POST' && pathname === '/invite') {
      const state = stateOf(request)
      if (!state) {
        redirect(response, '/login')
        return
      }
      if (state.role !== 'admin') {
        response.writeHead(403, { 'content-type': 'text/html; charset=utf-8' })
        response.end(shell('拒绝', '<h1>拒绝</h1><p>普通成员不能邀请成员。</p>'))
        return
      }
      const body = new URLSearchParams(await readBody(request))
      const email = (body.get('email') ?? '').trim()
      if (email.length > 0) {
        invitePosts += 1
        state.invites.push({ email, status: '待接受' })
      }
      redirect(response, '/team')
      return
    }

    if (method === 'GET' && pathname === '/redirect-out') {
      const port = (server.address() as { port: number }).port
      response.writeHead(302, { location: `http://localhost:${port}/outside` })
      response.end()
      return
    }

    if (method === 'GET' && pathname === '/hop/a') {
      hopHits.a += 1
      response.writeHead(302, { location: '/hop/b' })
      response.end()
      return
    }

    if (method === 'GET' && pathname === '/hop/b') {
      hopHits.b += 1
      response.writeHead(302, { location: '/hop/c' })
      response.end()
      return
    }

    if (method === 'GET' && pathname === '/hop/c') {
      hopHits.c += 1
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(shell('多跳完成', '<h1>多跳完成</h1>'))
      return
    }

    if (method === 'GET' && pathname === '/hop/out-a') {
      hopHits.outA += 1
      response.writeHead(302, { location: '/hop/out-b' })
      response.end()
      return
    }

    if (method === 'GET' && pathname === '/hop/out-b') {
      hopHits.outB += 1
      const port = (server.address() as { port: number }).port
      response.writeHead(302, { location: `http://localhost:${port}/outside` })
      response.end()
      return
    }

    if (method === 'GET' && pathname === '/auto-redirect') {
      const port = (server.address() as { port: number }).port
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(
        shell(
          '自动跳转',
          `<h1>自动跳转</h1><script>location.replace('http://localhost:${port}/outside')</script>`,
        ),
      )
      return
    }

    if (method === 'GET' && pathname === '/outside') {
      outsideHits += 1
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(outsidePage())
      return
    }

    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    response.end('not found')
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })

  const port = (server.address() as { port: number }).port
  const url = `http://127.0.0.1:${port}`

  return {
    url,
    origin: url,
    outsideHits() {
      return outsideHits
    },
    invitePosts() {
      return invitePosts
    },
    hopHits() {
      return { ...hopHits }
    },
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
    },
  }
}

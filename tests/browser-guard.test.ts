import { describe, expect, it } from 'vitest'

import { createNavigationGuard } from '../src/tools/browser/navigation-guard.js'

const ORIGIN = 'http://127.0.0.1:8080'
const MAIN_FRAME = 'main-frame'

function url(pathname: string): string {
  return new URL(pathname, ORIGIN).toString()
}

describe('navigation guard · 逐跳判定', () => {
  it('同源多跳逐跳放行，不产生拦截记录', () => {
    const guard = createNavigationGuard({
      allowedOrigin: ORIGIN,
      mainFrameId: MAIN_FRAME,
      now: () => 7,
    })

    const decisions = ['/hop/a', '/hop/b', '/hop/c'].map((pathname) =>
      guard.decide({ url: url(pathname), resourceType: 'Document', frameId: MAIN_FRAME }),
    )

    expect(decisions).toEqual([
      { action: 'continue' },
      { action: 'continue' },
      { action: 'continue' },
    ])
    expect(guard.takeBlocked()).toEqual([])
  })

  it('多跳中只有越界那一跳被请求前拦截', () => {
    const guard = createNavigationGuard({
      allowedOrigin: ORIGIN,
      mainFrameId: MAIN_FRAME,
      now: () => 9,
    })

    expect(
      guard.decide({ url: url('/hop/out-a'), resourceType: 'Document', frameId: MAIN_FRAME }),
    ).toEqual({ action: 'continue' })
    expect(
      guard.decide({ url: url('/hop/out-b'), resourceType: 'Document', frameId: MAIN_FRAME }),
    ).toEqual({ action: 'continue' })

    const blocked = guard.decide({
      url: 'http://localhost:8080/outside',
      resourceType: 'Document',
      frameId: MAIN_FRAME,
    })
    expect(blocked).toEqual({
      action: 'block',
      blocked: { url: 'http://localhost:8080/outside', at: 9 },
    })

    expect(guard.takeBlocked()).toEqual([
      { url: 'http://localhost:8080/outside', at: 9 },
    ])
    expect(guard.takeBlocked()).toEqual([])
  })

  it('子 frame 文档与非文档请求不纳入当前页面策略', () => {
    const guard = createNavigationGuard({
      allowedOrigin: ORIGIN,
      mainFrameId: MAIN_FRAME,
    })

    expect(
      guard.decide({
        url: 'http://elsewhere.test/frame',
        resourceType: 'Document',
        frameId: 'child-frame',
      }),
    ).toEqual({ action: 'continue' })
    expect(
      guard.decide({
        url: 'http://elsewhere.test/script.js',
        resourceType: 'Script',
        frameId: MAIN_FRAME,
      }),
    ).toEqual({ action: 'continue' })
    expect(guard.takeBlocked()).toEqual([])
  })

  it('无法确定 frame 的文档请求按失败关闭处理', () => {
    const guard = createNavigationGuard({
      allowedOrigin: ORIGIN,
      mainFrameId: MAIN_FRAME,
      now: () => 3,
    })

    const decision = guard.decide({
      url: 'http://elsewhere.test/unknown',
      resourceType: 'Document',
    })

    expect(decision.action).toBe('block')
    expect(guard.takeBlocked()).toEqual([
      { url: 'http://elsewhere.test/unknown', at: 3 },
    ])
  })
})

import { describe, expect, it } from 'vitest'

import {
  RUN_MANIFEST_VERSION,
  compareManifest,
  compareManifestInputs,
  configDigest,
  createRunManifest,
  manifestIssues,
  newCaseId,
  newRunId,
  newSessionId,
  runIdIssue,
  type InputVersion,
  type RunManifest,
  type RunManifestInput,
} from '../src/domain/run.js'

const FIXED_NOW = Date.UTC(2026, 11, 2, 10, 15, 30)
const fixedSource = { now: () => FIXED_NOW, random: () => 'a1b2c3' }

describe('run/session/case 标识', () => {
  it('用可读前缀、UTC 时间与短随机生成 run id', () => {
    expect(newRunId(fixedSource)).toBe('run-20261202T101530Z-a1b2c3')
  })

  it('同一注入源生成同一 session 与 case id', () => {
    expect(newSessionId(fixedSource)).toBe('session-20261202T101530Z-a1b2c3')
    expect(newCaseId(fixedSource)).toBe('case-20261202T101530Z-a1b2c3')
  })

  it('重复调用得到相同 id，换时钟或随机源即不同', () => {
    expect(newRunId(fixedSource)).toBe(newRunId(fixedSource))
    expect(newRunId({ ...fixedSource, now: () => FIXED_NOW + 1000 })).not.toBe(newRunId(fixedSource))
    expect(newRunId({ ...fixedSource, random: () => 'z9y8x7' })).not.toBe(newRunId(fixedSource))
  })

  it('去掉随机源中的非字母数字字符并补齐六位', () => {
    expect(newRunId({ ...fixedSource, random: () => 'A1-B2_C3!!' })).toBe(
      'run-20261202T101530Z-a1b2c3',
    )
    expect(newRunId({ ...fixedSource, random: () => 'x' })).toBe('run-20261202T101530Z-x00000')
  })

  it('未注入时钟与随机源时也生成可读 id', () => {
    expect(newRunId()).toMatch(/^run-\d{8}T\d{6}Z-[a-z0-9]{6}$/)
    expect(newSessionId()).toMatch(/^session-\d{8}T\d{6}Z-[a-z0-9]{6}$/)
    expect(newCaseId()).toMatch(/^case-\d{8}T\d{6}Z-[a-z0-9]{6}$/)
  })
})

const PR = {
  baseRef: 'main',
  headRef: 'feature/invite',
  baseSha: '1'.repeat(40),
  headSha: '2'.repeat(40),
  mergeBase: '3'.repeat(40),
}

const CONFIG = { model: 'test-model', budget: { toolCalls: 20, modelTurns: 8 } }

function manifestInput(overrides: Partial<RunManifestInput> = {}): RunManifestInput {
  return {
    runId: 'run-20261202T101530Z-a1b2c3',
    pr: PR,
    knowledgeVersion: '1.0.0',
    config: CONFIG,
    tools: [
      { name: 'changes.diff', version: '1.0.0', phases: ['plan', 'explore', 'diagnose'] },
      { name: 'browser.click', version: '1.0.0', phases: ['explore', 'diagnose'] },
    ],
    startedAt: FIXED_NOW,
    ...overrides,
  }
}

function issuePaths(manifest: RunManifest): string[] {
  return manifestIssues(manifest).map((issue) => issue.path)
}

describe('run manifest', () => {
  it('记录输入版本与工具清单且不产生问题', () => {
    const { manifest, issues } = createRunManifest(manifestInput())

    expect(issues).toEqual([])
    expect(manifest).toEqual({
      version: RUN_MANIFEST_VERSION,
      runId: 'run-20261202T101530Z-a1b2c3',
      pr: PR,
      knowledgeVersion: '1.0.0',
      configDigest: configDigest(CONFIG),
      tools: [
        { name: 'changes.diff', version: '1.0.0' },
        { name: 'browser.click', version: '1.0.0' },
      ],
      phases: ['plan', 'explore', 'diagnose'],
      startedAt: FIXED_NOW,
    })
  })

  it('工具阶段取并集并按 plan / explore / diagnose 排序', () => {
    const { manifest } = createRunManifest(
      manifestInput({ tools: [{ name: 'browser.click', version: '1.0.0', phases: ['diagnose'] }] }),
    )
    expect(manifest.phases).toEqual(['diagnose'])
  })

  it('空 run id、空 base SHA 与空知识版本时指出字段路径', () => {
    const { issues } = createRunManifest(
      manifestInput({
        runId: '',
        pr: { ...PR, baseSha: '' },
        knowledgeVersion: '',
      }),
    )

    expect(issues.map((issue) => issue.path)).toEqual([
      '$.runId',
      '$.pr.baseSha',
      '$.knowledgeVersion',
    ])
    expect(issues.every((issue) => issue.message === 'must not be empty')).toBe(true)
  })

  it('缺少 PR 输入时报告对象缺失而不是静默通过', () => {
    const { manifest } = createRunManifest(
      manifestInput({ pr: undefined as unknown as RunManifestInput['pr'] }),
    )
    expect(manifestIssues(manifest)).toEqual([{ path: '$.pr', message: 'expected object' }])
  })

  it('manifest 出现未声明字段时报告多余属性', () => {
    const { manifest } = createRunManifest(manifestInput())
    const withExtra = { ...manifest, credentials: 'secret' } as unknown as RunManifest
    expect(issuePaths(withExtra)).toEqual(['$.credentials'])
  })
})

describe('配置摘要', () => {
  it('与字段书写顺序无关，与取值有关', () => {
    const digest = configDigest({ model: 'test-model', budget: { toolCalls: 20, modelTurns: 8 } })

    expect(digest).toMatch(/^[0-9a-f]{64}$/)
    expect(configDigest({ budget: { modelTurns: 8, toolCalls: 20 }, model: 'test-model' })).toBe(digest)
    expect(configDigest({ model: 'other-model', budget: { toolCalls: 20, modelTurns: 8 } })).not.toBe(
      digest,
    )
  })

  it('数组顺序参与摘要，空配置也有稳定摘要', () => {
    expect(configDigest({ list: [1, 2] })).not.toBe(configDigest({ list: [2, 1] }))
    expect(configDigest({})).toBe(configDigest({}))
    expect(configDigest({})).toMatch(/^[0-9a-f]{64}$/)
  })
})

const VERSION: InputVersion = {
  pr: { baseSha: PR.baseSha, headSha: PR.headSha, mergeBase: PR.mergeBase },
  knowledgeVersion: '1.0.0',
  config: CONFIG,
}

function manifest(): RunManifest {
  return createRunManifest(manifestInput()).manifest
}

describe('输入版本核对', () => {
  it('版本一致时没有差异', () => {
    expect(compareManifest(manifest(), VERSION)).toEqual([])
  })

  it('任一 SHA 变化时只返回该字段', () => {
    const recorded = manifest()

    expect(
      compareManifest(recorded, {
        ...VERSION,
        pr: { ...VERSION.pr, baseSha: '9'.repeat(40) },
      }),
    ).toEqual([{ field: 'baseSha', recorded: PR.baseSha, current: '9'.repeat(40) }])

    expect(
      compareManifest(recorded, {
        ...VERSION,
        pr: { ...VERSION.pr, headSha: '8'.repeat(40) },
      }),
    ).toEqual([{ field: 'headSha', recorded: PR.headSha, current: '8'.repeat(40) }])

    expect(
      compareManifest(recorded, {
        ...VERSION,
        pr: { ...VERSION.pr, mergeBase: '7'.repeat(40) },
      }),
    ).toEqual([{ field: 'mergeBase', recorded: PR.mergeBase, current: '7'.repeat(40) }])
  })

  it('知识版本变化时返回 knowledgeVersion', () => {
    expect(compareManifest(manifest(), { ...VERSION, knowledgeVersion: '1.1.0' })).toEqual([
      { field: 'knowledgeVersion', recorded: '1.0.0', current: '1.1.0' },
    ])
  })

  it('配置摘要变化时返回 configDigest，且不误报其他字段', () => {
    const changed = { ...CONFIG, budget: { toolCalls: 5, modelTurns: 8 } }
    expect(compareManifest(manifest(), { ...VERSION, config: changed })).toEqual([
      {
        field: 'configDigest',
        recorded: configDigest(CONFIG),
        current: configDigest(changed),
      },
    ])
  })

  it('多处变化按固定字段顺序列出', () => {
    const differences = compareManifest(manifest(), {
      pr: {
        baseSha: '9'.repeat(40),
        headSha: PR.headSha,
        mergeBase: '7'.repeat(40),
      },
      knowledgeVersion: '1.1.0',
      config: { model: 'other-model' },
    })

    expect(differences.map((entry) => entry.field)).toEqual([
      'baseSha',
      'mergeBase',
      'knowledgeVersion',
      'configDigest',
    ])
  })
})

describe('runId 与目录范围校验', () => {
  it('接受生成器产出的 id 与普通目录名', () => {
    expect(runIdIssue(newRunId(fixedSource))).toBeUndefined()
    expect(runIdIssue('run-20261202T101530Z-a1b2c3')).toBeUndefined()
    expect(runIdIssue('case-1')).toBeUndefined()
  })

  it('拒绝越界与非法 id 并给出明确原因', () => {
    expect(runIdIssue('../x')?.code).toBe('path-separator')
    expect(runIdIssue('a/b')?.code).toBe('path-separator')
    expect(runIdIssue('a\\b')?.code).toBe('path-separator')
    expect(runIdIssue('../../etc')?.code).toBe('path-separator')
    expect(runIdIssue('')?.code).toBe('empty')
    expect(runIdIssue('   ')?.code).toBe('empty')
    expect(runIdIssue('..')?.code).toBe('relative-path')
    expect(runIdIssue('.')?.code).toBe('relative-path')
    expect(runIdIssue(undefined)?.code).toBe('not-a-string')
    expect(runIdIssue(42)?.code).toBe('not-a-string')
    expect(runIdIssue('run 1')?.code).toBe('not-a-name')
    expect(runIdIssue('run:1')?.code).toBe('not-a-name')
    expect(runIdIssue('.hidden')?.code).toBe('not-a-name')
  })
})

describe('manifest 与 manifest 的核对', () => {
  it('同一输入无差异，漂移只列变化字段', () => {
    const recorded = manifest()

    expect(compareManifestInputs(recorded, manifest())).toEqual([])
    expect(
      compareManifestInputs(
        recorded,
        createRunManifest(manifestInput({ knowledgeVersion: '2.0.0' })).manifest,
      ),
    ).toEqual([{ field: 'knowledgeVersion', recorded: '1.0.0', current: '2.0.0' }])
    expect(
      compareManifestInputs(
        recorded,
        createRunManifest(manifestInput({ config: { model: 'other-model' } })).manifest,
      ).map((entry) => entry.field),
    ).toEqual(['configDigest'])
    expect(
      compareManifestInputs(
        recorded,
        createRunManifest(
          manifestInput({ pr: { ...PR, headSha: '9'.repeat(40) } }),
        ).manifest,
      ),
    ).toEqual([{ field: 'headSha', recorded: PR.headSha, current: '9'.repeat(40) }])
  })
})

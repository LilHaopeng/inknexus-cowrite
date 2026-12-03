import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { initNovelProject, saveProjectFile } from '../src/server/project-scanner'
import { CoWriteStore } from '../src/server/store'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('store: author edits, canon locks, review-to-annotations, personal styles', () => {
  it('tracks author manual edit diffs and enforces canon lock', () => {
    const ws = makeTempDir('ink-ws-')
    const dataDir = makeTempDir('ink-data-')
    const store = new CoWriteStore(dataDir)
    const { summary } = initNovelProject({ workspaceRoot: ws, title: '铜铃记', store })

    // Initial chapter written by AI
    saveProjectFile({
      projectRoot: summary.rootPath,
      relPath: '正文/第001章_初遇.md',
      content: '# 第001章 初遇\n\n他从袖中取出一枚温润的玉佩，轻轻放在柜台上。',
      source: 'agent',
      store
    })

    // Author manually changes 玉佩 -> 铜铃 in sidebar
    const res = saveProjectFile({
      projectRoot: summary.rootPath,
      relPath: '正文/第001章_初遇.md',
      content: '# 第001章 初遇\n\n他从袖中取出一枚斑驳的铜铃，轻轻放在柜台上。',
      source: 'author',
      store
    })

    expect(res.authorEditSummary).toContain('铜铃')
    const edits = store.listAuthorEdits(summary.rootPath, '正文/第001章_初遇.md')
    expect(edits.length).toBe(1)
    expect(edits[0].summary).toContain('玉佩')

    const snaps = store.listSnapshots(summary.rootPath, '正文/第001章_初遇.md')
    expect(snaps.length).toBeGreaterThanOrEqual(1)

    // Canon lock blocks manual editing
    store.setCanonLock(summary.rootPath, '正文/第001章_初遇.md', true)
    expect(() =>
      saveProjectFile({
        projectRoot: summary.rootPath,
        relPath: '正文/第001章_初遇.md',
        content: 'attempt overwrite',
        source: 'author',
        store
      })
    ).toThrow(/已锁定为正典只读/)
  })

  it('converts independent review report issues into inline annotations and supports dismissal', () => {
    const ws = makeTempDir('ink-ws-')
    const dataDir = makeTempDir('ink-data-')
    const store = new CoWriteStore(dataDir)
    const { summary } = initNovelProject({ workspaceRoot: ws, title: '盲审测试', store })

    const report = store.saveReviewReport(summary.rootPath, {
      status: 'REVISE',
      filesReviewed: ['正文/第001章_开篇.md'],
      wordCount: 3100,
      dimensions: {
        logic: 'PASS',
        canon: 'PASS',
        antiAiSyntax: 'REVISE',
        typosPunctuation: 'PASS',
        pacing: 'PASS',
        styleVoice: 'PASS'
      },
      summary: '开篇切入干脆，但有 2 处说明文解释尾巴建议删去。',
      issues: [
        {
          severity: 'S1',
          dimension: '去AI味与语病',
          file: '正文/第001章_开篇.md',
          quote: '他攥紧了杯子，仿佛在证明自己此刻内心的不平静。',
          issue: '动作后附带说明文解释尾巴',
          suggestion: '删去“仿佛在证明……”半句，让动作本身说话'
        },
        {
          severity: 'S2',
          dimension: '节奏与阅读张力',
          file: '正文/第001章_开篇.md',
          quote: '街角的路灯亮了很久。',
          issue: '转场略平',
          suggestion: '可直接切入进门后的对白'
        }
      ]
    })

    const conv = store.convertReviewIssuesToAnnotations(summary.rootPath, report.id)
    expect(conv.convertedCount).toBe(2)
    expect(conv.annotations.every((a) => a.source === 'reviewer')).toBe(true)

    // Idempotent second conversion
    const conv2 = store.convertReviewIssuesToAnnotations(summary.rootPath, report.id)
    expect(conv2.convertedCount).toBe(0)

    // Dismissing the second issue also marks its linked annotation dismissed
    const secondIssueId = report.issues[1].id
    store.dismissReviewIssue(summary.rootPath, report.id, secondIssueId)
    const anns = store.listAnnotations(summary.rootPath)
    const dismissedAnn = anns.find((a) => a.id === `ann_rev_${secondIssueId}`)
    expect(dismissedAnn?.status).toBe('dismissed')
  })

  it('persists custom personal styles alongside immutable 8 built-in presets', () => {
    const dataDir = makeTempDir('ink-style-')
    const store = new CoWriteStore(dataDir)

    const initial = store.listStyles()
    expect(initial.length).toBe(8)
    expect(store.deleteCustomStyle('builtin-crisp-realist')).toBe(false)

    const saved = store.saveCustomStyle({
      name: '我的江南冷雨风',
      tagline: '短句清冽带一点旧器物气味',
      suitableFor: '古风悬疑',
      perspective: '半步抽离第三人称',
      rhythm: '短句为主，段尾留白',
      sensory: '雨声、木头潮气、灯火',
      dialogue: '克制，少寒暄',
      sampleExcerpt: '石桥下水声很闷，灯笼纸潮得发软，照不见渡口停的是哪家乌篷船。'
    })

    const afterSave = store.listStyles()
    expect(afterSave.length).toBe(9)
    expect(afterSave[0].id).toBe(saved.id)
    expect(afterSave[0].builtin).toBe(false)

    // Reload from disk with a brand-new CoWriteStore instance
    const storeReloaded = new CoWriteStore(dataDir)
    expect(storeReloaded.getStyle(saved.id)?.name).toBe('我的江南冷雨风')

    expect(storeReloaded.deleteCustomStyle(saved.id)).toBe(true)
    expect(storeReloaded.listStyles().length).toBe(8)
  })
})

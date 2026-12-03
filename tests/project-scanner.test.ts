import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assertInsideDir,
  deleteNovelProject,
  initNovelProject,
  listProjectAssets,
  readProjectFile,
  scanWorkspaceProjects
} from '../src/server/project-scanner'
import { CoWriteStore } from '../src/server/store'
import {
  mergeHiddenAgentMetadata,
  splitHiddenAgentMetadata,
  stripMarkupForExport
} from '../src/shared/markup'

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

describe('project-scanner & markup compatibility', () => {
  it('initializes lightweight 5-file project and scans both new and legacy InkNexus projects', () => {
    const ws = makeTempDir('ink-ws-')
    const dataDir = makeTempDir('ink-data-')
    const store = new CoWriteStore(dataDir)

    // Create a legacy InkNexus folder layout inside ws/InkNexus/长文小说/旧卷测试
    const legacyRoot = path.join(ws, 'InkNexus', '长文小说', '旧卷测试')
    fs.mkdirSync(path.join(legacyRoot, '大纲'), { recursive: true })
    fs.mkdirSync(path.join(legacyRoot, '设定', '世界观'), { recursive: true })
    fs.mkdirSync(path.join(legacyRoot, '正文'), { recursive: true })
    fs.writeFileSync(path.join(legacyRoot, '大纲', '00_故事DNA.md'), '# 故事DNA\n核心冲突', 'utf8')
    fs.writeFileSync(
      path.join(legacyRoot, '正文', '第001章_栈桥.md'),
      '---\nStatus: draft\n---\nID: CH-001\n# 第001章 栈桥\n\n夜雨落进木板缝里。',
      'utf8'
    )

    // Create a new lightweight project via initNovelProject
    const created = initNovelProject({
      workspaceRoot: ws,
      title: '新书测试',
      premise: '一间可以典当记忆的旧书店',
      targetChapterWords: 3200,
      store
    })

    expect(created.entryRelPath).toBe('00_创作档案.md')
    expect(fs.existsSync(path.join(created.summary.rootPath, '00_创作档案.md'))).toBe(true)
    expect(fs.existsSync(path.join(created.summary.rootPath, '追踪', '连载备忘.md'))).toBe(true)

    const projects = scanWorkspaceProjects(ws, store)
    const titles = projects.map((p) => p.title)
    expect(titles).toContain('旧卷测试')
    expect(titles).toContain('新书测试')

    const legacy = projects.find((p) => p.title === '旧卷测试')!
    expect(legacy.isLegacyInkNexus).toBe(true)
    expect(legacy.chapterCount).toBe(1)
    expect(legacy.stage).toBe('prose')

    // Also recognize webnovel-long-studio layout even before 正文/ is created
    const longRoot = path.join(ws, 'InkNexus', '长文小说', '商业长篇测试')
    fs.mkdirSync(path.join(longRoot, '阶段细纲'), { recursive: true })
    fs.writeFileSync(path.join(longRoot, '00_书名简介与世界观卡.md'), '# 书名简介\n核心升级', 'utf8')
    const afterLong = scanWorkspaceProjects(ws, store)
    const longProj = afterLong.find((p) => p.title === '商业长篇测试')
    expect(longProj).toBeDefined()
    expect(longProj!.isLegacyInkNexus).toBe(true)

    const legacyAssets = listProjectAssets(legacy.rootPath, store)
    expect(legacyAssets.some((a) => a.category === 'prose' && a.relPath === '正文/第001章_栈桥.md')).toBe(true)

    const file = readProjectFile(legacy.rootPath, '正文/第001章_栈桥.md', store)
    expect(file.wordCount).toBeGreaterThan(5)
  })

  it('blocks path traversal outside project root', () => {
    const proj = makeTempDir('ink-proj-')
    expect(() => assertInsideDir(proj, '../outside.md')).toThrow(/安全校验失败/)
    expect(assertInsideDir(proj, '正文/第001章.md')).toBe(path.join(proj, '正文', '第001章.md'))
  })

  it('splits, merges, and strips hidden agent metadata cleanly', () => {
    const raw = `---\ntitle: 测试\n---\nID: CH-001\nStatus: draft\nL1: 场景一\n\n# 第一章\n\n雨落在屋檐上。`
    const { hiddenHeader, cleanBody } = splitHiddenAgentMetadata(raw)
    expect(hiddenHeader).toContain('ID: CH-001')
    expect(cleanBody).toBe('# 第一章\n\n雨落在屋檐上。')

    const merged = mergeHiddenAgentMetadata(hiddenHeader, '# 第一章\n\n雨落在青瓦上。')
    expect(merged).toContain('ID: CH-001')
    expect(merged).toContain('雨落在青瓦上。')

    const exported = stripMarkupForExport(raw)
    expect(exported).not.toContain('ID: CH-001')
    expect(exported).not.toContain('Status:')
    expect(exported).toContain('雨落在屋檐上。')
  })

  it('safely deletes a novel project and refuses deleting workspace root', async () => {
    const ws = makeTempDir('ink-del-ws-')
    const dataDir = makeTempDir('ink-del-data-')
    const store = new CoWriteStore(dataDir)
    const created = initNovelProject({
      workspaceRoot: ws,
      title: '待删草稿书',
      protagonistGender: '女',
      protagonistName: '陈知微',
      store
    })

    const archive = fs.readFileSync(path.join(created.summary.rootPath, '00_创作档案.md'), 'utf8')
    expect(archive).toContain('主角性别**：女')

    await expect(
      deleteNovelProject({
        projectRoot: ws,
        workspaceRoot: ws,
        mode: 'permanent',
        store
      })
    ).rejects.toThrow(/安全拒绝/)

    const res = await deleteNovelProject({
      projectRoot: created.summary.rootPath,
      workspaceRoot: ws,
      mode: 'permanent',
      store
    })
    expect(res.ok).toBe(true)
    expect(fs.existsSync(created.summary.rootPath)).toBe(false)
  })
})

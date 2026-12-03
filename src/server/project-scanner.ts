import { execFile } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { countChineseWords } from '../shared/markup'
import type { AssetCategory, AssetItem, ProjectSummary, WorkflowStage } from '../shared/types'
import { CoWriteStore, hashProjectId } from './store'

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.agents',
  '.qa',
  'dist',
  'build',
  'out',
  'release',
  'inknexus-studio',
  'inknexus-cowrite',
  'skill_packages',
  '扫榜',
  '交付',
  '版本',
  '.backups'
])

const CONTAINER_DIRS = new Set(['InkNexus', '长文小说', '短篇网文', 'AI剧本', '未分类', 'works', 'novels'])

export function assertInsideDir(rootDir: string, targetRelOrAbs: string): string {
  const resolvedRoot = path.resolve(rootDir)
  const resolvedTarget = path.resolve(resolvedRoot, targetRelOrAbs)
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`安全校验失败：路径超出作品根目录 (${targetRelOrAbs})`)
  }
  return resolvedTarget
}

export function computeFileRev(absPath: string): { mtimeMs: number; rev: string } {
  const stat = fs.statSync(absPath)
  const content = fs.readFileSync(absPath)
  const hash = crypto.createHash('sha1').update(content).digest('hex').slice(0, 10)
  return {
    mtimeMs: stat.mtimeMs,
    rev: `${Math.round(stat.mtimeMs)}-${stat.size}-${hash}`
  }
}

export function classifyAssetCategory(relPath: string): AssetCategory {
  const norm = relPath.replace(/\\/g, '/').toLowerCase()
  const base = path.basename(norm)
  if (
    norm.startsWith('追踪/') ||
    base === '00_创作档案.md' ||
    base.includes('声口卡') ||
    base.includes('写作状态') ||
    base.includes('连载备忘') ||
    base.includes('台账') ||
    base.includes('交接') ||
    base.includes('readme')
  ) {
    return 'meta'
  }
  if (norm.startsWith('设定/') || /世界观|设定|人物|角色/.test(base)) {
    return 'world'
  }
  if (norm.startsWith('大纲/') || norm.startsWith('阶段细纲/') || /大纲|细纲|故事dna|故事架构|节拍|卡点/.test(base)) {
    return 'outline'
  }
  if (norm.startsWith('正文/') || norm.startsWith('剧本/') || /第\d+[章节集回]/.test(base)) {
    return 'prose'
  }
  return 'meta'
}

export function isLegacyInkNexusProject(projectRoot: string): boolean {
  return (
    fs.existsSync(path.join(projectRoot, '大纲', '00_故事DNA.md')) ||
    fs.existsSync(path.join(projectRoot, '设定', '世界观')) ||
    fs.existsSync(path.join(projectRoot, '00_脑洞与节拍.md')) ||
    fs.existsSync(path.join(projectRoot, '00_书名简介与世界观卡.md')) ||
    fs.existsSync(path.join(projectRoot, '阶段细纲')) ||
    fs.existsSync(path.join(projectRoot, '00_季播总案与资产表.md'))
  )
}

export function inferProjectStage(
  projectRoot: string,
  assets: AssetItem[],
  store: CoWriteStore
): WorkflowStage {
  const saved = store.getStageState(projectRoot)
  if (saved?.stage) return saved.stage

  const reviews = store.listReviews(projectRoot)
  if (reviews.length > 0) return 'review'

  const proseChapters = assets.filter((a) => a.category === 'prose' && !a.name.includes('试笔'))
  if (proseChapters.length > 0) return 'prose'

  const hasStyleCard = assets.some((a) => a.name.includes('声口卡') || a.name.includes('试笔'))
  if (hasStyleCard) return 'style'

  const hasOutline = assets.some((a) => a.category === 'outline')
  if (hasOutline) return 'outline'

  const hasWorld = assets.some((a) => a.category === 'world')
  if (hasWorld) return 'world'

  return 'spark'
}

function hasNovelProjectMarkers(dirPath: string): boolean {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true })
  } catch {
    return false
  }
  const baseName = path.basename(dirPath)
  if (CONTAINER_DIRS.has(baseName)) return false

  return entries.some(
    (e) =>
      (e.isDirectory() && ['正文', '大纲', '阶段细纲', '设定', '剧本'].includes(e.name)) ||
      (e.isFile() &&
        [
          '00_创作档案.md',
          '00_故事DNA.md',
          '00_脑洞与节拍.md',
          '00_书名简介与世界观卡.md',
          '01_人物卡与冲突网.md',
          '00_季播总案与资产表.md'
        ].includes(e.name))
  )
}

export function listProjectAssets(projectRoot: string, store: CoWriteStore): AssetItem[] {
  const resolvedRoot = path.resolve(projectRoot)
  if (!fs.existsSync(resolvedRoot)) return []
  const locks = new Set(store.listCanonLocks(resolvedRoot))
  const items: AssetItem[] = []

  const walk = (dir: string, depth: number) => {
    if (depth > 4) return
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue
        walk(path.join(dir, entry.name), depth + 1)
      } else if (entry.isFile() && /\.(md|txt)$/i.test(entry.name)) {
        const absPath = path.join(dir, entry.name)
        const relPath = path.relative(resolvedRoot, absPath).replace(/\\/g, '/')
        const content = fs.readFileSync(absPath, 'utf8')
        const { mtimeMs, rev } = computeFileRev(absPath)
        items.push({
          relPath,
          absPath,
          name: entry.name,
          displayName: entry.name.replace(/\.(md|txt)$/i, ''),
          category: classifyAssetCategory(relPath),
          wordCount: countChineseWords(content),
          locked: locks.has(relPath),
          mtimeMs,
          rev
        })
      }
    }
  }

  walk(resolvedRoot, 0)
  return items
}

export function buildProjectSummary(
  projectRoot: string,
  store: CoWriteStore,
  defaultWorkspaceRoot: string
): ProjectSummary {
  const resolvedRoot = path.resolve(projectRoot)
  const assets = listProjectAssets(resolvedRoot, store)
  const proseDocs = assets.filter((a) => a.category === 'prose' && !a.name.includes('试笔'))
  const wordCount = proseDocs.reduce((sum, item) => sum + item.wordCount, 0)
  const latestMtime = assets.reduce((max, item) => Math.max(max, item.mtimeMs), 0)
  const fallbackMtime = fs.existsSync(resolvedRoot) ? fs.statSync(resolvedRoot).mtimeMs : Date.now()

  return {
    id: hashProjectId(resolvedRoot),
    title: path.basename(resolvedRoot),
    rootPath: resolvedRoot,
    chapterCount: proseDocs.length,
    wordCount,
    stage: inferProjectStage(resolvedRoot, assets, store),
    isLegacyInkNexus: isLegacyInkNexusProject(resolvedRoot),
    lastModified: latestMtime || fallbackMtime,
    lastOpenedRelPath: store.getLastOpenedFile(resolvedRoot, defaultWorkspaceRoot)
  }
}

export function scanWorkspaceProjects(
  workspaceRoot: string,
  store: CoWriteStore
): ProjectSummary[] {
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) return []
  const resolvedWs = path.resolve(workspaceRoot)
  const found: ProjectSummary[] = []
  const seen = new Set<string>()

  const inspect = (dirPath: string, depth: number) => {
    if (depth > 3 || !fs.existsSync(dirPath)) return
    const key = path.resolve(dirPath).toLowerCase()
    if (seen.has(key)) return

    if (depth > 0 && hasNovelProjectMarkers(dirPath)) {
      seen.add(key)
      found.push(buildProjectSummary(dirPath, store, resolvedWs))
      return
    }
    if (depth === 0 && hasNovelProjectMarkers(dirPath)) {
      seen.add(key)
      found.push(buildProjectSummary(dirPath, store, resolvedWs))
      return
    }

    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue
      inspect(path.join(dirPath, entry.name), depth + 1)
    }
  }

  inspect(resolvedWs, 0)
  return found.sort((a, b) => b.lastModified - a.lastModified)
}

export function initNovelProject(params: {
  workspaceRoot: string
  title: string
  premise?: string
  protagonistGender?: string
  protagonistName?: string
  pacingMode?: string
  totalWordCount?: string
  plannedChapters?: string
  targetChapterWords?: number
  store: CoWriteStore
}): { summary: ProjectSummary; entryRelPath: string } {
  const safeTitle =
    params.title.trim().replace(/[\\/:*?"<>|]/g, '_').replace(/^[. ]+|[. ]+$/g, '') || '未命名新书'

  const baseContainer = fs.existsSync(path.join(params.workspaceRoot, 'InkNexus', '长文小说'))
    ? path.join(params.workspaceRoot, 'InkNexus', '长文小说')
    : params.workspaceRoot

  const projectRoot = path.join(baseContainer, safeTitle)
  fs.mkdirSync(path.join(projectRoot, '设定'), { recursive: true })
  fs.mkdirSync(path.join(projectRoot, '大纲'), { recursive: true })
  fs.mkdirSync(path.join(projectRoot, '正文'), { recursive: true })
  fs.mkdirSync(path.join(projectRoot, '追踪'), { recursive: true })

  const archivePath = path.join(projectRoot, '00_创作档案.md')
  if (!fs.existsSync(archivePath)) {
    const archiveContent = `# 《${safeTitle}》创作档案

## 一、核心主题与灵感火花
${params.premise?.trim() || '（待与写手共创确定）'}

## 二、人物与情感引擎
- **主角性别**：${params.protagonistGender?.trim() || '（待与写手确认）'}
- **主角姓名**：${params.protagonistName?.trim() || '（待与写手确认，按性别给 3 个备选）'}
- **主角核心欲望**：（待确认）
- **最怕失去的东西 / 软肋**：（待确认）
- **核心对手 / 关系拉扯**：（待确认）
- **读者核心情绪体验**：（待确认）

## 三、篇幅、章节与节奏档位
- **节奏偏好**：${params.pacingMode?.trim() || '待与写手确认（网文快节奏 / 精品中长篇 / 细腻短篇）'}
- **预计总字数**：${params.totalWordCount?.trim() || '待与写手确认（可先暂定，随时调整）'}
- **预计章节数**：${params.plannedChapters?.trim() || '待与写手确认（是否分章及大致章数）'}
- **单章目标字数**：约 ${params.targetChapterWords ?? 3000} 字
- **细纲产出方式**：待确认（全本一次出 / 滚动 1–5 章）
`
    fs.writeFileSync(archivePath, archiveContent, 'utf8')
  }

  const memoPath = path.join(projectRoot, '追踪', '连载备忘.md')
  if (!fs.existsSync(memoPath)) {
    fs.writeFileSync(
      memoPath,
      `# 《${safeTitle}》连载备忘（轻量状态，控制在 1–2 KB 内）

- **当前时间线**：尚未开篇
- **主要人物最新状态**：待初始化
- **活跃伏笔**：暂无
- **上章尾钩**：暂无
`,
      'utf8'
    )
  }

  params.store.setStageState(projectRoot, {
    stage: 'spark',
    activeRole: '主编主控',
    note: '新作品已初始化，等待与写手共创主题与故事核'
  })
  params.store.rememberOpenedFile(projectRoot, '00_创作档案.md', params.workspaceRoot)

  return {
    summary: buildProjectSummary(projectRoot, params.store, params.workspaceRoot),
    entryRelPath: '00_创作档案.md'
  }
}

export function readProjectFile(
  projectRoot: string,
  relPath: string,
  store: CoWriteStore
): {
  relPath: string
  absPath: string
  displayName: string
  content: string
  wordCount: number
  locked: boolean
  rev: string
} {
  const normRel = relPath.replace(/\\/g, '/')
  const absPath = assertInsideDir(projectRoot, normRel)
  if (!fs.existsSync(absPath)) {
    throw new Error(`文件不存在：${normRel}`)
  }
  const content = fs.readFileSync(absPath, 'utf8')
  const { rev } = computeFileRev(absPath)
  const locked = store.listCanonLocks(projectRoot).includes(normRel)

  return {
    relPath: normRel,
    absPath,
    displayName: path.basename(normRel).replace(/\.(md|txt)$/i, ''),
    content,
    wordCount: countChineseWords(content),
    locked,
    rev
  }
}

export function saveProjectFile(params: {
  projectRoot: string
  relPath: string
  content: string
  source: 'author' | 'agent' | 'restore'
  createSnapshot?: boolean
  store: CoWriteStore
}): {
  relPath: string
  wordCount: number
  rev: string
  authorEditSummary?: string
} {
  const normRel = params.relPath.replace(/\\/g, '/')
  const absPath = assertInsideDir(params.projectRoot, normRel)

  if (params.source === 'author' && params.store.listCanonLocks(params.projectRoot).includes(normRel)) {
    throw new Error(`文件「${normRel}」已锁定为正典只读，请先解除锁定后再编辑`)
  }

  const existed = fs.existsSync(absPath)
  const prevContent = existed ? fs.readFileSync(absPath, 'utf8') : ''

  fs.mkdirSync(path.dirname(absPath), { recursive: true })
  fs.writeFileSync(absPath, params.content, 'utf8')

  let authorEditSummary: string | undefined
  if (params.source === 'author' && existed && prevContent !== params.content) {
    const rec = params.store.recordAuthorEdit(params.projectRoot, normRel, prevContent, params.content)
    authorEditSummary = rec?.summary
  }

  if (params.createSnapshot || (existed && prevContent !== params.content)) {
    params.store.createSnapshot(params.projectRoot, normRel, params.content, params.source)
  }

  const { rev } = computeFileRev(absPath)
  return {
    relPath: normRel,
    wordCount: countChineseWords(params.content),
    rev,
    authorEditSummary
  }
}

export function removeDirRecursiveSafe(targetPath: string): void {
  if (!fs.existsSync(targetPath)) return
  const stat = fs.lstatSync(targetPath)
  if (!stat.isDirectory()) {
    fs.unlinkSync(targetPath)
    return
  }
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    const full = path.join(targetPath, entry.name)
    if (entry.isDirectory()) removeDirRecursiveSafe(full)
    else fs.unlinkSync(full)
  }
  fs.rmdirSync(targetPath)
}

export async function deleteNovelProject(params: {
  projectRoot: string
  workspaceRoot: string
  mode: 'trash' | 'permanent'
  store: CoWriteStore
}): Promise<{ ok: boolean; deletedTitle: string; mode: 'trash' | 'permanent'; message: string }> {
  const resolvedProject = path.resolve(params.projectRoot)
  const resolvedWorkspace = path.resolve(params.workspaceRoot)
  const baseName = path.basename(resolvedProject)

  if (!fs.existsSync(resolvedProject) || !fs.statSync(resolvedProject).isDirectory()) {
    throw new Error(`作品目录不存在：${resolvedProject}`)
  }

  // Strict safety guards: never delete workspace root, home dir, filesystem root, or category containers
  const parsed = path.parse(resolvedProject)
  if (
    resolvedProject.toLowerCase() === parsed.root.toLowerCase() ||
    resolvedProject.toLowerCase() === os.homedir().toLowerCase() ||
    resolvedProject.toLowerCase() === resolvedWorkspace.toLowerCase() ||
    CONTAINER_DIRS.has(baseName)
  ) {
    throw new Error(`安全拒绝：不能删除根目录或系统容器目录（${baseName}）`)
  }

  const isInsideWs = resolvedProject
    .toLowerCase()
    .startsWith((resolvedWorkspace + path.sep).toLowerCase())
  if (!isInsideWs && !hasNovelProjectMarkers(resolvedProject)) {
    throw new Error('安全拒绝：目标目录不在当前工作区内且不含小说工程标记')
  }

  let actualMode: 'trash' | 'permanent' = params.mode
  if (params.mode === 'trash' && process.platform === 'win32') {
    const escaped = resolvedProject.replace(/'/g, "''")
    const psScript = `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${escaped}', 'OnlyErrorDialogs', 'SendToRecycleBin')`
    await new Promise<void>((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psScript],
        { timeout: 30_000, windowsHide: true },
        (err) => {
          if (err && fs.existsSync(resolvedProject)) reject(err)
          else resolve()
        }
      )
    })
  } else if (params.mode === 'trash' && process.platform === 'darwin') {
    const trashTarget = path.join(os.homedir(), '.Trash', `${baseName}_${Date.now()}`)
    fs.renameSync(resolvedProject, trashTarget)
  } else {
    actualMode = 'permanent'
    removeDirRecursiveSafe(resolvedProject)
  }

  params.store.deleteProjectData(resolvedProject, resolvedWorkspace)

  return {
    ok: true,
    deletedTitle: baseName,
    mode: actualMode,
    message:
      actualMode === 'trash'
        ? `已将《${baseName}》移入系统回收站（如需恢复可在回收站找回）`
        : `已永久删除《${baseName}》及其本地工程目录`
  }
}

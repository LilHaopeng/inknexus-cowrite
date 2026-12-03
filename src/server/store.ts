import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import DiffMatchPatch from 'diff-match-patch'
import { BUILTIN_STYLES } from '../shared/builtin-styles'
import { countChineseWords } from '../shared/markup'
import type {
  AnnotationCategory,
  AnnotationItem,
  AnnotationSource,
  AnnotationStatus,
  AuthorEditHunk,
  AuthorEditRecord,
  ReviewIssue,
  ReviewReport,
  ReviewSeverity,
  SnapshotInfo,
  StageState,
  StyleCard
} from '../shared/types'

export interface PluginState {
  workspaceRoot: string
  lastProjectRoot?: string
  lastOpenedByProject: Record<string, string>
}

const MAX_SNAPSHOTS_PER_FILE = 30
const MAX_AUTHOR_EDITS_PER_PROJECT = 12
const MAX_REVIEWS_PER_PROJECT = 30

export function hashProjectId(projectRoot: string): string {
  const normalized = path.resolve(projectRoot).toLowerCase()
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16)
}

function hashFileKey(relPath: string): string {
  const norm = relPath.replace(/\\/g, '/').toLowerCase()
  return crypto.createHash('sha1').update(norm).digest('hex').slice(0, 14)
}

function safeReadJson<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback
    const raw = fs.readFileSync(filePath, 'utf8')
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function removeDirRecursiveSafe(targetPath: string): void {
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

function safeWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, filePath)
}

function compactSnippet(text: string, maxLen = 90): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, maxLen - 1)}…`
}

export function extractAuthorDiffHunks(before: string, after: string): AuthorEditHunk[] {
  if (before === after) return []
  const dmp = new DiffMatchPatch()
  const diffs = dmp.diff_main(before, after)
  dmp.diff_cleanupSemantic(diffs)

  const hunks: AuthorEditHunk[] = []
  let i = 0
  while (i < diffs.length && hunks.length < 5) {
    const [op] = diffs[i]
    if (op === 0) {
      i++
      continue
    }
    const prevContext =
      i > 0 && diffs[i - 1][0] === 0
        ? diffs[i - 1][1].replace(/\r?\n+/g, ' ').slice(-8)
        : ''
    let removed = ''
    let added = ''
    while (i < diffs.length && diffs[i][0] !== 0) {
      if (diffs[i][0] === -1) removed += diffs[i][1]
      if (diffs[i][0] === 1) added += diffs[i][1]
      i++
    }
    const nextContext =
      i < diffs.length && diffs[i][0] === 0
        ? diffs[i][1].replace(/\r?\n+/g, ' ').slice(0, 8)
        : ''

    const hasChange = Boolean(removed.trim() || added.trim())
    if (hasChange) {
      const cleanRem = removed.trim()
        ? compactSnippet(`${prevContext}${removed}${nextContext}`, 90)
        : ''
      const cleanAdd = added.trim()
        ? compactSnippet(`${prevContext}${added}${nextContext}`, 90)
        : ''
      hunks.push({ removed: cleanRem, added: cleanAdd })
    }
  }
  return hunks
}

export class CoWriteStore {
  public readonly dataDir: string

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir)
    fs.mkdirSync(this.dataDir, { recursive: true })
  }

  private statePath(): string {
    return path.join(this.dataDir, 'state.json')
  }

  private stylesDir(): string {
    return path.join(this.dataDir, 'styles')
  }

  private projectDir(projectRoot: string): string {
    return path.join(this.dataDir, 'projects', hashProjectId(projectRoot))
  }

  // ---- Global state ----

  getState(defaultWorkspaceRoot: string): PluginState {
    const saved = safeReadJson<Partial<PluginState>>(this.statePath(), {})
    return {
      workspaceRoot: saved.workspaceRoot || defaultWorkspaceRoot,
      lastProjectRoot: saved.lastProjectRoot,
      lastOpenedByProject: saved.lastOpenedByProject ?? {}
    }
  }

  updateState(patch: Partial<PluginState>, defaultWorkspaceRoot: string): PluginState {
    const current = this.getState(defaultWorkspaceRoot)
    const next: PluginState = {
      ...current,
      ...patch,
      lastOpenedByProject: {
        ...current.lastOpenedByProject,
        ...(patch.lastOpenedByProject ?? {})
      }
    }
    safeWriteJson(this.statePath(), next)
    return next
  }

  rememberOpenedFile(projectRoot: string, relPath: string, defaultWorkspaceRoot: string): void {
    const id = hashProjectId(projectRoot)
    const current = this.getState(defaultWorkspaceRoot)
    current.lastProjectRoot = path.resolve(projectRoot)
    current.lastOpenedByProject[id] = relPath.replace(/\\/g, '/')
    safeWriteJson(this.statePath(), current)
  }

  getLastOpenedFile(projectRoot: string, defaultWorkspaceRoot: string): string | undefined {
    const id = hashProjectId(projectRoot)
    return this.getState(defaultWorkspaceRoot).lastOpenedByProject[id]
  }

  deleteProjectData(projectRoot: string, defaultWorkspaceRoot: string): void {
    const id = hashProjectId(projectRoot)
    const dir = this.projectDir(projectRoot)
    if (fs.existsSync(dir)) {
      removeDirRecursiveSafe(dir)
    }
    const state = this.getState(defaultWorkspaceRoot)
    let changed = false
    if (state.lastProjectRoot && hashProjectId(state.lastProjectRoot) === id) {
      delete state.lastProjectRoot
      changed = true
    }
    if (state.lastOpenedByProject[id]) {
      delete state.lastOpenedByProject[id]
      changed = true
    }
    if (changed) {
      safeWriteJson(this.statePath(), state)
    }
  }

  // ---- Stage status ----

  getStageState(projectRoot: string): StageState | null {
    return safeReadJson<StageState | null>(path.join(this.projectDir(projectRoot), 'stage.json'), null)
  }

  setStageState(projectRoot: string, state: Omit<StageState, 'updatedAt'>): StageState {
    const record: StageState = { ...state, updatedAt: Date.now() }
    safeWriteJson(path.join(this.projectDir(projectRoot), 'stage.json'), record)
    return record
  }

  // ---- Canon locks ----

  listCanonLocks(projectRoot: string): string[] {
    return safeReadJson<string[]>(path.join(this.projectDir(projectRoot), 'canon-locks.json'), [])
  }

  setCanonLock(projectRoot: string, relPath: string, locked: boolean): string[] {
    const norm = relPath.replace(/\\/g, '/')
    const set = new Set(this.listCanonLocks(projectRoot))
    if (locked) set.add(norm)
    else set.delete(norm)
    const list = Array.from(set).sort()
    safeWriteJson(path.join(this.projectDir(projectRoot), 'canon-locks.json'), list)
    return list
  }

  // ---- Snapshots & Author manual edit diffs ----

  createSnapshot(
    projectRoot: string,
    relPath: string,
    content: string,
    source: 'author' | 'agent' | 'restore'
  ): SnapshotInfo {
    const norm = relPath.replace(/\\/g, '/')
    const dir = path.join(this.projectDir(projectRoot), 'snapshots', hashFileKey(norm))
    fs.mkdirSync(dir, { recursive: true })
    const now = Date.now()
    const id = `snap_${now}_${Math.random().toString(36).slice(2, 6)}`
    const contentFile = path.join(dir, `${id}.md`)
    fs.writeFileSync(contentFile, content, 'utf8')

    const indexPath = path.join(dir, 'index.json')
    const list = safeReadJson<SnapshotInfo[]>(indexPath, [])
    const entry: SnapshotInfo = {
      id,
      filePath: norm,
      createdAt: now,
      source,
      wordCount: countChineseWords(content),
      preview: compactSnippet(content, 100)
    }
    list.unshift(entry)

    while (list.length > MAX_SNAPSHOTS_PER_FILE) {
      const removed = list.pop()
      if (removed) {
        const oldPath = path.join(dir, `${removed.id}.md`)
        if (fs.existsSync(oldPath)) fs.rmSync(oldPath, { force: true })
      }
    }
    safeWriteJson(indexPath, list)
    return entry
  }

  listSnapshots(projectRoot: string, relPath: string): SnapshotInfo[] {
    const norm = relPath.replace(/\\/g, '/')
    const indexPath = path.join(this.projectDir(projectRoot), 'snapshots', hashFileKey(norm), 'index.json')
    return safeReadJson<SnapshotInfo[]>(indexPath, [])
  }

  readSnapshotContent(projectRoot: string, relPath: string, snapshotId: string): string | null {
    const norm = relPath.replace(/\\/g, '/')
    const safeId = path.basename(snapshotId)
    const contentPath = path.join(this.projectDir(projectRoot), 'snapshots', hashFileKey(norm), `${safeId}.md`)
    if (!fs.existsSync(contentPath)) return null
    return fs.readFileSync(contentPath, 'utf8')
  }

  recordAuthorEdit(projectRoot: string, relPath: string, before: string, after: string): AuthorEditRecord | null {
    const hunks = extractAuthorDiffHunks(before, after)
    if (hunks.length === 0) return null

    const norm = relPath.replace(/\\/g, '/')
    const summary = hunks
      .slice(0, 3)
      .map((h) => {
        if (h.removed && h.added) return `将「${h.removed}」改为「${h.added}」`
        if (h.added) return `新增「${h.added}」`
        return `删去「${h.removed}」`
      })
      .join('；')

    const record: AuthorEditRecord = {
      id: `edit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      filePath: norm,
      timestamp: Date.now(),
      summary,
      hunks
    }

    const file = path.join(this.projectDir(projectRoot), 'author-edits.json')
    const list = safeReadJson<AuthorEditRecord[]>(file, [])
    // Coalesce consecutive rapid edits to the same file within 12 seconds so auto-save stays tidy
    if (list.length > 0 && list[0].filePath === norm && record.timestamp - list[0].timestamp < 12_000) {
      list[0] = record
    } else {
      list.unshift(record)
    }
    safeWriteJson(file, list.slice(0, MAX_AUTHOR_EDITS_PER_PROJECT))
    return record
  }

  listAuthorEdits(projectRoot: string, relPath?: string): AuthorEditRecord[] {
    const file = path.join(this.projectDir(projectRoot), 'author-edits.json')
    const list = safeReadJson<AuthorEditRecord[]>(file, [])
    if (!relPath) return list
    const norm = relPath.replace(/\\/g, '/')
    return list.filter((e) => e.filePath === norm)
  }

  // ---- Annotations ----

  listAnnotations(projectRoot: string, relPath?: string): AnnotationItem[] {
    const file = path.join(this.projectDir(projectRoot), 'annotations.json')
    const list = safeReadJson<AnnotationItem[]>(file, [])
    if (!relPath) return list
    const norm = relPath.replace(/\\/g, '/')
    return list.filter((a) => a.filePath === norm)
  }

  upsertAnnotation(
    projectRoot: string,
    input: {
      id?: string
      filePath: string
      quote: string
      category: AnnotationCategory
      source?: AnnotationSource
      severity?: ReviewSeverity
      dimension?: string
      body: string
      suggestion?: string
      status?: AnnotationStatus
    }
  ): AnnotationItem[] {
    const file = path.join(this.projectDir(projectRoot), 'annotations.json')
    const list = safeReadJson<AnnotationItem[]>(file, [])
    const now = Date.now()
    const normPath = input.filePath.replace(/\\/g, '/')
    const existingIdx = input.id ? list.findIndex((a) => a.id === input.id) : -1

    if (existingIdx >= 0) {
      const prev = list[existingIdx]
      list[existingIdx] = {
        ...prev,
        ...input,
        filePath: normPath,
        updatedAt: now
      }
    } else {
      const created: AnnotationItem = {
        id: input.id || `ann_${now}_${Math.random().toString(36).slice(2, 6)}`,
        filePath: normPath,
        quote: input.quote.trim(),
        category: input.category,
        source: input.source ?? 'author',
        severity: input.severity,
        dimension: input.dimension,
        body: input.body.trim(),
        suggestion: input.suggestion?.trim(),
        status: input.status ?? 'open',
        replies: [],
        createdAt: now,
        updatedAt: now
      }
      list.unshift(created)
    }

    safeWriteJson(file, list)
    return list
  }

  updateAnnotationStatus(projectRoot: string, id: string, status: AnnotationStatus): AnnotationItem[] {
    const file = path.join(this.projectDir(projectRoot), 'annotations.json')
    const list = safeReadJson<AnnotationItem[]>(file, [])
    const target = list.find((a) => a.id === id)
    if (target) {
      target.status = status
      target.updatedAt = Date.now()
      safeWriteJson(file, list)
    }
    return list
  }

  addAnnotationReply(projectRoot: string, id: string, author: string, body: string): AnnotationItem[] {
    const file = path.join(this.projectDir(projectRoot), 'annotations.json')
    const list = safeReadJson<AnnotationItem[]>(file, [])
    const target = list.find((a) => a.id === id)
    if (target && body.trim()) {
      target.replies.push({
        id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        author: author || '作者',
        body: body.trim(),
        createdAt: Date.now()
      })
      target.updatedAt = Date.now()
      safeWriteJson(file, list)
    }
    return list
  }

  deleteAnnotation(projectRoot: string, id: string): AnnotationItem[] {
    const file = path.join(this.projectDir(projectRoot), 'annotations.json')
    const list = safeReadJson<AnnotationItem[]>(file, []).filter((a) => a.id !== id)
    safeWriteJson(file, list)
    return list
  }

  // ---- Independent Reviews & Review -> Annotation conversion ----

  listReviews(projectRoot: string): ReviewReport[] {
    const file = path.join(this.projectDir(projectRoot), 'reviews.json')
    return safeReadJson<ReviewReport[]>(file, [])
  }

  saveReviewReport(
    projectRoot: string,
    payload: {
      status: 'PASS' | 'REVISE'
      filesReviewed: string[]
      wordCount: number
      dimensions: Record<string, 'PASS' | 'REVISE'>
      summary: string
      issues: Array<Omit<ReviewIssue, 'id'> & { id?: string }>
    }
  ): ReviewReport {
    const file = path.join(this.projectDir(projectRoot), 'reviews.json')
    const list = safeReadJson<ReviewReport[]>(file, [])
    const now = Date.now()
    const report: ReviewReport = {
      id: `rev_${now}_${Math.random().toString(36).slice(2, 5)}`,
      projectRoot: path.resolve(projectRoot),
      createdAt: now,
      status: payload.status,
      filesReviewed: payload.filesReviewed.map((f) => f.replace(/\\/g, '/')),
      wordCount: payload.wordCount,
      dimensions: payload.dimensions,
      summary: payload.summary,
      issues: payload.issues.map((item, idx) => ({
        ...item,
        id: item.id || `iss_${now}_${idx + 1}`,
        file: item.file.replace(/\\/g, '/')
      }))
    }
    list.unshift(report)
    safeWriteJson(file, list.slice(0, MAX_REVIEWS_PER_PROJECT))
    return report
  }

  convertReviewIssuesToAnnotations(
    projectRoot: string,
    reviewId: string,
    issueIds?: string[]
  ): { convertedCount: number; annotations: AnnotationItem[]; reviews: ReviewReport[] } {
    const reviewsFile = path.join(this.projectDir(projectRoot), 'reviews.json')
    const reviews = safeReadJson<ReviewReport[]>(reviewsFile, [])
    const report = reviews.find((r) => r.id === reviewId)
    if (!report) {
      return { convertedCount: 0, annotations: this.listAnnotations(projectRoot), reviews }
    }

    const filterSet = issueIds && issueIds.length > 0 ? new Set(issueIds) : null
    let convertedCount = 0
    let annotations = this.listAnnotations(projectRoot)

    for (const issue of report.issues) {
      if (filterSet && !filterSet.has(issue.id)) continue
      if (issue.dismissed) continue
      if (issue.convertedAnnotationId && annotations.some((a) => a.id === issue.convertedAnnotationId)) {
        continue
      }
      const annId = `ann_rev_${issue.id}`
      annotations = this.upsertAnnotation(projectRoot, {
        id: annId,
        filePath: issue.file || report.filesReviewed[0] || '',
        quote: issue.quote,
        category: 'review',
        source: 'reviewer',
        severity: issue.severity,
        dimension: issue.dimension,
        body: `[独立编辑·${issue.dimension}] ${issue.issue}`,
        suggestion: issue.suggestion,
        status: 'open'
      })
      issue.convertedAnnotationId = annId
      convertedCount++
    }

    safeWriteJson(reviewsFile, reviews)
    return { convertedCount, annotations, reviews }
  }

  dismissReviewIssue(projectRoot: string, reviewId: string, issueId: string): ReviewReport[] {
    const reviewsFile = path.join(this.projectDir(projectRoot), 'reviews.json')
    const reviews = safeReadJson<ReviewReport[]>(reviewsFile, [])
    const report = reviews.find((r) => r.id === reviewId)
    const issue = report?.issues.find((i) => i.id === issueId)
    if (issue) {
      issue.dismissed = true
      if (issue.convertedAnnotationId) {
        this.updateAnnotationStatus(projectRoot, issue.convertedAnnotationId, 'dismissed')
      }
      safeWriteJson(reviewsFile, reviews)
    }
    return reviews
  }

  // ---- Personal Style Library (Builtin 8 + Custom persisted in PLUGIN_DATA/styles/) ----

  listStyles(): StyleCard[] {
    const dir = this.stylesDir()
    const custom: StyleCard[] = []
    if (fs.existsSync(dir)) {
      for (const entry of fs.readdirSync(dir)) {
        if (!entry.endsWith('.json')) continue
        const card = safeReadJson<StyleCard | null>(path.join(dir, entry), null)
        if (card && card.id && card.name) {
          custom.push({ ...card, builtin: false })
        }
      }
    }
    custom.sort((a, b) => b.updatedAt - a.updatedAt)
    return [...custom, ...BUILTIN_STYLES]
  }

  getStyle(styleId: string): StyleCard | null {
    return this.listStyles().find((s) => s.id === styleId) ?? null
  }

  saveCustomStyle(input: Omit<StyleCard, 'builtin' | 'updatedAt' | 'id'> & { id?: string }): StyleCard {
    const dir = this.stylesDir()
    fs.mkdirSync(dir, { recursive: true })
    const slug =
      input.id && !input.id.startsWith('builtin-')
        ? input.id.replace(/[^a-zA-Z0-9_-]/g, '_')
        : `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const card: StyleCard = {
      id: slug,
      name: input.name.trim(),
      builtin: false,
      tagline: input.tagline.trim(),
      suitableFor: input.suitableFor.trim(),
      perspective: input.perspective.trim(),
      rhythm: input.rhythm.trim(),
      sensory: input.sensory.trim(),
      dialogue: input.dialogue.trim(),
      sampleExcerpt: input.sampleExcerpt.trim(),
      notes: input.notes?.trim(),
      updatedAt: Date.now()
    }
    safeWriteJson(path.join(dir, `${slug}.json`), card)
    return card
  }

  deleteCustomStyle(styleId: string): boolean {
    if (!styleId || styleId.startsWith('builtin-')) return false
    const safe = path.basename(styleId).replace(/[^a-zA-Z0-9_-]/g, '_')
    const target = path.join(this.stylesDir(), `${safe}.json`)
    if (!fs.existsSync(target)) return false
    fs.rmSync(target, { force: true })
    return true
  }
}

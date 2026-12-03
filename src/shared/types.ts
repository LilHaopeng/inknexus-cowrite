export type WorkflowStage = 'spark' | 'world' | 'outline' | 'style' | 'prose' | 'review'

export const WORKFLOW_STAGES: Array<{
  id: WorkflowStage
  label: string
  shortLabel: string
  hint: string
}> = [
  { id: 'spark', label: '火花定题', shortLabel: '定题', hint: '聊出主题、主角欲望与核心冲突' },
  { id: 'world', label: '世界与人物', shortLabel: '设定', hint: '打磨世界规则、主要人物与关系网' },
  { id: 'outline', label: '大纲与细纲', shortLabel: '细纲', hint: '一次全出或滚动 1–5 章精细分章' },
  { id: 'style', label: '文风定调', shortLabel: '文风', hint: '300–500 字试笔定调并记住偏好' },
  { id: 'prose', label: '逐章共创', shortLabel: '正文', hint: '边写边改、划词批注、手改同步' },
  { id: 'review', label: '独立盲审', shortLabel: '审稿', hint: '独立编辑挑错转批注与成书导出' }
]

export type AssetCategory = 'world' | 'outline' | 'prose' | 'meta'

export interface ProjectSummary {
  id: string
  title: string
  rootPath: string
  chapterCount: number
  wordCount: number
  stage: WorkflowStage
  isLegacyInkNexus: boolean
  lastModified: number
  lastOpenedRelPath?: string
}

export interface AssetItem {
  relPath: string
  absPath: string
  name: string
  displayName: string
  category: AssetCategory
  wordCount: number
  locked: boolean
  mtimeMs: number
  rev: string
}

export type AnnotationCategory = 'style' | 'logic' | 'plot' | 'memo' | 'review'
export type AnnotationSource = 'author' | 'reviewer'
export type AnnotationStatus = 'open' | 'resolved' | 'dismissed'
export type ReviewSeverity = 'S0' | 'S1' | 'S2'

export interface AnnotationReply {
  id: string
  author: string
  body: string
  createdAt: number
}

export interface AnnotationItem {
  id: string
  filePath: string
  quote: string
  category: AnnotationCategory
  source: AnnotationSource
  severity?: ReviewSeverity
  dimension?: string
  body: string
  suggestion?: string
  status: AnnotationStatus
  replies: AnnotationReply[]
  createdAt: number
  updatedAt: number
}

export interface AuthorEditHunk {
  removed: string
  added: string
}

export interface AuthorEditRecord {
  id: string
  filePath: string
  timestamp: number
  summary: string
  hunks: AuthorEditHunk[]
}

export interface ReviewIssue {
  id: string
  severity: ReviewSeverity
  dimension: string
  file: string
  quote: string
  issue: string
  suggestion: string
  convertedAnnotationId?: string
  dismissed?: boolean
}

export interface ReviewReport {
  id: string
  projectRoot: string
  createdAt: number
  status: 'PASS' | 'REVISE'
  filesReviewed: string[]
  wordCount: number
  dimensions: Record<string, 'PASS' | 'REVISE'>
  summary: string
  issues: ReviewIssue[]
}

export interface StyleCard {
  id: string
  name: string
  builtin: boolean
  tagline: string
  suitableFor: string
  perspective: string
  rhythm: string
  sensory: string
  dialogue: string
  sampleExcerpt: string
  notes?: string
  updatedAt: number
}

export interface SnapshotInfo {
  id: string
  filePath: string
  createdAt: number
  source: 'author' | 'agent' | 'restore'
  wordCount: number
  preview: string
}

export interface StageState {
  stage: WorkflowStage
  activeRole?: string
  note?: string
  updatedAt: number
}

export interface WorkbenchPayload {
  workspaceRoot: string
  projects: ProjectSummary[]
  activeProject: ProjectSummary | null
  assets: AssetItem[]
  activeFile: {
    relPath: string
    absPath: string
    displayName: string
    content: string
    wordCount: number
    locked: boolean
    rev: string
  } | null
  annotations: AnnotationItem[]
  reviews: ReviewReport[]
  styles: StyleCard[]
  stageState: StageState | null
  recentAuthorEdits: AuthorEditRecord[]
  notice?: string
}

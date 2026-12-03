import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookMarked,
  BookOpen,
  ChevronRight,
  Download,
  ExternalLink,
  FilePlus2,
  FileText,
  FolderOpen,
  Globe2,
  Home,
  ListTree,
  Lock,
  PanelLeft,
  Plus,
  RefreshCw,
  Sparkles,
  StickyNote,
  Trash2,
  Unlock,
  X
} from 'lucide-react'
import {
  WORKFLOW_STAGES,
  type AnnotationItem,
  type AssetCategory,
  type AssetItem,
  type ProjectSummary,
  type ReviewReport,
  type SnapshotInfo,
  type StageState,
  type StyleCard,
  type WorkbenchPayload,
  type WorkflowStage
} from '../shared/types'
import { AnnotationReviewPanel } from './components/AnnotationReviewPanel'
import { CoWriteEditor } from './components/CoWriteEditor'
import { ExportImportModal } from './components/ExportImportModal'
import { NewBookModal } from './components/NewBookModal'
import { StyleLibraryModal } from './components/StyleLibraryModal'
import { WorkspacePickerModal } from './components/WorkspacePickerModal'
import { mcpBridge, type HostBridgeCapabilities } from './mcp-bridge'

const ASSET_GROUP_META: Array<{
  key: AssetCategory
  label: string
  icon: React.FC<{ className?: string }>
}> = [
  { key: 'prose', label: '正文', icon: BookOpen },
  { key: 'outline', label: '大纲与细纲', icon: ListTree },
  { key: 'world', label: '世界观与人物', icon: Globe2 },
  { key: 'meta', label: '档案与声口', icon: StickyNote }
]

const STAGE_NEXT_PROMPTS: Record<WorkflowStage, string> = {
  spark:
    '请帮我梳理当前作品的主题方向、主角核心欲望与冲突；如果还没定总字数/章数、书名、主角性别和姓名，也一并给我备选对齐。',
  world: '请安排世界观策划根据已确认的故事核，先起草一版可读的世界规则与核心人物档案。',
  outline:
    '请安排大纲策划和我确认采用全本大纲还是滚动 1–3 章细纲，并给每一章附 2 个干净不剧透的备选章名。',
  style: '请带我选一套合适的文风（或结合我的样稿），先试写 300–500 字开篇放到右侧栏让我定调。',
  prose: '请检查我刚才在右侧栏的手改和批注，安排执笔主笔接着写出下一章，完成后在右侧栏打开。',
  review: '请拉起独立审稿编辑，对当前章节进行一次盲审，并把建议高亮成右侧栏批注让我逐条拍板。'
}

type ProjectContextMenuState = {
  x: number
  y: number
  project: ProjectSummary
} | null

type AssetContextMenuState = {
  x: number
  y: number
  asset: AssetItem
} | null

function clampMenuPos(clientX: number, clientY: number, width: number, height: number) {
  return {
    x: Math.min(Math.max(8, clientX), Math.max(8, window.innerWidth - width - 8)),
    y: Math.min(Math.max(8, clientY), Math.max(8, window.innerHeight - height - 8))
  }
}

export const App: React.FC = () => {
  const [connected, setConnected] = useState(false)
  const [connectError, setConnectError] = useState<string | null>(null)
  const [caps, setCaps] = useState<HostBridgeCapabilities>({
    canSendMessage: false,
    canUpdateContext: false,
    canCallTools: false
  })

  const [workspaceRoot, setWorkspaceRoot] = useState('')
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [activeProject, setActiveProject] = useState<ProjectSummary | null>(null)
  const [assets, setAssets] = useState<AssetItem[]>([])
  const [activeFile, setActiveFile] = useState<WorkbenchPayload['activeFile']>(null)
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([])
  const [reviews, setReviews] = useState<ReviewReport[]>([])
  const [styles, setStyles] = useState<StyleCard[]>([])
  const [stageState, setStageState] = useState<StageState | null>(null)
  const [snapshots, setSnapshots] = useState<SnapshotInfo[]>([])

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [bottomTab, setBottomTab] = useState<'annotations' | 'review'>('annotations')
  const [bottomExpanded, setBottomExpanded] = useState(true)
  const [highlightedAnnId, setHighlightedAnnId] = useState<string | null>(null)
  const [focusQuoteRequest, setFocusQuoteRequest] = useState<{ quote: string; nonce: number } | null>(
    null
  )

  const [savingState, setSavingState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [dirtyContent, setDirtyContent] = useState<string | null>(null)
  const [externalUpdate, setExternalUpdate] = useState<{ rev: string; content: string } | null>(null)

  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const [styleModalOpen, setStyleModalOpen] = useState(false)
  const [exportModalOpen, setExportModalOpen] = useState(false)
  const [newBookModal, setNewBookModal] = useState<'spark' | 'create' | null>(null)
  const [newFileOpen, setNewFileOpen] = useState(false)
  const [newFilePath, setNewFilePath] = useState('正文/第001章_新章.md')
  const [workspacePickerOpen, setWorkspacePickerOpen] = useState(false)

  // Right-click context menus & delete confirmation modal
  const [projectCtxMenu, setProjectCtxMenu] = useState<ProjectContextMenuState>(null)
  const [assetCtxMenu, setAssetCtxMenu] = useState<AssetContextMenuState>(null)
  const [deleteTarget, setDeleteTarget] = useState<ProjectSummary | null>(null)
  const [deleting, setDeleting] = useState(false)

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const workspaceRootRef = useRef(workspaceRoot)
  workspaceRootRef.current = workspaceRoot
  const activeProjectRef = useRef(activeProject)
  activeProjectRef.current = activeProject
  const activeFileRef = useRef(activeFile)
  activeFileRef.current = activeFile
  const dirtyContentRef = useRef(dirtyContent)
  dirtyContentRef.current = dirtyContent

  // Fingerprints prevent 2.5s polling from triggering useless React re-renders & scroll jitter
  const lastProjectsSigRef = useRef('')
  const lastAssetsSigRef = useRef('')
  const lastReviewsSigRef = useRef('')
  const lastAnnotationsSigRef = useRef('')
  const lastStageSigRef = useRef('')

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 4500)
  }, [])

  // Dismiss project/asset right-click menus globally
  useEffect(() => {
    if (!projectCtxMenu && !assetCtxMenu) return
    const close = () => {
      setProjectCtxMenu(null)
      setAssetCtxMenu(null)
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') close()
    }
    window.addEventListener('click', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [projectCtxMenu, assetCtxMenu])

  const applyPayload = useCallback(
    (
      payload: Omit<Partial<WorkbenchPayload>, 'activeFile'> & {
        activeFile?: (NonNullable<WorkbenchPayload['activeFile']> & { truncated?: boolean }) | null
      }
    ) => {
      if (payload.workspaceRoot !== undefined) {
        setWorkspaceRoot(payload.workspaceRoot)
      }
      if (payload.projects !== undefined) {
        lastProjectsSigRef.current = JSON.stringify(payload.projects)
        setProjects(payload.projects)
      }
      if (payload.activeProject !== undefined) setActiveProject(payload.activeProject)
      if (payload.assets !== undefined) {
        lastAssetsSigRef.current = JSON.stringify(payload.assets)
        setAssets(payload.assets)
      }
      if (payload.annotations !== undefined) {
        lastAnnotationsSigRef.current = JSON.stringify(payload.annotations)
        setAnnotations(payload.annotations)
      }
      if (payload.reviews !== undefined) {
        lastReviewsSigRef.current = JSON.stringify(payload.reviews)
        setReviews(payload.reviews)
      }
      if (payload.styles !== undefined) setStyles(payload.styles)
      if (payload.stageState !== undefined) {
        lastStageSigRef.current = JSON.stringify(payload.stageState)
        setStageState(payload.stageState)
      }
      if (payload.notice) showToast(payload.notice)

      if (payload.activeFile !== undefined) {
        setExternalUpdate(null)
        setDirtyContent(null)
        setActiveFile(payload.activeFile)
        if (payload.activeFile?.truncated && payload.activeProject) {
          void mcpBridge
            .callTool<{ file: WorkbenchPayload['activeFile']; snapshots: SnapshotInfo[] }>(
              'app_read_file',
              {
                projectRoot: payload.activeProject.rootPath,
                relPath: payload.activeFile.relPath
              }
            )
            .then((res) => {
              if (res.file) setActiveFile(res.file)
              if (res.snapshots) setSnapshots(res.snapshots)
            })
            .catch(() => {})
        }
      }
    },
    [showToast]
  )

  const refreshState = useCallback(
    async (opts?: { projectRoot?: string | null; relPath?: string; syncContext?: boolean }) => {
      try {
        const res = await mcpBridge.callTool<WorkbenchPayload>('app_get_state', {
          ...(opts?.projectRoot !== undefined ? { projectRoot: opts.projectRoot } : {}),
          ...(opts?.relPath ? { relPath: opts.relPath } : {})
        })
        applyPayload(res)
        if (opts?.syncContext) {
          if (res.activeProject) {
            const ok = await mcpBridge.syncSelectedProjectContext(
              res.activeProject,
              res.activeFile?.relPath ?? null
            )
            if (ok) {
              showToast(`已选中《${res.activeProject.title}》，在左侧直接说「续写/修改这本小说」即可衔接`)
            }
          } else {
            await mcpBridge.clearContext()
          }
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '加载工作台状态失败')
      }
    },
    [applyPayload, showToast]
  )

  useEffect(() => {
    let alive = true
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null
    let gotInitialPayload = false

    void mcpBridge
      .connect((payload) => {
        if (!alive) return
        gotInitialPayload = true
        applyPayload(payload)
      })
      .then((hostCaps) => {
        if (!alive) return
        setCaps(hostCaps)
        setConnected(true)
        fallbackTimer = setTimeout(() => {
          if (alive && !gotInitialPayload) {
            void refreshState({ projectRoot: null })
          }
        }, 250)
      })
      .catch((err) => {
        if (!alive) return
        setConnectError(err instanceof Error ? err.message : String(err))
      })

    return () => {
      alive = false
      if (fallbackTimer) clearTimeout(fallbackTimer)
    }
  }, [applyPayload, refreshState])

  // Lightweight 2.5s poll — keeps project list & active file live on BOTH blank home and editor (zero scroll jitter!)
  useEffect(() => {
    if (!connected) return
    const timer = setInterval(() => {
      const ws = workspaceRootRef.current
      const proj = activeProjectRef.current
      const file = activeFileRef.current
      void mcpBridge
        .callTool<{
          projects?: ProjectSummary[]
          projectDeleted?: boolean
          fileChanged: boolean
          latestRev: string
          latestContent?: string
          assets?: AssetItem[]
          reviews?: ReviewReport[]
          annotations?: AnnotationItem[]
          stageState?: StageState | null
        }>('app_check_updates', {
          ...(ws ? { workspaceRoot: ws } : {}),
          projectRoot: proj ? proj.rootPath : null,
          ...(proj && file ? { relPath: file.relPath, knownRev: file.rev } : {})
        })
        .then((res) => {
          if (res.projects) {
            const sig = JSON.stringify(res.projects)
            if (sig !== lastProjectsSigRef.current) {
              lastProjectsSigRef.current = sig
              setProjects(res.projects)
            }
          }
          if (res.projectDeleted && proj) {
            setActiveProject(null)
            setActiveFile(null)
            setAssets([])
            setAnnotations([])
            setReviews([])
            setExternalUpdate(null)
            setDirtyContent(null)
            setDrawerOpen(false)
            void mcpBridge.clearContext()
            showToast(`《${proj.title}》已被移除，已返回空白起始页`)
            return
          }
          if (!proj) return
          if (res.assets) {
            const sig = JSON.stringify(res.assets)
            if (sig !== lastAssetsSigRef.current) {
              lastAssetsSigRef.current = sig
              setAssets(res.assets)
            }
          }
          if (res.reviews) {
            const sig = JSON.stringify(res.reviews)
            if (sig !== lastReviewsSigRef.current) {
              lastReviewsSigRef.current = sig
              setReviews(res.reviews)
            }
          }
          if (res.annotations) {
            const sig = JSON.stringify(res.annotations)
            if (sig !== lastAnnotationsSigRef.current) {
              lastAnnotationsSigRef.current = sig
              setAnnotations(res.annotations)
            }
          }
          if (res.stageState !== undefined) {
            const sig = JSON.stringify(res.stageState)
            if (sig !== lastStageSigRef.current) {
              lastStageSigRef.current = sig
              setStageState(res.stageState)
            }
          }
          if (res.fileChanged && res.latestContent !== undefined && file) {
            setExternalUpdate((prev) =>
              prev?.rev === res.latestRev
                ? prev
                : { rev: res.latestRev, content: res.latestContent! }
            )
          }
        })
        .catch(() => {
          // silent poll failure
        })
    }, 2500)
    return () => clearInterval(timer)
  }, [connected, showToast])

  const persistContent = useCallback(
    async (nextContent: string, createSnapshot = false) => {
      const proj = activeProjectRef.current
      const file = activeFileRef.current
      if (!proj || !file || file.locked) return
      setSavingState('saving')
      try {
        const res = await mcpBridge.callTool<{
          saved: { relPath: string; wordCount: number; rev: string; authorEditSummary?: string }
          assets: AssetItem[]
        }>('app_save_file', {
          projectRoot: proj.rootPath,
          relPath: file.relPath,
          content: nextContent,
          createSnapshot
        })
        setActiveFile((prev) =>
          prev && prev.relPath === file.relPath
            ? {
                ...prev,
                content: nextContent,
                wordCount: res.saved.wordCount,
                rev: res.saved.rev
              }
            : prev
        )
        setDirtyContent(null)
        if (res.assets) {
          lastAssetsSigRef.current = JSON.stringify(res.assets)
          setAssets(res.assets)
        }
        setSavingState('saved')
        if (createSnapshot) {
          showToast('已保存快照，AI 下次续写会自动记住你的手改')
        }
      } catch (err) {
        setSavingState('idle')
        showToast(err instanceof Error ? err.message : '保存失败')
      }
    },
    [showToast]
  )

  const handleEditorChange = useCallback(
    (nextMarkdown: string) => {
      setDirtyContent(nextMarkdown)
      setSavingState('saving')
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      saveTimerRef.current = setTimeout(() => {
        void persistContent(nextMarkdown, false)
      }, 800)
    },
    [persistContent]
  )

  const handleOpenFile = useCallback(
    async (relPath: string) => {
      if (!activeProject) return
      if (dirtyContentRef.current !== null && activeFileRef.current) {
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
        await persistContent(dirtyContentRef.current, false)
      }
      try {
        const res = await mcpBridge.callTool<{
          file: WorkbenchPayload['activeFile']
          snapshots: SnapshotInfo[]
        }>('app_read_file', {
          projectRoot: activeProject.rootPath,
          relPath
        })
        setExternalUpdate(null)
        setDirtyContent(null)
        setActiveFile(res.file)
        setSnapshots(res.snapshots ?? [])
        setDrawerOpen(false)
        if (res.file) {
          void mcpBridge.syncSelectedProjectContext(activeProject, res.file.relPath)
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '打开文档失败')
      }
    },
    [activeProject, persistContent, showToast]
  )

  const handleLocateQuote = useCallback(
    (quote: string, filePath?: string) => {
      const jump = () => setFocusQuoteRequest({ quote, nonce: Date.now() })
      if (filePath && activeFile && filePath !== activeFile.relPath) {
        void handleOpenFile(filePath).then(() => setTimeout(jump, 120))
      } else {
        jump()
      }
    },
    [activeFile, handleOpenFile]
  )

  const handleReturnToBlankHome = useCallback(() => {
    setDrawerOpen(false)
    void refreshState({ projectRoot: null, syncContext: true })
  }, [refreshState])

  const handleQuickExport = useCallback(
    async (params: {
      projectRoot: string
      title: string
      format: 'txt' | 'docx' | 'pdf'
      relPaths?: string[]
      singleFileMode?: boolean
    }) => {
      const formatLabel = params.format.toUpperCase()
      showToast(`正在导出 ${formatLabel}…`)
      try {
        const res = await mcpBridge.callTool<{ message: string }>('app_export', {
          projectRoot: params.projectRoot,
          title: params.title,
          format: params.format,
          ...(params.relPaths ? { relPaths: params.relPaths } : {}),
          ...(params.singleFileMode ? { singleFileMode: true } : {})
        })
        showToast(res.message || `已导出 ${formatLabel}`)
      } catch (err) {
        showToast(err instanceof Error ? err.message : `导出 ${formatLabel} 失败`)
      }
    },
    [showToast]
  )

  const handleConfirmDeleteProject = useCallback(
    async (mode: 'trash' | 'permanent') => {
      if (!deleteTarget || deleting) return
      const deletedRoot = deleteTarget.rootPath
      const deletedTitle = deleteTarget.title
      setDeleting(true)
      try {
        const res = await mcpBridge.callTool<WorkbenchPayload>('app_delete_project', {
          ...(workspaceRootRef.current ? { workspaceRoot: workspaceRootRef.current } : {}),
          projectRoot: deletedRoot,
          mode
        })
        if (res && Array.isArray(res.projects)) {
          applyPayload(res)
        } else {
          // Fallback optimistic removal even if host omits structuredContent
          setProjects((prev) => {
            const next = prev.filter(
              (p) => p.rootPath.toLowerCase() !== deletedRoot.toLowerCase()
            )
            lastProjectsSigRef.current = JSON.stringify(next)
            return next
          })
          if (activeProjectRef.current?.rootPath.toLowerCase() === deletedRoot.toLowerCase()) {
            setActiveProject(null)
            setActiveFile(null)
            setAssets([])
            setAnnotations([])
            setReviews([])
            setDrawerOpen(false)
          }
          showToast(`已删除《${deletedTitle}》`)
        }
        await mcpBridge.clearContext()
        setDeleteTarget(null)
      } catch (err) {
        showToast(err instanceof Error ? err.message : '删除作品失败')
      } finally {
        setDeleting(false)
      }
    },
    [deleteTarget, deleting, applyPayload, showToast]
  )

  const currentStage: WorkflowStage = stageState?.stage || activeProject?.stage || 'spark'
  const currentStageMeta = WORKFLOW_STAGES.find((s) => s.id === currentStage) || WORKFLOW_STAGES[0]

  const groupedAssets = useMemo(() => {
    return ASSET_GROUP_META.map((g) => ({
      ...g,
      items: assets.filter((a) => a.category === g.key)
    }))
  }, [assets])

  const activeFileAnnotations = useMemo(
    () =>
      activeFile
        ? annotations.filter((a) => a.filePath === activeFile.relPath)
        : [],
    [annotations, activeFile?.relPath]
  )

  if (connectError) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center text-xs">
        <p className="font-semibold text-red-500">墨枢共创台连接失败</p>
        <p className="mt-1 text-fg-secondary">{connectError}</p>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-bg-primary text-fg-primary">
      {/* Top Bar: Project Switcher + Global Actions */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-line-primary bg-bg-secondary px-2.5 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-1">
          {activeProject ? (
            <>
              <button
                type="button"
                onClick={handleReturnToBlankHome}
                className="rounded-md p-1.5 text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary"
                title="返回空白起始页"
              >
                <Home className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition ${
                  drawerOpen
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-line-primary bg-bg-primary text-fg-secondary hover:text-fg-primary'
                }`}
                title="展开/收起作品目录（目录内文件支持右键导出）"
              >
                <PanelLeft className="h-3.5 w-3.5" />
                <span>目录</span>
              </button>
            </>
          ) : (
            <span className="inline-flex items-center gap-1 px-1 font-semibold text-fg-primary">
              <BookOpen className="h-3.5 w-3.5 text-accent" />
              <span>墨枢</span>
            </span>
          )}

          <select
            aria-label="切换小说作品"
            value={activeProject?.rootPath ?? ''}
            onChange={(e) => {
              const val = e.target.value
              void refreshState({
                projectRoot: val || null,
                syncContext: true
              })
            }}
            className="h-7 max-w-[140px] truncate rounded-md border border-line-primary bg-bg-primary px-2 text-xs font-medium text-fg-primary outline-none focus:border-accent"
          >
            <option value="">空白起始页（选书继续）</option>
            {projects.map((p) => (
              <option key={p.id} value={p.rootPath}>
                {p.title}
                {p.chapterCount > 0 ? ` (${p.chapterCount}章)` : ''}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setNewBookModal('create')}
            className="inline-flex h-7 items-center gap-0.5 rounded-md border border-line-primary bg-bg-primary px-1.5 text-fg-secondary hover:border-accent hover:text-accent"
            title="开新书 / 起草点子"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setStyleModalOpen(true)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-line-primary bg-bg-primary px-2 text-[11px] font-medium text-fg-primary hover:border-accent hover:text-accent"
            title="文风预设与我的个人文风库"
          >
            <BookMarked className="h-3.5 w-3.5 text-accent" />
            <span>文风库</span>
          </button>

          {activeProject && (
            <button
              type="button"
              onClick={() => setExportModalOpen(true)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-line-primary bg-bg-primary px-2 text-[11px] font-medium text-fg-primary hover:border-accent hover:text-accent"
              title="导入已有草稿或导出 Word / PDF / TXT"
            >
              <Download className="h-3.5 w-3.5" />
              <span>导入导出</span>
            </button>
          )}

          {activeProject && (
            <button
              type="button"
              onClick={() => setDeleteTarget(activeProject)}
              className="rounded-md p-1.5 text-fg-secondary hover:bg-red-500/10 hover:text-red-500"
              title="删除当前作品（默认移入系统回收站）"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setWorkspacePickerOpen(true)}
            className="rounded-md p-1.5 text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary"
            title={`选择小说工作目录（当前：${workspaceRoot}）`}
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() =>
              void refreshState({
                projectRoot: activeProject?.rootPath ?? null,
                relPath: activeFile?.relPath
              })
            }
            className="rounded-md p-1.5 text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary"
            title="刷新目录与最新文件"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Six-Stage Co-Creation Progress Strip */}
      {activeProject && (
        <div className="shrink-0 border-b border-line-primary bg-bg-secondary/45 px-2.5 py-1.5">
          <div className="flex items-center justify-between gap-1">
            {WORKFLOW_STAGES.map((stage, idx) => {
              const activeIdx = WORKFLOW_STAGES.findIndex((s) => s.id === currentStage)
              const isCurrent = stage.id === currentStage
              const isPast = idx < activeIdx
              return (
                <button
                  key={stage.id}
                  type="button"
                  title={`${stage.label}：${stage.hint}`}
                  onClick={() => {
                    if (caps.canSendMessage) {
                      void mcpBridge
                        .sendMessage(
                          `【墨枢共创 · ${stage.label}】针对《${activeProject.title}》：${STAGE_NEXT_PROMPTS[stage.id]}`
                        )
                        .then(() => showToast(`已向主编发起「${stage.label}」协作`))
                    }
                  }}
                  className={`flex-1 rounded px-1 py-0.5 text-center text-[11px] transition ${
                    isCurrent
                      ? 'bg-accent font-semibold text-white'
                      : isPast
                        ? 'bg-accent-soft font-medium text-accent hover:bg-accent/20'
                        : 'text-fg-tertiary hover:bg-bg-tertiary hover:text-fg-primary'
                  }`}
                >
                  {stage.shortLabel}
                </button>
              )
            })}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-fg-secondary">
            <span className="truncate">
              {stageState?.note || `${currentStageMeta.label}：${currentStageMeta.hint}`}
            </span>
            {caps.canSendMessage && (
              <button
                type="button"
                onClick={() => {
                  void mcpBridge
                    .sendMessage(
                      `针对《${activeProject.title}》，${STAGE_NEXT_PROMPTS[currentStage]}`
                    )
                    .then(() => showToast('已发送下一步协作指令给主编'))
                }}
                className="inline-flex shrink-0 items-center gap-0.5 font-medium text-accent hover:underline"
              >
                <Sparkles className="h-3 w-3" /> 推进此步
              </button>
            )}
          </div>
        </div>
      )}

      {/* Toast Notification Strip */}
      {toastMsg && (
        <div className="flex shrink-0 items-center justify-between bg-accent px-3 py-1 text-[11px] font-medium text-white">
          <span className="truncate">{toastMsg}</span>
          <button type="button" onClick={() => setToastMsg(null)}>
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Middle Area: Collapsible Asset Drawer + Editor OR Clean Blank Home */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {drawerOpen && activeProject && (
          <aside className="flex w-52 shrink-0 flex-col border-r border-line-primary bg-bg-secondary/95 text-xs">
            <div className="flex items-center justify-between border-b border-line-primary px-2.5 py-1.5">
              <span className="font-semibold text-fg-primary" title="右键任意文件可直接导出 TXT/Word/PDF">
                作品目录
              </span>
              <button
                type="button"
                onClick={() => setNewFileOpen(true)}
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent-soft"
              >
                <FilePlus2 className="h-3 w-3" /> 新建
              </button>
            </div>
            <div className="flex-1 space-y-2.5 overflow-y-auto p-2">
              {groupedAssets.map((group) => {
                if (group.items.length === 0) return null
                const Icon = group.icon
                return (
                  <div key={group.key}>
                    <div className="mb-1 flex items-center gap-1 px-1 text-[11px] font-semibold text-fg-tertiary">
                      <Icon className="h-3 w-3" />
                      <span>{group.label}</span>
                      <span>({group.items.length})</span>
                    </div>
                    <div className="space-y-0.5">
                      {group.items.map((item) => {
                        const isActive = activeFile?.relPath === item.relPath
                        return (
                          <button
                            key={item.relPath}
                            type="button"
                            onClick={() => void handleOpenFile(item.relPath)}
                            onContextMenu={(e) => {
                              e.preventDefault()
                              const pos = clampMenuPos(e.clientX, e.clientY, 184, 184)
                              setAssetCtxMenu({ ...pos, asset: item })
                            }}
                            title="左键打开；右键导出为 TXT / Word / PDF"
                            className={`flex w-full items-center justify-between gap-1 rounded-md px-2 py-1 text-left transition ${
                              isActive
                                ? 'bg-accent-soft font-semibold text-accent'
                                : 'text-fg-primary hover:bg-bg-tertiary'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-1">
                              {item.locked && (
                                <Lock className="h-3 w-3 shrink-0 text-amber-500" />
                              )}
                              <span className="truncate">{item.displayName}</span>
                            </span>
                            <span className="shrink-0 text-[10px] text-fg-tertiary">
                              {item.wordCount > 0 ? `${item.wordCount}` : ''}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="border-t border-line-primary/70 px-2.5 py-1 text-[10px] text-fg-tertiary">
              提示：右键任意文件可直接导出 TXT / DOCX / PDF
            </div>
          </aside>
        )}

        {/* Clean Blank Home Page (Default for every new conversation) */}
        {!activeProject ? (
          <div className="flex flex-1 flex-col overflow-y-auto px-5 py-6">
            <div className="mx-auto flex w-full max-w-sm flex-col items-center text-center">
              <BookOpen className="mb-2 h-8 w-8 text-accent/80" />
              <h2 className="text-sm font-semibold text-fg-primary">墨枢共创台</h2>
              <p className="mt-1 text-xs leading-relaxed text-fg-secondary">
                新对话默认从空白页开始，不串入旧书内容。你可以开一本新书，或从下方选中已有小说后在左侧直接说「我想续写/修改这本小说」。
              </p>

              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setNewBookModal('spark')}
                  className="inline-flex items-center gap-1 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
                >
                  <Sparkles className="h-3.5 w-3.5" /> 开新书 / 聊点子
                </button>
                <button
                  type="button"
                  onClick={() => setNewBookModal('create')}
                  className="inline-flex items-center gap-1 rounded-lg border border-line-primary bg-bg-secondary px-3 py-1.5 text-xs font-medium text-fg-primary hover:border-accent hover:text-accent"
                >
                  <Plus className="h-3.5 w-3.5" /> 新建小说工程
                </button>
              </div>
            </div>

            {/* Existing Novels Quick Picker (supports right-click Export & Delete) */}
            <div className="mx-auto mt-6 w-full max-w-md border-t border-line-primary pt-4 text-xs">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="font-semibold text-fg-secondary">
                  已有作品（{projects.length}）· 右键可导出/删除
                </span>
                <button
                  type="button"
                  onClick={() => setWorkspacePickerOpen(true)}
                  className="inline-flex items-center gap-1 truncate text-[11px] text-accent hover:underline"
                  title={workspaceRoot}
                >
                  <FolderOpen className="h-3 w-3 shrink-0" />
                  <span className="max-w-[190px] truncate">更换工作目录</span>
                </button>
              </div>

              {projects.length === 0 ? (
                <div className="rounded-lg border border-dashed border-line-primary p-4 text-center text-[11px] text-fg-tertiary">
                  当前目录（{workspaceRoot || '未选择'}）暂未扫描到小说作品，可点击上方「更换工作目录」浏览文件夹或开一本新书。
                </div>
              ) : (
                <div className="space-y-1.5">
                  {projects.slice(0, 20).map((proj) => {
                    const stageLabel =
                      WORKFLOW_STAGES.find((s) => s.id === proj.stage)?.shortLabel || proj.stage
                    return (
                      <div
                        key={proj.id}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          const pos = clampMenuPos(e.clientX, e.clientY, 184, 190)
                          setProjectCtxMenu({ ...pos, project: proj })
                        }}
                        className="group flex items-center justify-between gap-2 rounded-lg border border-line-primary bg-bg-secondary/50 px-3 py-2 transition hover:border-accent hover:bg-accent-soft/40"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            void refreshState({
                              projectRoot: proj.rootPath,
                              syncContext: true
                            })
                          }
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate font-medium text-fg-primary">《{proj.title}》</div>
                          <div className="mt-0.5 text-[11px] text-fg-tertiary">
                            {proj.chapterCount} 章 · 约 {proj.wordCount.toLocaleString('zh-CN')} 字 · 阶段：{stageLabel}
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setDeleteTarget(proj)
                            }}
                            title="删除此作品（移入回收站）"
                            className="rounded p-1 text-fg-tertiary opacity-60 transition hover:bg-red-500/15 hover:text-red-500 group-hover:opacity-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                          <ChevronRight className="h-4 w-4 text-fg-tertiary" />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        ) : !activeFile ? (
          <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-fg-secondary">
            <p>《{activeProject.title}》暂无打开的文档。</p>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="mt-2 rounded-lg bg-accent-soft px-3 py-1.5 font-medium text-accent hover:bg-accent hover:text-white"
            >
              打开作品目录选择或新建文档
            </button>
          </div>
        ) : (
          <CoWriteEditor
            relPath={activeFile.relPath}
            absPath={activeFile.absPath}
            displayName={activeFile.displayName}
            content={dirtyContent ?? activeFile.content}
            wordCount={activeFile.wordCount}
            locked={activeFile.locked}
            savingState={savingState}
            annotations={activeFileAnnotations}
            snapshots={snapshots}
            externalUpdateContent={externalUpdate?.content ?? null}
            focusQuoteRequest={focusQuoteRequest}
            canUpdateContext={caps.canUpdateContext}
            onChangeContent={handleEditorChange}
            onSaveNow={() => void persistContent(dirtyContent ?? activeFile.content, true)}
            onToggleLock={() => {
              void mcpBridge
                .callTool<{ locks: string[]; assets: AssetItem[] }>('app_toggle_canon_lock', {
                  projectRoot: activeProject.rootPath,
                  relPath: activeFile.relPath,
                  locked: !activeFile.locked
                })
                .then((res) => {
                  const nextLocked = !activeFile.locked
                  setActiveFile((prev) => (prev ? { ...prev, locked: nextLocked } : prev))
                  if (res.assets) {
                    lastAssetsSigRef.current = JSON.stringify(res.assets)
                    setAssets(res.assets)
                  }
                  showToast(nextLocked ? '已锁定为正典只读' : '已解除正典锁定')
                })
            }}
            onLoadSnapshots={() => {
              void mcpBridge
                .callTool<{ snapshots: SnapshotInfo[] }>('app_snapshots', {
                  action: 'list',
                  projectRoot: activeProject.rootPath,
                  relPath: activeFile.relPath
                })
                .then((res) => setSnapshots(res.snapshots ?? []))
            }}
            onRestoreSnapshot={(snapshotId) => {
              void mcpBridge
                .callTool<{ file: WorkbenchPayload['activeFile']; snapshots: SnapshotInfo[] }>(
                  'app_snapshots',
                  {
                    action: 'restore',
                    projectRoot: activeProject.rootPath,
                    relPath: activeFile.relPath,
                    snapshotId
                  }
                )
                .then((res) => {
                  setDirtyContent(null)
                  setExternalUpdate(null)
                  if (res.file) setActiveFile(res.file)
                  if (res.snapshots) setSnapshots(res.snapshots)
                  showToast('已恢复到所选历史快照')
                })
            }}
            onCreateAnnotation={async ({ quote, category, body }) => {
              const res = await mcpBridge.callTool<{ annotations: AnnotationItem[] }>(
                'app_annotations',
                {
                  action: 'upsert',
                  projectRoot: activeProject.rootPath,
                  filePath: activeFile.relPath,
                  quote,
                  category,
                  body
                }
              )
              if (res.annotations) {
                lastAnnotationsSigRef.current = JSON.stringify(res.annotations)
                setAnnotations(res.annotations)
              }
              setBottomTab('annotations')
              setBottomExpanded(true)
              showToast('批注已添加，可勾选后一键发给主编修改')
            }}
            onAttachSelection={(quote) => {
              void mcpBridge
                .attachContext(`${activeProject.title} · ${activeFile.relPath}`, quote)
                .then((ok) => showToast(ok ? '已将选中段落挂入对话输入框上下文' : '当前视图不支持附着上下文'))
            }}
            onAcceptExternalUpdate={() => {
              if (!externalUpdate) return
              setDirtyContent(null)
              setActiveFile((prev) =>
                prev
                  ? { ...prev, content: externalUpdate.content, rev: externalUpdate.rev }
                  : prev
              )
              setExternalUpdate(null)
              showToast('已载入后台更新后的最新版本')
            }}
            onDismissExternalUpdate={() => setExternalUpdate(null)}
            onOpenInAgyTab={() => {
              void mcpBridge
                .openFileInAgyTab(activeFile.absPath)
                .then((ok) => {
                  if (!ok) showToast('当前宿主视图不支持直接打开独立文件标签页')
                })
            }}
            onHighlightAnnotationClick={(commentId) => {
              setHighlightedAnnId(commentId)
              setBottomTab('annotations')
              setBottomExpanded(true)
            }}
          />
        )}
      </div>

      {/* Bottom Annotations & Independent Review Drawer */}
      {activeProject && (
        <AnnotationReviewPanel
          activeRelPath={activeFile?.relPath ?? null}
          annotations={annotations}
          reviews={reviews}
          activeTab={bottomTab}
          expanded={bottomExpanded}
          highlightedAnnId={highlightedAnnId}
          canSendMessage={caps.canSendMessage}
          onChangeTab={setBottomTab}
          onToggleExpanded={() => setBottomExpanded((v) => !v)}
          onLocateQuote={handleLocateQuote}
          onUpdateAnnotationStatus={(id, status) => {
            void mcpBridge
              .callTool<{ annotations: AnnotationItem[] }>('app_annotations', {
                action: 'status',
                projectRoot: activeProject.rootPath,
                id,
                status
              })
              .then((res) => {
                if (res.annotations) {
                  lastAnnotationsSigRef.current = JSON.stringify(res.annotations)
                  setAnnotations(res.annotations)
                }
              })
          }}
          onDeleteAnnotation={(id) => {
            void mcpBridge
              .callTool<{ annotations: AnnotationItem[] }>('app_annotations', {
                action: 'delete',
                projectRoot: activeProject.rootPath,
                id
              })
              .then((res) => {
                if (res.annotations) {
                  lastAnnotationsSigRef.current = JSON.stringify(res.annotations)
                  setAnnotations(res.annotations)
                }
              })
          }}
          onAddAnnotationReply={(id, body) => {
            void mcpBridge
              .callTool<{ annotations: AnnotationItem[] }>('app_annotations', {
                action: 'reply',
                projectRoot: activeProject.rootPath,
                id,
                body,
                author: '作者'
              })
              .then((res) => {
                if (res.annotations) {
                  lastAnnotationsSigRef.current = JSON.stringify(res.annotations)
                  setAnnotations(res.annotations)
                }
              })
          }}
          onSendAnnotationsToChat={(selected) => {
            if (!activeFile || selected.length === 0) return
            const prompt = mcpBridge.formatAnnotationRevisionPrompt(
              activeProject.title,
              activeFile.relPath,
              selected
            )
            void mcpBridge.sendMessage(prompt).then((ok) => {
              if (ok) showToast(`已把 ${selected.length} 条批注发给主编安排修改`)
            })
          }}
          onRequestIndependentReview={() => {
            if (!activeFile) return
            const prompt = `请拉起独立审稿编辑（全新盲审视角），对《${activeProject.title}》中的「${activeFile.relPath}」做一次标准化盲审；审完后把报告存入右侧栏并自动转为高亮批注，让我逐条勾选采纳或驳回。`
            void mcpBridge.sendMessage(prompt).then((ok) => {
              if (ok) showToast('已邀请独立审稿编辑开始盲审，请留意左侧对话进展')
            })
          }}
          onConvertReviewIssues={(reviewId, issueIds) => {
            void mcpBridge
              .callTool<{
                convertedCount: number
                annotations: AnnotationItem[]
                reviews: ReviewReport[]
              }>('app_review_action', {
                action: 'convert',
                projectRoot: activeProject.rootPath,
                reviewId,
                ...(issueIds ? { issueIds } : {})
              })
              .then((res) => {
                if (res.annotations) {
                  lastAnnotationsSigRef.current = JSON.stringify(res.annotations)
                  setAnnotations(res.annotations)
                }
                if (res.reviews) {
                  lastReviewsSigRef.current = JSON.stringify(res.reviews)
                  setReviews(res.reviews)
                }
                setBottomTab('annotations')
                showToast(`已将 ${res.convertedCount} 条审稿建议高亮为编辑器批注`)
              })
          }}
          onDismissReviewIssue={(reviewId, issueId) => {
            void mcpBridge
              .callTool<{ annotations: AnnotationItem[]; reviews: ReviewReport[] }>(
                'app_review_action',
                {
                  action: 'dismiss',
                  projectRoot: activeProject.rootPath,
                  reviewId,
                  issueId
                }
              )
              .then((res) => {
                if (res.annotations) {
                  lastAnnotationsSigRef.current = JSON.stringify(res.annotations)
                  setAnnotations(res.annotations)
                }
                if (res.reviews) {
                  lastReviewsSigRef.current = JSON.stringify(res.reviews)
                  setReviews(res.reviews)
                }
              })
          }}
        />
      )}

      {/* Right-Click Context Menu: Whole Novel Project */}
      {projectCtxMenu && (
        <div
          style={{ left: projectCtxMenu.x, top: projectCtxMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-46 overflow-hidden rounded-lg border border-line-primary bg-bg-primary p-1 text-xs shadow-xl"
        >
          <div className="truncate border-b border-line-primary/70 px-2.5 py-1 text-[11px] font-semibold text-fg-secondary">
            《{projectCtxMenu.project.title}》
          </div>
          <button
            type="button"
            onClick={() => {
              const p = projectCtxMenu.project
              setProjectCtxMenu(null)
              void refreshState({ projectRoot: p.rootPath, syncContext: true })
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-secondary"
          >
            <BookOpen className="h-3.5 w-3.5 text-accent" />
            <span>打开并衔接对话</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const p = projectCtxMenu.project
              setProjectCtxMenu(null)
              void handleQuickExport({ projectRoot: p.rootPath, title: p.title, format: 'txt' })
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-secondary"
          >
            <FileText className="h-3.5 w-3.5 text-fg-secondary" />
            <span>导出为纯净 TXT</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const p = projectCtxMenu.project
              setProjectCtxMenu(null)
              void handleQuickExport({ projectRoot: p.rootPath, title: p.title, format: 'docx' })
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-secondary"
          >
            <Download className="h-3.5 w-3.5 text-fg-secondary" />
            <span>导出为 Word (.docx)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const p = projectCtxMenu.project
              setProjectCtxMenu(null)
              void handleQuickExport({ projectRoot: p.rootPath, title: p.title, format: 'pdf' })
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-secondary"
          >
            <Download className="h-3.5 w-3.5 text-accent" />
            <span>导出为排版 PDF</span>
          </button>
          <div className="my-1 border-t border-line-primary/70" />
          <button
            type="button"
            onClick={() => {
              const p = projectCtxMenu.project
              setProjectCtxMenu(null)
              setDeleteTarget(p)
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>删除小说…</span>
          </button>
        </div>
      )}

      {/* Right-Click Context Menu: Individual File in Asset Directory */}
      {assetCtxMenu && activeProject && (
        <div
          style={{ left: assetCtxMenu.x, top: assetCtxMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-48 overflow-hidden rounded-lg border border-line-primary bg-bg-primary p-1 text-xs shadow-xl"
        >
          <div className="truncate border-b border-line-primary/70 px-2.5 py-1 text-[11px] font-semibold text-fg-secondary">
            {assetCtxMenu.asset.displayName}
          </div>
          <button
            type="button"
            onClick={() => {
              const a = assetCtxMenu.asset
              setAssetCtxMenu(null)
              void handleQuickExport({
                projectRoot: activeProject.rootPath,
                title: activeProject.title,
                relPaths: [a.relPath],
                format: 'txt',
                singleFileMode: true
              })
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-secondary"
          >
            <FileText className="h-3.5 w-3.5 text-fg-secondary" />
            <span>导出为 TXT（MD转纯文）</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const a = assetCtxMenu.asset
              setAssetCtxMenu(null)
              void handleQuickExport({
                projectRoot: activeProject.rootPath,
                title: activeProject.title,
                relPaths: [a.relPath],
                format: 'docx',
                singleFileMode: true
              })
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-secondary"
          >
            <Download className="h-3.5 w-3.5 text-fg-secondary" />
            <span>导出为 Word (.docx)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const a = assetCtxMenu.asset
              setAssetCtxMenu(null)
              void handleQuickExport({
                projectRoot: activeProject.rootPath,
                title: activeProject.title,
                relPaths: [a.relPath],
                format: 'pdf',
                singleFileMode: true
              })
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-secondary"
          >
            <Download className="h-3.5 w-3.5 text-accent" />
            <span>导出为排版 PDF</span>
          </button>
          <div className="my-1 border-t border-line-primary/70" />
          <button
            type="button"
            onClick={() => {
              const a = assetCtxMenu.asset
              setAssetCtxMenu(null)
              void mcpBridge
                .callTool<{ locks: string[]; assets: AssetItem[] }>('app_toggle_canon_lock', {
                  projectRoot: activeProject.rootPath,
                  relPath: a.relPath,
                  locked: !a.locked
                })
                .then((res) => {
                  if (res.assets) {
                    lastAssetsSigRef.current = JSON.stringify(res.assets)
                    setAssets(res.assets)
                  }
                  if (activeFile?.relPath === a.relPath) {
                    setActiveFile((prev) => (prev ? { ...prev, locked: !a.locked } : prev))
                  }
                  showToast(!a.locked ? '已锁定为正典只读' : '已解除正典锁定')
                })
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-secondary"
          >
            {assetCtxMenu.asset.locked ? (
              <Unlock className="h-3.5 w-3.5 text-amber-500" />
            ) : (
              <Lock className="h-3.5 w-3.5 text-amber-500" />
            )}
            <span>{assetCtxMenu.asset.locked ? '解除正典锁定' : '锁定为正典只读'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const a = assetCtxMenu.asset
              setAssetCtxMenu(null)
              void mcpBridge.openFileInAgyTab(a.absPath)
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-secondary hover:bg-bg-secondary hover:text-fg-primary"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>在 AGY 标签页打开</span>
          </button>
        </div>
      )}

      {/* Delete Project Confirm Modal */}
      {deleteTarget && (
        <div
          onClick={() => !deleting && setDeleteTarget(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm space-y-3 rounded-xl border border-line-primary bg-bg-primary p-4 text-xs shadow-xl"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-red-600 dark:text-red-400">
              <AlertTriangle className="h-4 w-4" />
              <span>确认删除小说《{deleteTarget.title}》？</span>
            </div>
            <p className="leading-relaxed text-fg-secondary">
              作品目录：<span className="break-all font-mono text-[11px]">{deleteTarget.rootPath}</span>
            </p>
            <p className="text-[11px] text-fg-tertiary">
              推荐选择「移入系统回收站」，万一后悔随时可以从回收站恢复；插件里的批注与审稿缓存会一并清理。
            </p>
            <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-line-primary px-3 py-1.5 text-fg-secondary hover:text-fg-primary"
              >
                取消
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDeleteProject('permanent')}
                className="rounded-lg border border-red-500/40 px-2.5 py-1.5 text-red-600 hover:bg-red-500/10 dark:text-red-400"
              >
                永久删除
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDeleteProject('trash')}
                className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? '删除中…' : '移入回收站'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      {workspacePickerOpen && (
        <WorkspacePickerModal
          currentWorkspace={workspaceRoot}
          onClose={() => setWorkspacePickerOpen(false)}
          onSelectWorkspace={async (chosenRoot) => {
            const res = await mcpBridge.callTool<WorkbenchPayload>('app_set_workspace', {
              workspaceRoot: chosenRoot
            })
            applyPayload(res)
            await mcpBridge.clearContext()
            showToast(`已切换工作目录至：${chosenRoot}`)
          }}
        />
      )}

      {newBookModal && (
        <NewBookModal
          initialMode={newBookModal}
          canSendMessage={caps.canSendMessage}
          canUpdateContext={caps.canUpdateContext}
          onClose={() => setNewBookModal(null)}
          onAttachDraftToChat={async (draft) => {
            const ok = await mcpBridge.attachContext('开新书起草文案（可自由补充后发送）', draft)
            showToast(
              ok
                ? '已挂载到左侧对话框并复制文案，去左侧粘贴/补充后发送即可'
                : '已复制起草文案，去左侧对话框粘贴并调整后发送即可'
            )
            return ok
          }}
          onSendDraftToChat={async (draft) => {
            await mcpBridge.sendMessage(draft)
            showToast('已将调整后的开新书想法发送给主编')
          }}
          onCreateProject={async ({ title, premise }) => {
            const res = await mcpBridge.callTool<WorkbenchPayload>('app_create_project', {
              title,
              premise
            })
            applyPayload(res)
            if (res.activeProject) {
              await mcpBridge.syncSelectedProjectContext(
                res.activeProject,
                res.activeFile?.relPath ?? null
              )
            }
          }}
        />
      )}

      {styleModalOpen && (
        <StyleLibraryModal
          styles={styles}
          canSendMessage={caps.canSendMessage}
          onClose={() => setStyleModalOpen(false)}
          onSaveStyle={async (card) => {
            const res = await mcpBridge.callTool<{ styles: StyleCard[] }>('app_styles', {
              action: 'save',
              styleCard: card
            })
            if (res.styles) setStyles(res.styles)
            showToast(`已记住个人文风「${card.name}」`)
          }}
          onDeleteStyle={async (styleId) => {
            const res = await mcpBridge.callTool<{ styles: StyleCard[] }>('app_styles', {
              action: 'delete',
              styleId
            })
            if (res.styles) setStyles(res.styles)
            showToast('已删除该个人文风')
          }}
          onApplyStyleToChat={(card) => {
            const title = activeProject ? `《${activeProject.title}》` : '当前作品'
            void mcpBridge
              .sendMessage(
                `我想为${title}采用文风「${card.name}」（${card.tagline}，styleId: ${card.id}）。请帮我先写一段 300–500 字试笔放到右侧栏，让我亲手改几句定调。`
              )
              .then(() => showToast(`已通知主编按「${card.name}」准备试笔`))
          }}
          onExtractSampleInChat={(sampleName, sampleText) => {
            void mcpBridge
              .sendMessage(
                `我非常喜欢下面这段样稿的文风，请帮我拆解它的视角、句式节奏、感官与对白特点，并以「${sampleName}」为名记住到我的本机个人文风库里：\n\n${sampleText}`
              )
              .then(() => showToast('已发送样稿给主编提炼并记忆'))
          }}
        />
      )}

      {exportModalOpen && activeProject && (
        <ExportImportModal
          projectTitle={activeProject.title}
          assets={assets}
          onClose={() => setExportModalOpen(false)}
          onExport={async ({ relPaths, format, scopeLabel }) => {
            const res = await mcpBridge.callTool<{ message: string }>('app_export', {
              projectRoot: activeProject.rootPath,
              title: activeProject.title,
              relPaths,
              format,
              scopeLabel
            })
            return res.message
          }}
          onImport={async ({ fileName, contentBase64, role }) => {
            const res = await mcpBridge.callTool<{
              message: string
              role: string
              relPath?: string
              extractedText?: string
              assets?: AssetItem[]
            }>('app_import', {
              projectRoot: activeProject.rootPath,
              fileName,
              contentBase64,
              role
            })
            if (res.assets) {
              lastAssetsSigRef.current = JSON.stringify(res.assets)
              setAssets(res.assets)
            }
            if (res.relPath) {
              void handleOpenFile(res.relPath)
            } else if (role === 'style-sample' && res.extractedText && caps.canSendMessage) {
              void mcpBridge.sendMessage(
                `我刚刚导入了一份文风样稿（${fileName}），请帮我提炼成五维文风卡并存入我的个人文风库：\n\n${res.extractedText.slice(0, 2000)}`
              )
            }
            return res
          }}
        />
      )}

      {/* New File Modal */}
      {newFileOpen && activeProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3">
          <div className="w-full max-w-sm space-y-3 rounded-xl border border-line-primary bg-bg-primary p-4 text-xs shadow-xl">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">新建文档</span>
              <button type="button" onClick={() => setNewFileOpen(false)}>
                <X className="h-4 w-4 text-fg-secondary" />
              </button>
            </div>
            <input
              type="text"
              value={newFilePath}
              onChange={(e) => setNewFilePath(e.target.value)}
              placeholder="例如：正文/第002章_雨夜.md 或 设定/新人物.md"
              className="w-full rounded-lg border border-line-primary bg-bg-secondary px-2.5 py-1.5 text-fg-primary outline-none focus:border-accent"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setNewFileOpen(false)}
                className="rounded-lg border border-line-primary px-3 py-1.5 text-fg-secondary"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!newFilePath.trim()}
                onClick={() => {
                  void mcpBridge
                    .callTool<WorkbenchPayload>('app_create_file', {
                      projectRoot: activeProject.rootPath,
                      relPath: newFilePath.trim()
                    })
                    .then((res) => {
                      applyPayload(res)
                      setNewFileOpen(false)
                      setDrawerOpen(false)
                    })
                    .catch((err) => showToast(err instanceof Error ? err.message : '新建失败'))
                }}
                className="rounded-lg bg-accent px-3 py-1.5 font-semibold text-white hover:bg-accent-hover disabled:opacity-45"
              >
                新建并打开
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

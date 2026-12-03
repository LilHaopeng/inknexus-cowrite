import React, { useEffect, useState } from 'react'
import {
  ArrowUp,
  BookOpen,
  Check,
  Folder,
  FolderOpen,
  HardDrive,
  Loader2,
  X
} from 'lucide-react'
import { mcpBridge } from '../mcp-bridge'

interface DirectoryQuickLink {
  label: string
  path: string
}

interface DirectoryEntryInfo {
  name: string
  path: string
  hasNovelHint: boolean
}

interface DirectoryBrowseResult {
  currentPath: string
  parentPath: string | null
  quickLinks: DirectoryQuickLink[]
  entries: DirectoryEntryInfo[]
}

export interface WorkspacePickerModalProps {
  currentWorkspace: string
  onClose: () => void
  onSelectWorkspace: (workspaceRoot: string) => Promise<void>
}

export const WorkspacePickerModal: React.FC<WorkspacePickerModalProps> = ({
  currentWorkspace,
  onClose,
  onSelectWorkspace
}) => {
  const [browsing, setBrowsing] = useState(true)
  const [pickingNative, setPickingNative] = useState(false)
  const [applying, setApplying] = useState(false)
  const [data, setData] = useState<DirectoryBrowseResult | null>(null)
  const [manualPath, setManualPath] = useState(currentWorkspace)
  const [error, setError] = useState<string | null>(null)

  const loadDir = async (dirPath?: string) => {
    setBrowsing(true)
    setError(null)
    try {
      const res = await mcpBridge.callTool<DirectoryBrowseResult>('app_browse_directory', {
        ...(dirPath ? { dirPath } : {})
      })
      setData(res)
      setManualPath(res.currentPath)
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取目录列表失败')
    } finally {
      setBrowsing(false)
    }
  }

  useEffect(() => {
    void loadDir(currentWorkspace)
  }, [currentWorkspace])

  const handleNativePick = async () => {
    setPickingNative(true)
    setError(null)
    try {
      const res = await mcpBridge.callTool<{
        supported: boolean
        cancelled: boolean
        path?: string
        error?: string
      }>('app_pick_directory_native', {
        initialDir: data?.currentPath || currentWorkspace
      })
      if (!res.cancelled && res.path) {
        await loadDir(res.path)
      } else if (!res.supported && res.error) {
        setError(res.error)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法打开系统文件夹选择框')
    } finally {
      setPickingNative(false)
    }
  }

  const handleConfirm = async (targetPath?: string) => {
    const chosen = (targetPath || data?.currentPath || manualPath).trim()
    if (!chosen) return
    setApplying(true)
    setError(null)
    try {
      await onSelectWorkspace(chosen)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '切换工作目录失败')
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3">
      <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-line-primary bg-bg-primary shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line-primary bg-bg-secondary px-3.5 py-2.5">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-fg-primary">
            <FolderOpen className="h-4 w-4 text-accent" />
            <span>选择小说工作目录</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-fg-secondary hover:bg-bg-tertiary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Quick Links (Drives + Common Folders) */}
        {data && data.quickLinks.length > 0 && (
          <div className="flex shrink-0 flex-wrap gap-1 border-b border-line-primary bg-bg-secondary/45 px-3 py-2 text-[11px]">
            {data.quickLinks.map((q) => {
              const isCurrent =
                q.path.toLowerCase() === data.currentPath.toLowerCase()
              return (
                <button
                  key={q.path}
                  type="button"
                  onClick={() => void loadDir(q.path)}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 transition ${
                    isCurrent
                      ? 'border-accent bg-accent-soft font-semibold text-accent'
                      : 'border-line-primary bg-bg-primary text-fg-secondary hover:border-accent/50 hover:text-fg-primary'
                  }`}
                >
                  <HardDrive className="h-3 w-3" />
                  <span>{q.label}</span>
                </button>
              )
            })}
          </div>
        )}

        {/* Current Path + Up + Native Dialog */}
        <div className="flex shrink-0 items-center gap-1.5 border-b border-line-primary px-3 py-2 text-xs">
          <button
            type="button"
            disabled={!data?.parentPath || browsing}
            onClick={() => data?.parentPath && void loadDir(data.parentPath)}
            className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-md border border-line-primary bg-bg-secondary px-2 text-fg-primary hover:border-accent disabled:opacity-40"
            title="返回上一级目录"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            <span>上级</span>
          </button>

          <input
            type="text"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && manualPath.trim()) {
                void loadDir(manualPath.trim())
              }
            }}
            className="h-7 min-w-0 flex-1 rounded-md border border-line-primary bg-bg-secondary px-2 text-[11px] text-fg-primary outline-none focus:border-accent"
            title="当前浏览路径，回车可直接跳转"
          />

          <button
            type="button"
            disabled={pickingNative}
            onClick={() => void handleNativePick()}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-accent/40 bg-accent-soft px-2 text-[11px] font-medium text-accent hover:bg-accent hover:text-white disabled:opacity-50"
            title="调用系统文件夹选择弹窗"
          >
            {pickingNative ? <Loader2 className="h-3 w-3 animate-spin" /> : <FolderOpen className="h-3 w-3" />}
            <span>系统弹窗</span>
          </button>
        </div>

        {/* Subdirectory Index List */}
        <div className="min-h-[180px] flex-1 overflow-y-auto p-2 text-xs">
          {browsing ? (
            <div className="flex items-center justify-center gap-1.5 py-10 text-fg-tertiary">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>正在读取目录索引…</span>
            </div>
          ) : !data || data.entries.length === 0 ? (
            <div className="py-10 text-center text-fg-tertiary">
              当前目录下没有可展开的子文件夹，可直接点下方按钮选定此目录。
            </div>
          ) : (
            <div className="space-y-0.5">
              {data.entries.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => void loadDir(entry.path)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-bg-secondary"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Folder
                      className={`h-4 w-4 shrink-0 ${
                        entry.hasNovelHint ? 'text-accent' : 'text-fg-tertiary'
                      }`}
                    />
                    <span className="truncate text-fg-primary">{entry.name}</span>
                  </span>
                  {entry.hasNovelHint && (
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                      <BookOpen className="h-2.5 w-2.5" /> 含小说
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {error && (
          <div className="shrink-0 border-t border-red-500/25 bg-red-500/10 px-3 py-1.5 text-[11px] text-red-600 dark:text-red-400">
            {error}
          </div>
        )}

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line-primary bg-bg-secondary/60 px-3 py-2 text-xs">
          <span className="truncate text-[11px] text-fg-tertiary" title={data?.currentPath || manualPath}>
            将扫描：{data?.currentPath || manualPath}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-line-primary px-2.5 py-1 text-fg-secondary hover:text-fg-primary"
            >
              取消
            </button>
            <button
              type="button"
              disabled={applying}
              onClick={() => void handleConfirm()}
              className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1 font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              {applying ? '切换中…' : '选定此目录'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

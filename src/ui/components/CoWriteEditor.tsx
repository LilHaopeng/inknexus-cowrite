import React, { useEffect, useMemo, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Highlight from '@tiptap/extension-highlight'
import Underline from '@tiptap/extension-underline'
import Placeholder from '@tiptap/extension-placeholder'
import DiffMatchPatch from 'diff-match-patch'
import { marked } from 'marked'
import TurndownService from 'turndown'
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  Lock,
  MessageSquarePlus,
  Quote,
  RotateCcw,
  Save,
  Unlock,
  X
} from 'lucide-react'
import { mergeHiddenAgentMetadata, splitHiddenAgentMetadata } from '../../shared/markup'
import type { AnnotationCategory, AnnotationItem, SnapshotInfo } from '../../shared/types'
import { copyTextToClipboard } from '../mcp-bridge'
import { CommentMark, findQuoteRangeInEditor, syncAnnotationMarks } from './CommentMark'

function safeMarkdownToHtml(md: string): string {
  // Prevent GFM single-tilde strikethrough from corrupting numeric ranges like 1.5–2 万字（6–8 章）
  const sanitized = (md || '').replace(/(\d)~(\d)/g, '$1–$2')
  return marked.parse(sanitized, { async: false }) as string
}

const turndown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-' })
turndown.addRule('stripCommentSpan', {
  filter: (node) =>
    node.nodeName === 'SPAN' && Boolean((node as HTMLElement).getAttribute?.('data-comment-id')),
  replacement: (content) => content
})

export interface CoWriteEditorProps {
  relPath: string
  absPath: string
  displayName: string
  content: string
  wordCount: number
  locked: boolean
  savingState: 'idle' | 'saving' | 'saved'
  annotations: AnnotationItem[]
  snapshots: SnapshotInfo[]
  externalUpdateContent: string | null
  focusQuoteRequest: { quote: string; nonce: number } | null
  canUpdateContext: boolean
  onChangeContent: (nextMarkdown: string) => void
  onSaveNow: () => void
  onToggleLock: () => void
  onLoadSnapshots: () => void
  onRestoreSnapshot: (snapshotId: string) => void
  onCreateAnnotation: (input: {
    quote: string
    category: AnnotationCategory
    body: string
  }) => Promise<void>
  onAttachSelection: (quote: string) => void
  onAcceptExternalUpdate: () => void
  onDismissExternalUpdate: () => void
  onOpenInAgyTab: () => void
  onHighlightAnnotationClick: (commentId: string) => void
}

export const CoWriteEditor: React.FC<CoWriteEditorProps> = ({
  relPath,
  displayName,
  content,
  wordCount,
  locked,
  savingState,
  annotations,
  snapshots,
  externalUpdateContent,
  focusQuoteRequest,
  canUpdateContext,
  onChangeContent,
  onSaveNow,
  onToggleLock,
  onLoadSnapshots,
  onRestoreSnapshot,
  onCreateAnnotation,
  onAttachSelection,
  onAcceptExternalUpdate,
  onDismissExternalUpdate,
  onOpenInAgyTab,
  onHighlightAnnotationClick
}) => {
  const [cleanDisplay, setCleanDisplay] = useState(true)
  const [showDiff, setShowDiff] = useState(false)
  const [showSnapshots, setShowSnapshots] = useState(false)

  // Floating context menu (position: fixed -> zero layout shift when selecting/right-clicking!)
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; quote: string } | null>(null)
  const [commentModalQuote, setCommentModalQuote] = useState<string | null>(null)
  const [commentBody, setCommentBody] = useState('')
  const [submittingComment, setSubmittingComment] = useState(false)

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const isSyncingRef = useRef(false)
  const hiddenHeaderRef = useRef('')
  const cleanDisplayRef = useRef(cleanDisplay)
  cleanDisplayRef.current = cleanDisplay
  const lastLoadedKeyRef = useRef('')
  const lastContentRef = useRef(content)
  const lastAppliedMarksSigRef = useRef('')
  const annotationsRef = useRef(annotations)
  annotationsRef.current = annotations

  const splitInitial = useMemo(() => {
    return cleanDisplay
      ? splitHiddenAgentMetadata(content || '')
      : { hiddenHeader: '', cleanBody: content || '' }
  }, [content, cleanDisplay])

  hiddenHeaderRef.current = splitInitial.hiddenHeader

  const isProseFile = relPath.startsWith('正文/') || /第\d+[章节]/.test(relPath)

  // Compute a stable fingerprint of open annotations so polling/re-renders never cause jitter
  const openAnnotationsSig = useMemo(() => {
    return annotations
      .filter((a) => a.status === 'open')
      .map((a) => `${a.id}|${a.source}|${a.severity ?? ''}|${a.quote}`)
      .join(';;')
  }, [annotations])

  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      Highlight.configure({ multicolor: true }),
      Placeholder.configure({
        placeholder: '在此直接编辑或微调文字；划选任意句子后点击鼠标右键即可添加批注或引用到对话...'
      }),
      CommentMark
    ],
    editable: !locked,
    content: safeMarkdownToHtml(splitInitial.cleanBody || ''),
    onUpdate: ({ editor: ed, transaction }) => {
      if (isSyncingRef.current || locked) return
      if (transaction.getMeta('syncMarksOnly')) return
      if (!transaction.docChanged) return
      const mdBody = turndown.turndown(ed.getHTML())
      const fullMd = cleanDisplayRef.current
        ? mergeHiddenAgentMetadata(hiddenHeaderRef.current, mdBody)
        : mdBody
      lastContentRef.current = fullMd
      onChangeContent(fullMd)
    }
  })

  // Close floating right-click menu on outside click / scroll / Escape
  useEffect(() => {
    if (!ctxMenu) return
    const close = () => setCtxMenu(null)
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setCtxMenu(null)
    }
    window.addEventListener('click', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [ctxMenu])

  // Sync content ONLY when switching file, toggling clean view, or accepting external updates
  useEffect(() => {
    if (!editor) return
    editor.setEditable(!locked)
    const key = `${relPath}::${cleanDisplay ? '1' : '0'}`
    const switched = lastLoadedKeyRef.current !== key
    const externalChanged = content !== lastContentRef.current
    lastLoadedKeyRef.current = key

    if (!switched && !externalChanged) return
    lastContentRef.current = content

    const savedScrollTop = switched ? 0 : scrollContainerRef.current?.scrollTop ?? 0
    isSyncingRef.current = true
    try {
      const html = safeMarkdownToHtml(splitInitial.cleanBody || '')
      editor.commands.setContent(html, false)
      syncAnnotationMarks(editor, annotationsRef.current)
      lastAppliedMarksSigRef.current = `${key}::${openAnnotationsSig}`
    } finally {
      isSyncingRef.current = false
    }
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = savedScrollTop
    }
  }, [editor, relPath, content, cleanDisplay, locked, splitInitial.cleanBody, openAnnotationsSig])

  // Re-apply highlight marks ONLY when open annotation signature genuinely changes, preserving scrollTop
  useEffect(() => {
    if (!editor) return
    const fullSig = `${relPath}::${cleanDisplay ? '1' : '0'}::${openAnnotationsSig}`
    if (lastAppliedMarksSigRef.current === fullSig) return
    lastAppliedMarksSigRef.current = fullSig

    const scroller = scrollContainerRef.current
    const prevTop = scroller?.scrollTop ?? 0
    syncAnnotationMarks(editor, annotationsRef.current)
    if (scroller) {
      scroller.scrollTop = prevTop
      requestAnimationFrame(() => {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = prevTop
        }
      })
    }
  }, [editor, relPath, cleanDisplay, openAnnotationsSig])

  // Jump & highlight a requested quote (from annotation or review card)
  useEffect(() => {
    if (!editor || !focusQuoteRequest?.quote) return
    const range = findQuoteRangeInEditor(editor, focusQuoteRequest.quote)
    if (!range) return
    editor.chain().setTextSelection(range).scrollIntoView().run()
    try {
      const domAtPos = editor.view.domAtPos(range.from)
      const el =
        domAtPos.node instanceof HTMLElement
          ? domAtPos.node
          : domAtPos.node.parentElement
      const markEl = el?.closest?.('.ink-comment-mark') || el
      if (markEl) {
        markEl.scrollIntoView({ behavior: 'smooth', block: 'center' })
        markEl.classList.add('active-flash')
        setTimeout(() => markEl.classList.remove('active-flash'), 1600)
      }
    } catch {
      // ignore DOM jump errors
    }
  }, [editor, focusQuoteRequest])

  const diffSegments = useMemo(() => {
    if (!showDiff || !externalUpdateContent) return []
    const dmp = new DiffMatchPatch()
    const before = splitHiddenAgentMetadata(content).cleanBody
    const after = splitHiddenAgentMetadata(externalUpdateContent).cleanBody
    const diffs = dmp.diff_main(before, after)
    dmp.diff_cleanupSemantic(diffs)
    return diffs
  }, [showDiff, content, externalUpdateContent])

  const handleEditorContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editor || showDiff) return
    const { from, to } = editor.state.selection
    if (to - from < 2) {
      // No selection -> keep native browser right-click menu
      setCtxMenu(null)
      return
    }
    const text = editor.state.doc.textBetween(from, to, ' ').trim()
    if (!text) return

    e.preventDefault()
    const menuWidth = 176
    const menuHeight = 116
    const x = Math.min(Math.max(8, e.clientX), Math.max(8, window.innerWidth - menuWidth - 8))
    const y = Math.min(Math.max(8, e.clientY), Math.max(8, window.innerHeight - menuHeight - 8))
    setCtxMenu({ x, y, quote: text.slice(0, 300) })
  }

  const handleSubmitComment = async () => {
    if (!commentBody.trim() || submittingComment || commentModalQuote === null) return
    setSubmittingComment(true)
    try {
      await onCreateAnnotation({
        quote: commentModalQuote || `整篇 / ${displayName}`,
        category: 'memo',
        body: commentBody.trim()
      })
      setCommentBody('')
      setCommentModalQuote(null)
    } finally {
      setSubmittingComment(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-bg-primary">
      {/* Compact Editor Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-line-primary bg-bg-secondary/75 px-3 py-1.5 text-xs">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-semibold text-fg-primary" title={relPath}>
            {displayName}
          </span>
          <span className="shrink-0 rounded bg-bg-tertiary px-1.5 py-0.5 text-[11px] text-fg-secondary">
            {wordCount.toLocaleString('zh-CN')} 字
          </span>
          {savingState === 'saving' && (
            <span className="text-[11px] text-fg-tertiary">保存中…</span>
          )}
          {savingState === 'saved' && (
            <span className="inline-flex items-center gap-0.5 text-[11px] text-emerald-600 dark:text-emerald-400">
              <Check className="h-3 w-3" /> 已存
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            title="给整篇文档添加批注（也可在正文划词后点击鼠标右键加批注）"
            onClick={() => {
              const selText =
                editor && editor.state.selection.to - editor.state.selection.from >= 2
                  ? editor.state.doc
                      .textBetween(editor.state.selection.from, editor.state.selection.to, ' ')
                      .trim()
                      .slice(0, 300)
                  : ''
              setCommentModalQuote(selText || `整篇 / ${displayName}`)
            }}
            className="rounded p-1 text-fg-secondary hover:bg-bg-tertiary hover:text-amber-600"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            title={cleanDisplay ? '当前隐藏工程标签（点击查看原文）' : '当前显示全部原文（点击切换纯净阅读）'}
            onClick={() => setCleanDisplay((v) => !v)}
            className="rounded p-1 text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary"
          >
            {cleanDisplay ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            title={locked ? '已锁定为正典只读（点击解锁）' : '锁定为正典只读（防止 AI 擅改）'}
            onClick={onToggleLock}
            className={`rounded p-1 transition ${
              locked
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                : 'text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary'
            }`}
          >
            {locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            title="历史快照回滚"
            onClick={() => {
              const next = !showSnapshots
              setShowSnapshots(next)
              if (next) onLoadSnapshots()
            }}
            className={`rounded p-1 transition ${
              showSnapshots
                ? 'bg-accent-soft text-accent'
                : 'text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary'
            }`}
          >
            <History className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            title="立即保存并创建快照"
            disabled={locked}
            onClick={onSaveNow}
            className="rounded p-1 text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary disabled:opacity-40"
          >
            <Save className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            title="在 AGY 独立文件标签页打开"
            onClick={onOpenInAgyTab}
            className="rounded p-1 text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* External AI Update Notification Strip */}
      {externalUpdateContent !== null && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-accent/30 bg-accent-soft px-3 py-1.5 text-xs">
          <span className="font-medium text-accent">
            后台执笔已完成更新，点击查看改动或直接载入最新稿
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowDiff((v) => !v)}
              className="rounded border border-accent/40 bg-bg-primary px-2 py-0.5 font-medium text-accent hover:bg-accent hover:text-white"
            >
              {showDiff ? '返回编辑' : '红绿对比'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowDiff(false)
                onAcceptExternalUpdate()
              }}
              className="rounded bg-accent px-2 py-0.5 font-medium text-white hover:bg-accent-hover"
            >
              载入新版
            </button>
            <button
              type="button"
              onClick={() => {
                setShowDiff(false)
                onDismissExternalUpdate()
              }}
              className="rounded p-0.5 text-fg-secondary hover:text-fg-primary"
              title="保留我当前编辑版本"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Snapshots Popover Strip */}
      {showSnapshots && (
        <div className="max-h-40 shrink-0 overflow-y-auto border-b border-line-primary bg-bg-secondary/90 px-3 py-2 text-xs">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="font-semibold text-fg-primary">历史快照（最近 {snapshots.length} 份）</span>
            <button
              type="button"
              onClick={() => setShowSnapshots(false)}
              className="text-fg-tertiary hover:text-fg-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {snapshots.length === 0 ? (
            <div className="py-2 text-fg-tertiary">暂无历史快照，手动保存或编辑后会自动生成。</div>
          ) : (
            <div className="space-y-1">
              {snapshots.slice(0, 12).map((snap) => (
                <div
                  key={snap.id}
                  className="flex items-center justify-between gap-2 rounded border border-line-primary bg-bg-primary px-2 py-1"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-fg-primary">
                      {new Date(snap.createdAt).toLocaleString('zh-CN', {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit'
                      })}{' '}
                      · {snap.wordCount} 字 ·{' '}
                      {snap.source === 'author' ? '手改' : snap.source === 'restore' ? '回滚' : 'AI'}
                    </div>
                    <div className="truncate text-[11px] text-fg-tertiary">{snap.preview}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onRestoreSnapshot(snap.id)
                      setShowSnapshots(false)
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-line-primary px-2 py-0.5 text-[11px] text-fg-primary hover:border-accent hover:text-accent"
                  >
                    <RotateCcw className="h-3 w-3" /> 恢复
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Content: Diff View OR Tiptap Editor */}
      {showDiff && externalUpdateContent !== null ? (
        <div className="flex-1 overflow-y-auto px-4 py-3 font-serif text-[14.5px] leading-relaxed">
          <div className="mb-2 text-xs font-sans text-fg-secondary">
            <span className="mr-3 inline-block rounded bg-red-500/15 px-1.5 py-0.5 text-red-700 line-through dark:text-red-300">
              删去内容
            </span>
            <span className="inline-block rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">
              AI 新增/修改
            </span>
          </div>
          <div className="whitespace-pre-wrap">
            {diffSegments.map(([op, text], idx) => {
              if (op === -1) {
                return (
                  <span
                    key={idx}
                    className="bg-red-500/15 text-red-700 line-through dark:text-red-300"
                  >
                    {text}
                  </span>
                )
              }
              if (op === 1) {
                return (
                  <span
                    key={idx}
                    className="bg-emerald-500/18 text-emerald-800 dark:text-emerald-200"
                  >
                    {text}
                  </span>
                )
              }
              return <span key={idx}>{text}</span>
            })}
          </div>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          onContextMenu={handleEditorContextMenu}
          onScroll={() => {
            if (ctxMenu) setCtxMenu(null)
          }}
          className={`ink-prose-editor flex-1 overflow-y-auto px-4 py-3 ${
            isProseFile ? 'indent-paragraphs' : ''
          }`}
          onClick={(e) => {
            const target = e.target as HTMLElement
            const mark = target.closest?.('[data-comment-id]') as HTMLElement | null
            const cid = mark?.getAttribute('data-comment-id')
            if (cid) onHighlightAnnotationClick(cid)
          }}
        >
          {locked && (
            <div className="mb-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 font-sans text-xs text-amber-800 dark:text-amber-300">
              已锁定为「正典只读」，AI 与编辑均不可误改；如需修改请先点击右上角锁图标解锁。
            </div>
          )}
          <EditorContent editor={editor} />
        </div>
      )}

      {/* Floating Right-Click Context Menu for Selected Text */}
      {ctxMenu && (
        <div
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-44 overflow-hidden rounded-lg border border-line-primary bg-bg-primary p-1 text-xs shadow-xl"
        >
          <button
            type="button"
            onClick={() => {
              const q = ctxMenu.quote
              setCtxMenu(null)
              setCommentModalQuote(q)
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-medium text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span>添加批注</span>
          </button>

          {canUpdateContext && (
            <button
              type="button"
              onClick={() => {
                const q = ctxMenu.quote
                setCtxMenu(null)
                onAttachSelection(q)
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-primary hover:bg-bg-secondary"
            >
              <Quote className="h-3.5 w-3.5 text-accent" />
              <span>引用到左侧对话</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const q = ctxMenu.quote
              setCtxMenu(null)
              void copyTextToClipboard(q)
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-fg-secondary hover:bg-bg-secondary hover:text-fg-primary"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>复制选中文字</span>
          </button>
        </div>
      )}

      {/* Floating Annotation Modal (zero layout shift on editor!) */}
      {commentModalQuote !== null && (
        <div
          onClick={() => setCommentModalQuote(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm space-y-2.5 rounded-xl border border-line-primary bg-bg-primary p-3.5 text-xs shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-fg-primary">添加批注</span>
              <button
                type="button"
                onClick={() => setCommentModalQuote(null)}
                className="rounded p-0.5 text-fg-secondary hover:bg-bg-tertiary"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="max-h-16 overflow-y-auto rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
              “{commentModalQuote}”
            </div>

            <textarea
              autoFocus
              rows={3}
              value={commentBody}
              onChange={(e) => setCommentBody(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && commentBody.trim()) {
                  void handleSubmitComment()
                }
              }}
              placeholder="写下你的修改意见（例如：这句台词太书面了，改得更克制一点；Ctrl+Enter 快捷保存）..."
              className="w-full resize-none rounded-lg border border-line-primary bg-bg-secondary px-2.5 py-2 text-xs text-fg-primary outline-none focus:border-accent"
            />

            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setCommentModalQuote(null)}
                className="rounded-lg border border-line-primary px-3 py-1.5 text-fg-secondary hover:text-fg-primary"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!commentBody.trim() || submittingComment}
                onClick={() => void handleSubmitComment()}
                className="rounded-lg bg-accent px-3 py-1.5 font-semibold text-white hover:bg-accent-hover disabled:opacity-45"
              >
                {submittingComment ? '保存中…' : '保存批注'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

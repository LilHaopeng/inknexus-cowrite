import React, { useMemo, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle
} from 'lucide-react'
import type { AnnotationCategory, AnnotationItem, ReviewReport } from '../../shared/types'

const CATEGORY_LABEL: Record<AnnotationCategory, string> = {
  style: '文风',
  logic: '逻辑',
  plot: '剧情',
  memo: '备忘',
  review: '编辑审稿'
}

const DIM_LABEL: Record<string, string> = {
  logic: '逻辑',
  canon: '设定一致',
  antiAiSyntax: '去AI味',
  typosPunctuation: '错字标点',
  pacing: '节奏张力',
  styleVoice: '文风声口'
}

export interface AnnotationReviewPanelProps {
  activeRelPath: string | null
  annotations: AnnotationItem[]
  reviews: ReviewReport[]
  activeTab: 'annotations' | 'review'
  expanded: boolean
  highlightedAnnId: string | null
  canSendMessage: boolean
  onChangeTab: (tab: 'annotations' | 'review') => void
  onToggleExpanded: () => void
  onLocateQuote: (quote: string, filePath?: string) => void
  onUpdateAnnotationStatus: (id: string, status: 'open' | 'resolved' | 'dismissed') => void
  onDeleteAnnotation: (id: string) => void
  onAddAnnotationReply: (id: string, body: string) => void
  onSendAnnotationsToChat: (selected: AnnotationItem[]) => void
  onRequestIndependentReview: () => void
  onConvertReviewIssues: (reviewId: string, issueIds?: string[]) => void
  onDismissReviewIssue: (reviewId: string, issueId: string) => void
}

export const AnnotationReviewPanel: React.FC<AnnotationReviewPanelProps> = ({
  activeRelPath,
  annotations,
  reviews,
  activeTab,
  expanded,
  highlightedAnnId,
  canSendMessage,
  onChangeTab,
  onToggleExpanded,
  onLocateQuote,
  onUpdateAnnotationStatus,
  onDeleteAnnotation,
  onAddAnnotationReply,
  onSendAnnotationsToChat,
  onRequestIndependentReview,
  onConvertReviewIssues,
  onDismissReviewIssue
}) => {
  const [filter, setFilter] = useState<'open' | 'all' | 'reviewer'>('open')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [replyForId, setReplyForId] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')

  const fileAnnotations = useMemo(
    () =>
      annotations.filter((a) => !activeRelPath || a.filePath === activeRelPath),
    [annotations, activeRelPath]
  )

  const openCount = useMemo(
    () => fileAnnotations.filter((a) => a.status === 'open').length,
    [fileAnnotations]
  )

  const visibleAnnotations = useMemo(() => {
    if (filter === 'open') return fileAnnotations.filter((a) => a.status === 'open')
    if (filter === 'reviewer') return fileAnnotations.filter((a) => a.source === 'reviewer')
    return fileAnnotations
  }, [fileAnnotations, filter])

  const openList = useMemo(
    () => fileAnnotations.filter((a) => a.status === 'open'),
    [fileAnnotations]
  )

  const effectiveSelected = useMemo(() => {
    if (selectedIds.length === 0) return openList
    const set = new Set(selectedIds)
    return openList.filter((a) => set.has(a.id))
  }, [selectedIds, openList])

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    )
  }

  const latestReview = reviews[0] ?? null

  return (
    <div className="flex shrink-0 flex-col border-t border-line-primary bg-bg-secondary/90">
      {/* Drawer Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              onChangeTab('annotations')
              if (!expanded) onToggleExpanded()
            }}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
              activeTab === 'annotations' && expanded
                ? 'bg-accent text-white'
                : 'text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>批注</span>
            {openCount > 0 && (
              <span
                className={`rounded-full px-1.5 text-[10px] font-semibold ${
                  activeTab === 'annotations' && expanded
                    ? 'bg-white/20 text-white'
                    : 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                }`}
              >
                {openCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onChangeTab('review')
              if (!expanded) onToggleExpanded()
            }}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
              activeTab === 'review' && expanded
                ? 'bg-accent text-white'
                : 'text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>独立审稿</span>
            {reviews.length > 0 && (
              <span
                className={`rounded-full px-1.5 text-[10px] font-semibold ${
                  activeTab === 'review' && expanded
                    ? 'bg-white/20 text-white'
                    : 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-300'
                }`}
              >
                {reviews.length}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {canSendMessage && activeTab === 'annotations' && openList.length > 0 && (
            <button
              type="button"
              onClick={() => onSendAnnotationsToChat(effectiveSelected)}
              className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-accent-hover"
            >
              <Send className="h-3 w-3" />
              发给主编修改 ({effectiveSelected.length})
            </button>
          )}
          {canSendMessage && activeTab === 'review' && activeRelPath && (
            <button
              type="button"
              onClick={onRequestIndependentReview}
              className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-accent-hover"
            >
              <Sparkles className="h-3 w-3" />
              请独立编辑盲审本章
            </button>
          )}
          <button
            type="button"
            onClick={onToggleExpanded}
            className="rounded p-1 text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary"
            title={expanded ? '收起底部面板' : '展开底部面板'}
          >
            {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Expanded Body */}
      {expanded && (
        <div className="flex max-h-[250px] flex-col overflow-hidden border-t border-line-primary/70 bg-bg-primary">
          {activeTab === 'annotations' ? (
            <>
              <div className="flex shrink-0 items-center justify-between border-b border-line-primary/60 bg-bg-secondary/50 px-3 py-1 text-[11px]">
                <div className="flex items-center gap-1">
                  {(['open', 'reviewer', 'all'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setFilter(k)}
                      className={`rounded px-2 py-0.5 ${
                        filter === k
                          ? 'bg-accent-soft font-semibold text-accent'
                          : 'text-fg-secondary hover:text-fg-primary'
                      }`}
                    >
                      {k === 'open' ? `待处理 (${openCount})` : k === 'reviewer' ? '仅审稿建议' : '全部'}
                    </button>
                  ))}
                </div>
                {openList.length > 0 && (
                  <span className="text-fg-tertiary">
                    {selectedIds.length > 0 ? `已勾选 ${selectedIds.length} 条` : '默认发送全部待处理'}
                  </span>
                )}
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto p-2.5 text-xs">
                {visibleAnnotations.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-line-primary p-4 text-center text-fg-tertiary">
                    在上方正文划选任意句子即可点击「加批注」，或请「独立编辑」盲审后把建议高亮进来。
                  </div>
                ) : (
                  visibleAnnotations.map((ann) => {
                    const isChecked = selectedIds.includes(ann.id)
                    const isHighlighted = highlightedAnnId === ann.id
                    return (
                      <div
                        key={ann.id}
                        className={`rounded-lg border p-2.5 transition ${
                          isHighlighted
                            ? 'border-accent bg-accent-soft/50'
                            : ann.status !== 'open'
                              ? 'border-line-primary/60 bg-bg-secondary/40 opacity-60'
                              : 'border-line-primary bg-bg-secondary/40'
                        }`}
                      >
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {ann.status === 'open' && (
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleSelect(ann.id)}
                                className="h-3.5 w-3.5 accent-accent"
                                title="勾选此条交给主编修改"
                              />
                            )}
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                ann.source === 'reviewer'
                                  ? ann.severity === 'S0'
                                    ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                                    : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {ann.source === 'reviewer'
                                ? `独立编辑${ann.severity ? `·${ann.severity}` : ''}`
                                : '我的批注'}
                            </span>
                            {ann.status === 'dismissed' && (
                              <span className="text-[10px] text-fg-tertiary">已驳回</span>
                            )}
                          </div>

                          <div className="flex items-center gap-1">
                            {ann.quote && ann.quote !== '整篇批注' && (
                              <button
                                type="button"
                                onClick={() => onLocateQuote(ann.quote, ann.filePath)}
                                className="rounded p-0.5 text-fg-secondary hover:bg-bg-tertiary hover:text-accent"
                                title="定位原文"
                              >
                                <Crosshair className="h-3 w-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateAnnotationStatus(
                                  ann.id,
                                  ann.status === 'open' ? 'resolved' : 'open'
                                )
                              }
                              className="rounded px-1.5 py-0.5 text-[11px] text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary"
                            >
                              {ann.status === 'open' ? '已解决' : '重开'}
                            </button>
                            {ann.source === 'reviewer' && ann.status === 'open' && (
                              <button
                                type="button"
                                onClick={() => onUpdateAnnotationStatus(ann.id, 'dismissed')}
                                className="rounded px-1.5 py-0.5 text-[11px] text-fg-tertiary hover:bg-bg-tertiary hover:text-red-500"
                              >
                                驳回
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onDeleteAnnotation(ann.id)}
                              className="rounded p-0.5 text-fg-tertiary hover:text-red-500"
                              title="删除批注"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        <div
                          onClick={() => onLocateQuote(ann.quote, ann.filePath)}
                          className="mb-1 cursor-pointer truncate rounded bg-bg-primary px-2 py-0.5 text-[11px] text-fg-tertiary hover:text-accent"
                        >
                          “{ann.quote}”
                        </div>
                        <p className="leading-relaxed text-fg-primary">{ann.body}</p>
                        {ann.suggestion && (
                          <p className="mt-1 rounded bg-bg-primary/80 px-2 py-1 text-[11px] text-fg-secondary">
                            建议：{ann.suggestion}
                          </p>
                        )}

                        {ann.replies.map((rep) => (
                          <div
                            key={rep.id}
                            className="mt-1 rounded bg-bg-primary px-2 py-1 text-[11px] text-fg-secondary"
                          >
                            <span className="font-medium">{rep.author}：</span>
                            {rep.body}
                          </div>
                        ))}

                        {replyForId === ann.id ? (
                          <div className="mt-1.5 flex gap-1">
                            <input
                              type="text"
                              value={replyText}
                              onChange={(e) => setReplyText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && replyText.trim()) {
                                  onAddAnnotationReply(ann.id, replyText.trim())
                                  setReplyText('')
                                  setReplyForId(null)
                                }
                              }}
                              placeholder="补充说明（例如：这里保留悬念，只改语病）..."
                              className="flex-1 rounded border border-line-primary bg-bg-primary px-2 py-0.5 text-[11px] text-fg-primary outline-none focus:border-accent"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (replyText.trim()) {
                                  onAddAnnotationReply(ann.id, replyText.trim())
                                  setReplyText('')
                                  setReplyForId(null)
                                }
                              }}
                              className="rounded bg-accent px-2 py-0.5 text-[11px] text-white"
                            >
                              保存
                            </button>
                          </div>
                        ) : (
                          <div className="mt-1.5 flex items-center justify-between pt-1 text-[11px]">
                            <button
                              type="button"
                              onClick={() => setReplyForId(ann.id)}
                              className="text-fg-tertiary hover:text-fg-primary"
                            >
                              + 补充备注
                            </button>
                            {canSendMessage && ann.status === 'open' && (
                              <button
                                type="button"
                                onClick={() => onSendAnnotationsToChat([ann])}
                                className="font-medium text-accent hover:underline"
                              >
                                单条交主编修改 →
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 space-y-2.5 overflow-y-auto p-2.5 text-xs">
              {!latestReview ? (
                <div className="space-y-2 rounded-lg border border-dashed border-line-primary p-4 text-center">
                  <p className="text-fg-secondary">
                    尚未对本作运行过「独立审稿编辑」盲审。
                  </p>
                  <p className="text-[11px] text-fg-tertiary">
                    独立编辑以全新隔离视角只读磁盘稿件，专门帮你挑逻辑穿帮、AI 腔、错字与节奏软肋，并可直接高亮成行内批注由你勾选采纳或驳回。
                  </p>
                  {canSendMessage && activeRelPath && (
                    <button
                      type="button"
                      onClick={onRequestIndependentReview}
                      className="inline-flex items-center gap-1 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      请独立编辑盲审当前文档
                    </button>
                  )}
                </div>
              ) : (
                reviews.slice(0, 5).map((rev, idx) => (
                  <div
                    key={rev.id}
                    className="space-y-2 rounded-lg border border-line-primary bg-bg-secondary/40 p-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                            rev.status === 'PASS'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {rev.status === 'PASS' ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : (
                            <XCircle className="h-3 w-3" />
                          )}
                          {rev.status === 'PASS' ? '审稿通过' : '建议精修'}
                        </span>
                        <span className="text-[11px] text-fg-tertiary">
                          {new Date(rev.createdAt).toLocaleString('zh-CN', {
                            month: '2-digit',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                          {idx === 0 ? '（最新）' : ''}
                        </span>
                      </div>

                      {rev.issues.some((i) => !i.dismissed && !i.convertedAnnotationId) && (
                        <button
                          type="button"
                          onClick={() => onConvertReviewIssues(rev.id)}
                          className="rounded bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent hover:bg-accent hover:text-white"
                        >
                          一键全部转批注
                        </button>
                      )}
                    </div>

                    <p className="leading-relaxed text-fg-primary">{rev.summary}</p>

                    <div className="flex flex-wrap gap-1">
                      {Object.entries(rev.dimensions || {}).map(([dim, status]) => (
                        <span
                          key={dim}
                          className={`rounded px-1.5 py-0.5 text-[10px] ${
                            status === 'PASS'
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'bg-red-500/10 text-red-600 dark:text-red-400'
                          }`}
                        >
                          {DIM_LABEL[dim] || dim} {status === 'PASS' ? '✓' : '!'}
                        </span>
                      ))}
                    </div>

                    {rev.issues.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        {rev.issues.map((issue) => (
                          <div
                            key={issue.id}
                            className={`rounded border border-line-primary bg-bg-primary p-2 ${
                              issue.dismissed ? 'opacity-50' : ''
                            }`}
                          >
                            <div className="mb-1 flex items-center justify-between gap-1">
                              <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                                {issue.severity} · {issue.dimension}
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => onLocateQuote(issue.quote, issue.file)}
                                  className="text-[11px] text-fg-secondary hover:text-accent"
                                >
                                  定位
                                </button>
                                {!issue.dismissed && !issue.convertedAnnotationId && (
                                  <button
                                    type="button"
                                    onClick={() => onConvertReviewIssues(rev.id, [issue.id])}
                                    className="text-[11px] font-medium text-accent hover:underline"
                                  >
                                    转批注
                                  </button>
                                )}
                                {issue.convertedAnnotationId && !issue.dismissed && (
                                  <span className="text-[10px] text-emerald-600 dark:text-emerald-400">
                                    已转批注
                                  </span>
                                )}
                                {!issue.dismissed && (
                                  <button
                                    type="button"
                                    onClick={() => onDismissReviewIssue(rev.id, issue.id)}
                                    className="text-[11px] text-fg-tertiary hover:text-red-500"
                                  >
                                    驳回
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="mb-0.5 truncate text-[11px] text-fg-tertiary">
                              “{issue.quote}”
                            </div>
                            <div className="text-fg-primary">{issue.issue}</div>
                            <div className="mt-0.5 text-[11px] text-fg-secondary">
                              建议：{issue.suggestion}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

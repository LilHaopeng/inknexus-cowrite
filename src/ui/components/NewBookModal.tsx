import React, { useState } from 'react'
import { BookPlus, Check, Copy, Send, Sparkles, X } from 'lucide-react'
import { copyTextToClipboard } from '../mcp-bridge'

const QUICK_VIBE_TAGS = [
  '节奏明快强反转',
  '悬疑冷峻拉扯',
  '古风雅致烟火气',
  '市井年代质感',
  '克制救赎群像',
  '脑洞轻快奇幻'
]

const DEFAULT_SPARK_PROMPT =
  '我有一个新的小说点子，想用墨枢共创台和你一步步定题、建设定、出细纲、定文风再逐章写。\n\n我的初步想法是：（在这里补充你的灵感、画面或想写的情绪，再决定发送）'

export interface NewBookModalProps {
  initialMode?: 'spark' | 'create'
  canSendMessage: boolean
  canUpdateContext: boolean
  onClose: () => void
  onAttachDraftToChat: (draftText: string) => Promise<boolean>
  onSendDraftToChat: (draftText: string) => Promise<void>
  onCreateProject: (params: { title: string; premise: string }) => Promise<void>
}

export const NewBookModal: React.FC<NewBookModalProps> = ({
  initialMode = 'spark',
  canSendMessage,
  canUpdateContext,
  onClose,
  onAttachDraftToChat,
  onSendDraftToChat,
  onCreateProject
}) => {
  const [mode, setMode] = useState<'spark' | 'create'>(initialMode)
  const [draftText, setDraftText] = useState(DEFAULT_SPARK_PROMPT)
  const [title, setTitle] = useState('')
  const [premise, setPremise] = useState('')
  const [busy, setBusy] = useState(false)
  const [copiedNotice, setCopiedNotice] = useState(false)
  const [createdTip, setCreatedTip] = useState<string | null>(null)

  const appendTag = (tag: string) => {
    setDraftText((prev) =>
      prev.includes(tag) ? prev : `${prev.trimEnd()}\n期望气质参考：${tag}`
    )
  }

  const handleStageToChat = async () => {
    if (!draftText.trim()) return
    setBusy(true)
    try {
      const copied = await copyTextToClipboard(draftText.trim())
      if (canUpdateContext) {
        await onAttachDraftToChat(draftText.trim())
      }
      setCopiedNotice(true)
      setTimeout(() => {
        setCopiedNotice(false)
        if (copied || canUpdateContext) onClose()
      }, 900)
    } finally {
      setBusy(false)
    }
  }

  const handleSendEdited = async () => {
    if (!draftText.trim() || !canSendMessage) return
    setBusy(true)
    try {
      await onSendDraftToChat(draftText.trim())
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const handleCreateOnly = async () => {
    if (!title.trim()) return
    setBusy(true)
    try {
      await onCreateProject({ title: title.trim(), premise: premise.trim() })
      const suggested = premise.trim()
        ? `我在右侧栏新建了小说《${title.trim()}》，初始点子是：${premise.trim()}。请帮我给出 2–3 个主题切入方向，并问我几个关键问题对齐故事核。`
        : `我在右侧栏新建了小说《${title.trim()}》，想和你从头一起定主题、搭人物设定和细纲。你可以先问我几个启发问题。`
      setDraftText(suggested)
      setCreatedTip(`已创建《${title.trim()}》并同步到左侧对话框上下文！你可以在下方继续修改开场白，或直接关闭去左侧输入框自由打字。`)
      setMode('spark')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3">
      <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-line-primary bg-bg-primary text-xs shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line-primary bg-bg-secondary px-3.5 py-2.5">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-fg-primary">
            <BookPlus className="h-4 w-4 text-accent" />
            <span>开新书 · 起草开场白</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-fg-secondary hover:bg-bg-tertiary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="flex gap-1 border-b border-line-primary bg-bg-secondary/50 px-3 py-1.5">
          <button
            type="button"
            onClick={() => setMode('spark')}
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium ${
              mode === 'spark' ? 'bg-accent text-white' : 'text-fg-secondary hover:bg-bg-tertiary'
            }`}
          >
            <Sparkles className="h-3 w-3" /> 拟定开场白（改完再发）
          </button>
          <button
            type="button"
            onClick={() => setMode('create')}
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium ${
              mode === 'create' ? 'bg-accent text-white' : 'text-fg-secondary hover:bg-bg-tertiary'
            }`}
          >
            <BookPlus className="h-3 w-3" /> 先建新书目录
          </button>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
          {createdTip && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-emerald-700 dark:text-emerald-300">
              {createdTip}
            </div>
          )}

          {mode === 'spark' ? (
            <>
              <p className="text-[11px] leading-relaxed text-fg-secondary">
                不会直接发送！你可以先在这里把点子改顺手，再选择「挂入左侧并复制」（去左侧对话框粘贴微调）或「确认发送」。
              </p>

              <div className="flex flex-wrap gap-1">
                {QUICK_VIBE_TAGS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => appendTag(tag)}
                    className="rounded-full border border-line-primary bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-secondary hover:border-accent hover:text-accent"
                  >
                    + {tag}
                  </button>
                ))}
              </div>

              <textarea
                rows={6}
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                className="w-full resize-none rounded-lg border border-line-primary bg-bg-secondary p-2.5 text-xs leading-relaxed text-fg-primary outline-none focus:border-accent"
              />

              <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={!draftText.trim() || busy}
                  onClick={() => void handleStageToChat()}
                  className="inline-flex items-center gap-1 rounded-lg border border-accent/50 bg-accent-soft px-3 py-1.5 font-medium text-accent hover:bg-accent hover:text-white disabled:opacity-45"
                >
                  {copiedNotice ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedNotice ? '已复制并挂载' : '挂入左侧并复制文案'}
                </button>

                {canSendMessage && (
                  <button
                    type="button"
                    disabled={!draftText.trim() || busy}
                    onClick={() => void handleSendEdited()}
                    className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 font-semibold text-white hover:bg-accent-hover disabled:opacity-45"
                  >
                    <Send className="h-3.5 w-3.5" /> 确认发送给主编
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <p className="text-[11px] leading-relaxed text-fg-secondary">
                先在本地创建好精简工程目录并同步到左侧对话框上下文，**不会自动发消息**，创建完后你可自由调整开场白或在左侧直接开口。
              </p>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="暂定书名（随时可改，例如：雨夜旧书店）"
                className="w-full rounded-lg border border-line-primary bg-bg-secondary px-2.5 py-1.5 text-fg-primary outline-none focus:border-accent"
              />
              <textarea
                rows={3}
                value={premise}
                onChange={(e) => setPremise(e.target.value)}
                placeholder="一句话点子或灵感（可选）..."
                className="w-full resize-none rounded-lg border border-line-primary bg-bg-secondary p-2 text-fg-primary outline-none focus:border-accent"
              />
              <div className="flex justify-end gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-line-primary px-3 py-1.5 text-fg-secondary"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={!title.trim() || busy}
                  onClick={() => void handleCreateOnly()}
                  className="rounded-lg bg-accent px-3 py-1.5 font-semibold text-white hover:bg-accent-hover disabled:opacity-45"
                >
                  {busy ? '创建中…' : '创建新书目录'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

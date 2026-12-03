import React, { useState } from 'react'
import { BookMarked, Plus, Send, Sparkles, Trash2, X } from 'lucide-react'
import type { StyleCard } from '../../shared/types'

export interface StyleLibraryModalProps {
  styles: StyleCard[]
  canSendMessage: boolean
  onClose: () => void
  onSaveStyle: (card: Omit<StyleCard, 'builtin' | 'updatedAt' | 'id'> & { id?: string }) => Promise<void>
  onDeleteStyle: (styleId: string) => Promise<void>
  onApplyStyleToChat: (card: StyleCard) => void
  onExtractSampleInChat: (sampleName: string, sampleText: string) => void
}

export const StyleLibraryModal: React.FC<StyleLibraryModalProps> = ({
  styles,
  canSendMessage,
  onClose,
  onSaveStyle,
  onDeleteStyle,
  onApplyStyleToChat,
  onExtractSampleInChat
}) => {
  const [mode, setMode] = useState<'browse' | 'extract' | 'manual'>('browse')
  const [selectedId, setSelectedId] = useState<string>(styles[0]?.id ?? '')
  const [sampleName, setSampleName] = useState('')
  const [sampleText, setSampleText] = useState('')
  const [saving, setSaving] = useState(false)

  // Manual save form
  const [form, setForm] = useState({
    name: '',
    tagline: '',
    suitableFor: '',
    perspective: '',
    rhythm: '',
    sensory: '',
    dialogue: '',
    sampleExcerpt: ''
  })

  const selected = styles.find((s) => s.id === selectedId) ?? styles[0] ?? null
  const customStyles = styles.filter((s) => !s.builtin)
  const builtinStyles = styles.filter((s) => s.builtin)

  const handleManualSave = async () => {
    if (!form.name.trim() || !form.sampleExcerpt.trim()) return
    setSaving(true)
    try {
      await onSaveStyle({
        name: form.name,
        tagline: form.tagline || '我的个人专属文风',
        suitableFor: form.suitableFor || '通用小说',
        perspective: form.perspective || '参照原声切片',
        rhythm: form.rhythm || '参照原声切片',
        sensory: form.sensory || '参照原声切片',
        dialogue: form.dialogue || '参照原声切片',
        sampleExcerpt: form.sampleExcerpt
      })
      setForm({
        name: '',
        tagline: '',
        suitableFor: '',
        perspective: '',
        rhythm: '',
        sensory: '',
        dialogue: '',
        sampleExcerpt: ''
      })
      setMode('browse')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-line-primary bg-bg-primary shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line-primary bg-bg-secondary px-3.5 py-2.5">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-fg-primary">
            <BookMarked className="h-4 w-4 text-accent" />
            <span>文风与个人风格库</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-fg-secondary hover:bg-bg-tertiary hover:text-fg-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Sub-nav */}
        <div className="flex gap-1 border-b border-line-primary bg-bg-secondary/50 px-3 py-1.5 text-xs">
          <button
            type="button"
            onClick={() => setMode('browse')}
            className={`rounded px-2.5 py-1 font-medium ${
              mode === 'browse' ? 'bg-accent text-white' : 'text-fg-secondary hover:bg-bg-tertiary'
            }`}
          >
            浏览文风（{styles.length}）
          </button>
          {canSendMessage && (
            <button
              type="button"
              onClick={() => setMode('extract')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium ${
                mode === 'extract' ? 'bg-accent text-white' : 'text-fg-secondary hover:bg-bg-tertiary'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              粘贴样稿让 AI 提炼并记住
            </button>
          )}
          <button
            type="button"
            onClick={() => setMode('manual')}
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium ${
              mode === 'manual' ? 'bg-accent text-white' : 'text-fg-secondary hover:bg-bg-tertiary'
            }`}
          >
            <Plus className="h-3 w-3" />
            直接录入
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3.5 text-xs">
          {mode === 'browse' && (
            <div className="space-y-3">
              {customStyles.length > 0 && (
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold text-accent">
                    我的个人文风库（跨作品永久记忆 · {customStyles.length}）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {customStyles.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedId(s.id)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                          selected?.id === s.id
                            ? 'border-accent bg-accent-soft text-accent'
                            : 'border-line-primary bg-bg-secondary text-fg-primary hover:border-accent/50'
                        }`}
                      >
                        ★ {s.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="mb-1.5 text-[11px] font-semibold text-fg-secondary">
                  内置八大经典预设
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {builtinStyles.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedId(s.id)}
                      className={`rounded-lg border px-2.5 py-1 text-xs transition ${
                        selected?.id === s.id
                          ? 'border-accent bg-accent-soft font-semibold text-accent'
                          : 'border-line-primary bg-bg-secondary text-fg-primary hover:border-accent/50'
                      }`}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>

              {selected && (
                <div className="space-y-2 rounded-xl border border-line-primary bg-bg-secondary/50 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-fg-primary">{selected.name}</div>
                      <div className="text-[11px] text-fg-secondary">{selected.tagline}</div>
                    </div>
                    {!selected.builtin && (
                      <button
                        type="button"
                        onClick={() => void onDeleteStyle(selected.id)}
                        className="rounded p-1 text-fg-tertiary hover:text-red-500"
                        title="删除此个人文风"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-1 text-[11px] text-fg-secondary">
                    <div><strong className="text-fg-primary">适用：</strong>{selected.suitableFor}</div>
                    <div><strong className="text-fg-primary">视角：</strong>{selected.perspective}</div>
                    <div><strong className="text-fg-primary">节奏：</strong>{selected.rhythm}</div>
                    <div><strong className="text-fg-primary">感官：</strong>{selected.sensory}</div>
                    <div><strong className="text-fg-primary">对白：</strong>{selected.dialogue}</div>
                  </div>

                  <div className="rounded-lg border border-line-primary bg-bg-primary p-2.5 font-serif text-[13px] leading-relaxed text-fg-primary">
                    {selected.sampleExcerpt}
                  </div>

                  {canSendMessage && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          onApplyStyleToChat(selected)
                          onClose()
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
                      >
                        <Send className="h-3.5 w-3.5" />
                        用这套文风为当前作品试笔定调
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {mode === 'extract' && (
            <div className="space-y-2.5">
              <p className="text-fg-secondary">
                贴一段 200–1500 字你喜欢的段落（或你自己的旧稿），主编会自动拆解句式、感官与对白特征，并永久记住到你本机的「个人文风库」里，以后每本新书都能直接选用。
              </p>
              <input
                type="text"
                value={sampleName}
                onChange={(e) => setSampleName(e.target.value)}
                placeholder="给这套文风起个好记的名字（例如：我的冷幽默都市风）"
                className="w-full rounded-lg border border-line-primary bg-bg-secondary px-2.5 py-1.5 text-xs text-fg-primary outline-none focus:border-accent"
              />
              <textarea
                rows={7}
                value={sampleText}
                onChange={(e) => setSampleText(e.target.value)}
                placeholder="在此粘贴样稿片段..."
                className="w-full resize-none rounded-lg border border-line-primary bg-bg-secondary p-2.5 font-serif text-xs leading-relaxed text-fg-primary outline-none focus:border-accent"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!sampleText.trim()}
                  onClick={() => {
                    onExtractSampleInChat(sampleName.trim() || '自定义新文风', sampleText.trim())
                    onClose()
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 font-semibold text-white hover:bg-accent-hover disabled:opacity-45"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  发给主编提炼并存入个人文风库
                </button>
              </div>
            </div>
          )}

          {mode === 'manual' && (
            <div className="space-y-2">
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="文风名称（必填）"
                className="w-full rounded border border-line-primary bg-bg-secondary px-2.5 py-1.5 text-fg-primary outline-none focus:border-accent"
              />
              <input
                type="text"
                value={form.tagline}
                onChange={(e) => setForm((f) => ({ ...f, tagline: e.target.value }))}
                placeholder="一句话概括气质（例如：短句克制、烟火气重）"
                className="w-full rounded border border-line-primary bg-bg-secondary px-2.5 py-1.5 text-fg-primary outline-none focus:border-accent"
              />
              <input
                type="text"
                value={form.rhythm}
                onChange={(e) => setForm((f) => ({ ...f, rhythm: e.target.value }))}
                placeholder="句式与段落节奏偏好（可选）"
                className="w-full rounded border border-line-primary bg-bg-secondary px-2.5 py-1.5 text-fg-primary outline-none focus:border-accent"
              />
              <textarea
                rows={5}
                value={form.sampleExcerpt}
                onChange={(e) => setForm((f) => ({ ...f, sampleExcerpt: e.target.value }))}
                placeholder="粘贴 150–300 字原声切片（必填，AI 模仿最准的锚点）..."
                className="w-full resize-none rounded border border-line-primary bg-bg-secondary p-2.5 font-serif text-fg-primary outline-none focus:border-accent"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!form.name.trim() || !form.sampleExcerpt.trim() || saving}
                  onClick={() => void handleManualSave()}
                  className="rounded-lg bg-accent px-3 py-1.5 font-semibold text-white hover:bg-accent-hover disabled:opacity-45"
                >
                  {saving ? '保存中…' : '保存到本机个人文风库'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

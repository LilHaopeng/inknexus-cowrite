import React, { useMemo, useState } from 'react'
import { Download, FileUp, X } from 'lucide-react'
import type { AssetItem } from '../../shared/types'

export interface ExportImportModalProps {
  projectTitle: string
  assets: AssetItem[]
  onClose: () => void
  onExport: (params: {
    relPaths: string[]
    format: 'docx' | 'txt' | 'pdf'
    scopeLabel: string
  }) => Promise<string>
  onImport: (params: {
    fileName: string
    contentBase64: string
    role: 'prose' | 'outline' | 'world' | 'style-sample'
  }) => Promise<{ message: string; role: string; extractedText?: string }>
}

export const ExportImportModal: React.FC<ExportImportModalProps> = ({
  projectTitle,
  assets,
  onClose,
  onExport,
  onImport
}) => {
  const [tab, setTab] = useState<'export' | 'import'>('export')
  const [scope, setScope] = useState<'prose' | 'outline' | 'world' | 'all'>('prose')
  const [format, setFormat] = useState<'docx' | 'pdf' | 'txt'>('docx')
  const [importRole, setImportRole] = useState<'prose' | 'outline' | 'world' | 'style-sample'>('prose')
  const [busy, setBusy] = useState(false)
  const [resultMsg, setResultMsg] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const matchedAssets = useMemo(
    () => (scope === 'all' ? assets : assets.filter((a) => a.category === scope)),
    [assets, scope]
  )

  const handleExport = async () => {
    if (matchedAssets.length === 0) return
    setBusy(true)
    setErrorMsg(null)
    setResultMsg(null)
    try {
      const scopeLabel =
        scope === 'prose'
          ? '正文合集'
          : scope === 'outline'
            ? '大纲细纲'
            : scope === 'world'
              ? '世界观与人物'
              : '全部文档'
      const msg = await onExport({
        relPaths: matchedAssets.map((a) => a.relPath),
        format,
        scopeLabel
      })
      setResultMsg(msg)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setBusy(true)
    setErrorMsg(null)
    setResultMsg(null)
    try {
      const arrayBuf = await file.arrayBuffer()
      const bytes = new Uint8Array(arrayBuf)
      let binary = ''
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i])
      }
      const contentBase64 = btoa(binary)
      const res = await onImport({
        fileName: file.name,
        contentBase64,
        role: importRole
      })
      setResultMsg(res.message)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
      e.target.value = ''
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3">
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-line-primary bg-bg-primary shadow-xl">
        <div className="flex items-center justify-between border-b border-line-primary bg-bg-secondary px-3.5 py-2.5">
          <span className="text-sm font-semibold text-fg-primary">
            导入草稿 / 导出成书 · 《{projectTitle}》
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-fg-secondary hover:bg-bg-tertiary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-line-primary bg-bg-secondary/50 px-3 py-1.5 text-xs">
          <button
            type="button"
            onClick={() => {
              setTab('export')
              setResultMsg(null)
              setErrorMsg(null)
            }}
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium ${
              tab === 'export' ? 'bg-accent text-white' : 'text-fg-secondary hover:bg-bg-tertiary'
            }`}
          >
            <Download className="h-3.5 w-3.5" /> 导出 Word / PDF / TXT
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('import')
              setResultMsg(null)
              setErrorMsg(null)
            }}
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium ${
              tab === 'import' ? 'bg-accent text-white' : 'text-fg-secondary hover:bg-bg-tertiary'
            }`}
          >
            <FileUp className="h-3.5 w-3.5" /> 导入已有草稿
          </button>
        </div>

        <div className="space-y-3 p-3.5 text-xs">
          {tab === 'export' ? (
            <>
              <div>
                <div className="mb-1.5 font-medium text-fg-primary">导出范围（也可在目录中右键单文件单独导出）</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      ['prose', '全部正文'],
                      ['outline', '大纲细纲'],
                      ['world', '世界观'],
                      ['all', '全部文档']
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setScope(k)}
                      className={`rounded-lg border py-1.5 font-medium ${
                        scope === k
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-line-primary bg-bg-secondary text-fg-secondary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="mt-1.5 text-[11px] text-fg-tertiary">
                  匹配 {matchedAssets.length} 篇文档，自动剥离 Markdown 与工程标记并输出至作品「交付/」目录。
                </div>
              </div>

              <div>
                <div className="mb-1.5 font-medium text-fg-primary">导出格式</div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFormat('docx')}
                    className={`rounded-lg border py-1.5 font-medium ${
                      format === 'docx'
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-line-primary bg-bg-secondary text-fg-secondary'
                    }`}
                  >
                    Word（.docx）
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormat('pdf')}
                    className={`rounded-lg border py-1.5 font-medium ${
                      format === 'pdf'
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-line-primary bg-bg-secondary text-fg-secondary'
                    }`}
                  >
                    排版 PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormat('txt')}
                    className={`rounded-lg border py-1.5 font-medium ${
                      format === 'txt'
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-line-primary bg-bg-secondary text-fg-secondary'
                    }`}
                  >
                    纯净 TXT
                  </button>
                </div>
              </div>

              <button
                type="button"
                disabled={busy || matchedAssets.length === 0}
                onClick={() => void handleExport()}
                className="w-full rounded-lg bg-accent py-2 font-semibold text-white hover:bg-accent-hover disabled:opacity-45"
              >
                {busy ? '正在生成文档…' : `立即导出（${matchedAssets.length} 篇）`}
              </button>
            </>
          ) : (
            <>
              <div>
                <div className="mb-1.5 font-medium text-fg-primary">导入内容用途</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['prose', '已有正文草稿'],
                      ['outline', '已有大纲/细纲'],
                      ['world', '世界观/人物设定'],
                      ['style-sample', '文风样稿（发主编提炼）']
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setImportRole(k)}
                      className={`rounded-lg border py-1.5 font-medium ${
                        importRole === k
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-line-primary bg-bg-secondary text-fg-secondary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-line-secondary bg-bg-secondary/60 px-4 py-6 text-center hover:border-accent">
                <FileUp className="mb-1.5 h-5 w-5 text-accent" />
                <span className="font-medium text-fg-primary">
                  {busy ? '正在解析导入…' : '点击选择本地 .docx / .txt / .md 文件'}
                </span>
                <span className="mt-0.5 text-[11px] text-fg-tertiary">
                  导入后立即可在右侧栏编辑，也可让主编从当前进度直接接棒续写
                </span>
                <input
                  type="file"
                  accept=".docx,.txt,.md"
                  disabled={busy}
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />
              </label>
            </>
          )}

          {resultMsg && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-emerald-700 dark:text-emerald-300">
              {resultMsg}
            </div>
          )}
          {errorMsg && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-red-600 dark:text-red-400">
              {errorMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

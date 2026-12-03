import { Mark, mergeAttributes } from '@tiptap/core'
import type { Editor } from '@tiptap/react'
import type { AnnotationItem } from '../../shared/types'

export const CommentMark = Mark.create({
  name: 'commentMark',
  inclusive: false,

  addAttributes() {
    return {
      commentId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-comment-id'),
        renderHTML: (attrs) => (attrs.commentId ? { 'data-comment-id': attrs.commentId } : {})
      },
      source: {
        default: 'author',
        parseHTML: (el) => el.getAttribute('data-comment-source') || 'author',
        renderHTML: (attrs) => ({ 'data-comment-source': attrs.source || 'author' })
      },
      severity: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-comment-severity'),
        renderHTML: (attrs) => (attrs.severity ? { 'data-comment-severity': attrs.severity } : {})
      }
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-comment-id]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes({ class: 'ink-comment-mark' }, HTMLAttributes), 0]
  }
})

/**
 * Finds a quote string inside a ProseMirror document (exact first, then whitespace-normalized)
 * and returns its { from, to } document positions.
 */
export function findQuoteRangeInEditor(
  editor: Editor,
  quote: string
): { from: number; to: number } | null {
  const cleanQuote = quote.trim()
  if (!cleanQuote || cleanQuote.length < 2) return null

  // Build flat text + position map across text nodes
  const chars: Array<{ ch: string; pos: number }> = []
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text) {
      for (let i = 0; i < node.text.length; i++) {
        chars.push({ ch: node.text[i], pos: pos + i })
      }
    } else if (node.isBlock && chars.length > 0 && chars[chars.length - 1].ch !== '\n') {
      chars.push({ ch: '\n', pos })
    }
  })

  const fullText = chars.map((c) => c.ch).join('')
  const exactIdx = fullText.indexOf(cleanQuote)
  if (exactIdx >= 0) {
    const start = chars[exactIdx]?.pos
    const end = chars[exactIdx + cleanQuote.length - 1]?.pos
    if (start !== undefined && end !== undefined) {
      return { from: start, to: end + 1 }
    }
  }

  // Fallback: ignore whitespace & punctuation variance
  const normChars: Array<{ ch: string; pos: number }> = []
  for (const c of chars) {
    if (!/\s/.test(c.ch)) normChars.push(c)
  }
  const normFull = normChars.map((c) => c.ch).join('')
  const normNeedle = cleanQuote.replace(/\s+/g, '')
  const fuzzyIdx = normFull.indexOf(normNeedle)
  if (fuzzyIdx >= 0 && normNeedle.length >= 2) {
    const start = normChars[fuzzyIdx]?.pos
    const end = normChars[fuzzyIdx + normNeedle.length - 1]?.pos
    if (start !== undefined && end !== undefined) {
      return { from: start, to: end + 1 }
    }
  }

  // Secondary fallback: match first 16 non-whitespace chars if quote was slightly edited
  if (normNeedle.length > 16) {
    const headIdx = normFull.indexOf(normNeedle.slice(0, 16))
    if (headIdx >= 0) {
      const start = normChars[headIdx]?.pos
      const end = normChars[Math.min(normChars.length - 1, headIdx + normNeedle.length - 1)]?.pos
      if (start !== undefined && end !== undefined) {
        return { from: start, to: end + 1 }
      }
    }
  }

  return null
}

/**
 * Re-applies visual CommentMark spans for all open annotations of the current file
 * without triggering an editor content save cycle.
 */
export function syncAnnotationMarks(editor: Editor, annotations: AnnotationItem[]): void {
  const { tr, doc } = editor.state
  const markType = editor.schema.marks.commentMark
  if (!markType) return

  // Clear existing marks first
  tr.removeMark(0, doc.content.size, markType)

  for (const ann of annotations) {
    if (ann.status !== 'open') continue
    if (!ann.quote || ann.quote === '整篇批注') continue
    const range = findQuoteRangeInEditor(editor, ann.quote)
    if (range && range.to > range.from) {
      tr.addMark(
        range.from,
        range.to,
        markType.create({
          commentId: ann.id,
          source: ann.source,
          severity: ann.severity ?? null
        })
      )
    }
  }

  tr.setMeta('addToHistory', false)
  tr.setMeta('syncMarksOnly', true)
  editor.view.dispatch(tr)
}

const AGENT_META_LINE_RE =
  /^\s*(?:[-*•]\s*)?(?:ID|状态|Status|所属故事弧|所属剧情段|读取世界观|拟议世界状态变化|未闭环|章节节奏类型|Agent标记|Track|Pipeline|Stage)\s*[：:]\s*.*$/i

const AGENT_INLINE_TAG_RE =
  /\[(?:L[0-5]|Status|OK|待确认|数据稀疏|内置参考降级|ERROR|WARN|FAIL|INFO)\]/gi

export function countChineseWords(text: string): number {
  if (!text) return 0
  const { cleanBody } = splitHiddenAgentMetadata(text)
  const stripped = cleanBody
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`~>#-]/g, '')
    .replace(/\s+/g, '')
  return stripped.length
}

/**
 * Splits leading YAML frontmatter, HTML comments, and legacy L0/L1/Status lines
 * so the writer reads pure prose while preserving hidden metadata on save.
 */
export function splitHiddenAgentMetadata(markdown: string): {
  hiddenHeader: string
  cleanBody: string
} {
  if (!markdown) return { hiddenHeader: '', cleanBody: '' }

  let remaining = markdown
  const hiddenParts: string[] = []

  const fmMatch = remaining.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/)
  if (fmMatch) {
    hiddenParts.push(fmMatch[0].trimEnd())
    remaining = remaining.slice(fmMatch[0].length)
  }

  const lines = remaining.split(/\r?\n/)
  const keptLines: string[] = []
  let inCommentBlock = false

  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.startsWith('<!--')) {
      hiddenParts.push(line)
      if (!trimmed.includes('-->')) inCommentBlock = true
      continue
    }
    if (inCommentBlock) {
      hiddenParts.push(line)
      if (trimmed.includes('-->')) inCommentBlock = false
      continue
    }
    if (AGENT_META_LINE_RE.test(line)) {
      hiddenParts.push(line)
      continue
    }
    if (/^\s*(?:[-*]\s*)?L[0-5]\s*[：:]/.test(trimmed)) {
      hiddenParts.push(line)
      continue
    }
    keptLines.push(line)
  }

  const cleanBody = keptLines.join('\n').replace(/^\n+/, '')
  return {
    hiddenHeader: hiddenParts.join('\n'),
    cleanBody
  }
}

export function mergeHiddenAgentMetadata(hiddenHeader: string, editedCleanBody: string): string {
  if (!hiddenHeader.trim()) return editedCleanBody
  return `${hiddenHeader.trimEnd()}\n\n${editedCleanBody.replace(/^\n+/, '')}`
}

/**
 * Cleans markdown syntax and internal engineering tags into clean reader paragraphs for DOCX/TXT export.
 */
export function stripMarkupForExport(rawText: string): string {
  if (!rawText) return ''
  const { cleanBody } = splitHiddenAgentMetadata(rawText)
  const lines = cleanBody.split(/\r?\n/)
  const out: string[] = []

  for (let line of lines) {
    if (AGENT_META_LINE_RE.test(line)) continue
    if (/^\s*(?:[-*]\s*)?L[0-5]\s*[：:]/.test(line)) continue
    if (/^\s*---+\s*$/.test(line)) continue

    line = line
      .replace(/^#{1,6}\s+/, '')
      .replace(/^\s*>\s?/, '')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/__(.*?)__/g, '$1')
      .replace(/\*(.*?)\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(AGENT_INLINE_TAG_RE, '')
      .trimEnd()

    out.push(line)
  }

  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

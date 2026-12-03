import fs from 'fs'
import path from 'path'
import mammoth from 'mammoth'
import { countChineseWords } from '../shared/markup'
import { assertInsideDir } from './project-scanner'

export type ImportRole = 'prose' | 'outline' | 'world' | 'style-sample'

export interface ImportFileParams {
  projectRoot: string
  fileName: string
  contentBase64: string
  role: ImportRole
}

export interface ImportFileResult {
  ok: boolean
  role: ImportRole
  relPath?: string
  extractedText: string
  wordCount: number
  message: string
}

export async function importManuscriptFile(params: ImportFileParams): Promise<ImportFileResult> {
  const buf = Buffer.from(params.contentBase64, 'base64')
  const ext = path.extname(params.fileName).toLowerCase()
  let extractedText = ''

  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer: buf })
    extractedText = result.value.replace(/\r\n/g, '\n').trim()
  } else {
    extractedText = buf.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim()
  }

  if (!extractedText) {
    throw new Error(`导入的文件「${params.fileName}」没有可读取的文本内容`)
  }

  const wordCount = countChineseWords(extractedText)
  if (params.role === 'style-sample') {
    return {
      ok: true,
      role: params.role,
      extractedText: extractedText.slice(0, 6000),
      wordCount,
      message: `已提取文风样稿（约 ${wordCount} 字），可发给主编提炼为个人文风卡`
    }
  }

  const baseName = path
    .basename(params.fileName, ext)
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim() || `导入文档_${Date.now()}`

  const folder = params.role === 'world' ? '设定' : params.role === 'outline' ? '大纲' : '正文'
  const relPath = `${folder}/${baseName}.md`
  const absPath = assertInsideDir(params.projectRoot, relPath)
  fs.mkdirSync(path.dirname(absPath), { recursive: true })
  fs.writeFileSync(absPath, extractedText, 'utf8')

  return {
    ok: true,
    role: params.role,
    relPath,
    extractedText: extractedText.slice(0, 1000),
    wordCount,
    message: `已导入至 ${relPath}（约 ${wordCount} 字）`
  }
}

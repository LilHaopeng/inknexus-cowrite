import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { pathToFileURL } from 'url'
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  PageBreak,
  Paragraph,
  TextRun
} from 'docx'
import { stripMarkupForExport } from '../shared/markup'
import { assertInsideDir } from './project-scanner'

export type ExportFormat = 'docx' | 'txt' | 'pdf'

export interface ExportParams {
  projectRoot: string
  title: string
  relPaths: string[]
  format: ExportFormat
  scopeLabel?: string
  singleFileMode?: boolean
}

export interface ExportResult {
  ok: boolean
  outputPath: string
  fileName: string
  sectionCount: number
  totalWords: number
  message: string
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function findHeadlessBrowserExecutable(): string | null {
  const candidates: string[] = []
  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || ''
    candidates.push(
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      ...(localApp
        ? [
            path.join(localApp, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
            path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe')
          ]
        : [])
    )
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium'
    )
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge'
    )
  }

  for (const bin of candidates) {
    if (bin && fs.existsSync(bin)) return bin
  }
  return null
}

function renderBookHtml(params: {
  title: string
  scopeLabel: string
  includeCover: boolean
  totalWords: number
  sections: Array<{ heading: string; clean: string }>
}): string {
  const sectionHtml = params.sections
    .map((sec, idx) => {
      const paras = sec.clean
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => `<p>${escapeHtml(line)}</p>`)
        .join('\n')

      return `
        <section class="chapter ${idx > 0 ? 'page-break' : ''}">
          <h2>${escapeHtml(sec.heading)}</h2>
          ${paras || '<p class="empty">（本篇暂无正文内容）</p>'}
        </section>
      `
    })
    .join('\n')

  const coverHtml = params.includeCover
    ? `
      <header class="cover">
        <h1>《${escapeHtml(params.title)}》</h1>
        <div class="subtitle">${escapeHtml(params.scopeLabel)} · 共 ${params.sections.length} 篇 · 约 ${params.totalWords.toLocaleString('zh-CN')} 字</div>
      </header>
    `
    : ''

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(params.title)} - ${escapeHtml(params.scopeLabel)}</title>
  <style>
    @page { size: A4; margin: 18mm 16mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", Georgia, serif;
      color: #18181b;
      line-height: 1.9;
      font-size: 11.5pt;
      margin: 0;
      padding: 0;
    }
    .cover {
      text-align: center;
      padding: 52px 16px 36px;
      border-bottom: 1px solid #d4d4d8;
      margin-bottom: 28px;
      page-break-after: always;
      break-after: page;
    }
    .cover h1 {
      font-family: "Microsoft YaHei", "PingFang SC", sans-serif;
      font-size: 24pt;
      margin: 0 0 12px;
      color: #09090b;
    }
    .cover .subtitle {
      font-family: "Microsoft YaHei", "PingFang SC", sans-serif;
      font-size: 10.5pt;
      color: #52525b;
    }
    .chapter.page-break {
      page-break-before: always;
      break-before: page;
    }
    .chapter h2 {
      font-family: "Microsoft YaHei", "PingFang SC", sans-serif;
      font-size: 15pt;
      margin: 0 0 18px;
      padding-bottom: 8px;
      border-bottom: 1px solid #e4e4e7;
      color: #09090b;
    }
    .chapter p {
      margin: 0 0 10px;
      text-indent: 2em;
      text-align: justify;
      word-break: break-word;
    }
    .chapter p.empty {
      color: #71717a;
      text-indent: 0;
    }
  </style>
</head>
<body>
  ${coverHtml}
  ${sectionHtml}
</body>
</html>`
}

async function printHtmlToPdf(html: string, outputPdfPath: string): Promise<{ usedPdf: boolean; fallbackHtmlPath?: string }> {
  const browserBin = findHeadlessBrowserExecutable()
  if (!browserBin) {
    const fallbackHtmlPath = outputPdfPath.replace(/\.pdf$/i, '.html')
    fs.writeFileSync(fallbackHtmlPath, html, 'utf8')
    return { usedPdf: false, fallbackHtmlPath }
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-pdf-'))
  const tmpHtml = path.join(tmpDir, 'book.html')
  const tmpProfile = path.join(tmpDir, 'profile')
  fs.writeFileSync(tmpHtml, html, 'utf8')

  try {
    const fileUrl = pathToFileURL(tmpHtml).href
    await new Promise<void>((resolve, reject) => {
      execFile(
        browserBin,
        [
          '--headless',
          '--disable-gpu',
          '--no-first-run',
          '--no-default-browser-check',
          '--no-pdf-header-footer',
          `--user-data-dir=${tmpProfile}`,
          `--print-to-pdf=${outputPdfPath}`,
          fileUrl
        ],
        { timeout: 45_000, windowsHide: true },
        (err) => {
          if (err && !fs.existsSync(outputPdfPath)) {
            reject(err)
          } else {
            resolve()
          }
        }
      )
    })

    if (fs.existsSync(outputPdfPath) && fs.statSync(outputPdfPath).size > 200) {
      return { usedPdf: true }
    }
    const fallbackHtmlPath = outputPdfPath.replace(/\.pdf$/i, '.html')
    fs.writeFileSync(fallbackHtmlPath, html, 'utf8')
    return { usedPdf: false, fallbackHtmlPath }
  } catch {
    const fallbackHtmlPath = outputPdfPath.replace(/\.pdf$/i, '.html')
    fs.writeFileSync(fallbackHtmlPath, html, 'utf8')
    return { usedPdf: false, fallbackHtmlPath }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore lingering browser temp handle on Windows
    }
  }
}

export async function exportProjectFiles(params: ExportParams): Promise<ExportResult> {
  const resolvedRoot = path.resolve(params.projectRoot)
  if (!fs.existsSync(resolvedRoot)) {
    throw new Error(`作品目录不存在：${params.projectRoot}`)
  }
  if (!params.relPaths.length) {
    throw new Error('请至少选择一个要导出的文档')
  }

  const sections = params.relPaths.map((relPath) => {
    const absPath = assertInsideDir(resolvedRoot, relPath)
    if (!fs.existsSync(absPath)) {
      throw new Error(`待导出文件不存在：${relPath}`)
    }
    const raw = fs.readFileSync(absPath, 'utf8')
    const clean = stripMarkupForExport(raw)
    const heading = path.basename(relPath).replace(/\.(md|txt)$/i, '')
    return { relPath, heading, clean }
  })

  const totalWords = sections.reduce((sum, s) => sum + s.clean.replace(/\s+/g, '').length, 0)
  const deliveryDir = path.join(resolvedRoot, '交付')
  fs.mkdirSync(deliveryDir, { recursive: true })

  const safeTitle = params.title.trim().replace(/[\\/:*?"<>|]/g, '_') || path.basename(resolvedRoot)
  const singleMode = Boolean(params.singleFileMode)
  const safeBaseName = singleMode
    ? sections[0].heading.replace(/[\\/:*?"<>|]/g, '_') || safeTitle
    : `《${safeTitle}》_${(params.scopeLabel || '共创成稿').replace(/[\\/:*?"<>|]/g, '_')}`

  if (params.format === 'txt') {
    const fileName = `${safeBaseName}.txt`
    const outputPath = path.join(deliveryDir, fileName)
    const text = singleMode
      ? `${sections[0].heading}\n\n${sections[0].clean}`
      : sections.map((s) => `${s.heading}\n\n${s.clean}`).join('\n\n====================\n\n')
    fs.writeFileSync(outputPath, text, 'utf8')
    return {
      ok: true,
      outputPath,
      fileName,
      sectionCount: sections.length,
      totalWords,
      message: `已导出纯净 TXT：交付/${fileName}`
    }
  }

  if (params.format === 'pdf') {
    const fileName = `${safeBaseName}.pdf`
    const outputPath = path.join(deliveryDir, fileName)
    const html = renderBookHtml({
      title: safeTitle,
      scopeLabel: singleMode ? sections[0].heading : params.scopeLabel || '共创成稿',
      includeCover: !singleMode,
      totalWords,
      sections
    })
    const printed = await printHtmlToPdf(html, outputPath)
    if (printed.usedPdf) {
      return {
        ok: true,
        outputPath,
        fileName,
        sectionCount: sections.length,
        totalWords,
        message: `已导出排版 PDF：交付/${fileName}`
      }
    }
    const htmlName = path.basename(printed.fallbackHtmlPath || `${safeBaseName}.html`)
    return {
      ok: true,
      outputPath: printed.fallbackHtmlPath || outputPath,
      fileName: htmlName,
      sectionCount: sections.length,
      totalWords,
      message: `本机未检测到 Edge/Chrome 无头打印引擎，已生成排版 HTML（交付/${htmlName}），浏览器打开打印即可另存 PDF`
    }
  }

  // Pure Node.js OOXML Word (.docx) generation — zero Python dependency
  const children: Paragraph[] = []
  if (!singleMode) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 2200, after: 240 },
        children: [
          new TextRun({
            text: `《${safeTitle}》`,
            bold: true,
            size: 48,
            font: 'Microsoft YaHei'
          })
        ]
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 600 },
        children: [
          new TextRun({
            text: `${params.scopeLabel || '共创成稿'} · 共 ${sections.length} 篇 · 约 ${totalWords.toLocaleString('zh-CN')} 字`,
            color: '666666',
            size: 22,
            font: 'Microsoft YaHei'
          })
        ]
      }),
      new Paragraph({ children: [new PageBreak()] })
    )
  }

  sections.forEach((sec, idx) => {
    if (idx > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }))
    }

    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 120, after: 280 },
        children: [
          new TextRun({
            text: sec.heading,
            bold: true,
            size: 32,
            font: 'Microsoft YaHei'
          })
        ]
      })
    )

    const lines = sec.clean
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)

    if (lines.length === 0) {
      children.push(
        new Paragraph({
          spacing: { after: 180 },
          children: [new TextRun({ text: '（本篇暂无正文内容）', color: '999999', size: 22 })]
        })
      )
    } else {
      for (const line of lines) {
        children.push(
          new Paragraph({
            alignment: AlignmentType.BOTH,
            indent: { firstLine: 440 },
            spacing: { after: 160, line: 360 },
            children: [
              new TextRun({
                text: line,
                size: 23,
                font: 'SimSun'
              })
            ]
          })
        )
      }
    }
  })

  const doc = new Document({
    creator: 'InkNexus CoWrite',
    title: safeTitle,
    sections: [{ children }]
  })

  const buffer = await Packer.toBuffer(doc)
  const fileName = `${safeBaseName}.docx`
  const outputPath = path.join(deliveryDir, fileName)
  fs.writeFileSync(outputPath, buffer)

  return {
    ok: true,
    outputPath,
    fileName,
    sectionCount: sections.length,
    totalWords,
    message: `已导出排版 Word 文档：交付/${fileName}`
  }
}

import fs from 'fs'
import os from 'os'
import path from 'path'
import JSZip from 'jszip'
import { afterEach, describe, expect, it } from 'vitest'
import { exportProjectFiles } from '../src/server/exporter'
import { importManuscriptFile } from '../src/server/importer'
import { initNovelProject, saveProjectFile } from '../src/server/project-scanner'
import { CoWriteStore } from '../src/server/store'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('pure-Node DOCX/TXT exporter & mammoth importer', () => {
  it('exports clean Word .docx without Python and re-imports it cleanly', async () => {
    const ws = makeTempDir('ink-exp-ws-')
    const dataDir = makeTempDir('ink-exp-data-')
    const store = new CoWriteStore(dataDir)
    const { summary } = initNovelProject({ workspaceRoot: ws, title: '旧港夜雨', store })

    saveProjectFile({
      projectRoot: summary.rootPath,
      relPath: '正文/第001章_栈桥.md',
      content: '---\nStatus: final\n---\nID: CH-001\n# 第001章 栈桥\n\n海风卷着盐味扑过木栈桥。\n\n老陈把煤油灯挑亮了一寸。',
      source: 'agent',
      store
    })

    const docxRes = await exportProjectFiles({
      projectRoot: summary.rootPath,
      title: '旧港夜雨',
      relPaths: ['正文/第001章_栈桥.md'],
      format: 'docx',
      scopeLabel: '正文合集'
    })
    expect(docxRes.ok).toBe(true)
    expect(fs.existsSync(docxRes.outputPath)).toBe(true)

    // Verify OOXML structure & stripped engineering tags
    const zip = await JSZip.loadAsync(fs.readFileSync(docxRes.outputPath))
    const xml = await zip.file('word/document.xml')!.async('string')
    expect(xml).toContain('海风卷着盐味扑过木栈桥')
    expect(xml).toContain('老陈把煤油灯挑亮了一寸')
    expect(xml).not.toContain('ID: CH-001')
    expect(xml).not.toContain('Status: final')

    // Re-import the generated .docx via mammoth as a style sample and as prose
    const b64 = fs.readFileSync(docxRes.outputPath).toString('base64')
    const sampleImport = await importManuscriptFile({
      projectRoot: summary.rootPath,
      fileName: '参考样章.docx',
      contentBase64: b64,
      role: 'style-sample'
    })
    expect(sampleImport.ok).toBe(true)
    expect(sampleImport.extractedText).toContain('海风卷着盐味扑过木栈桥')

    const proseImport = await importManuscriptFile({
      projectRoot: summary.rootPath,
      fileName: '导入草稿.docx',
      contentBase64: b64,
      role: 'prose'
    })
    expect(proseImport.relPath).toBe('正文/导入草稿.md')
    expect(fs.existsSync(path.join(summary.rootPath, '正文', '导入草稿.md'))).toBe(true)

    // Also test single-file MD -> TXT export and PDF export
    const txtRes = await exportProjectFiles({
      projectRoot: summary.rootPath,
      title: '旧港夜雨',
      relPaths: ['正文/第001章_栈桥.md'],
      format: 'txt',
      singleFileMode: true
    })
    expect(txtRes.fileName).toBe('第001章_栈桥.txt')
    const txt = fs.readFileSync(txtRes.outputPath, 'utf8')
    expect(txt).toContain('海风卷着盐味扑过木栈桥')
    expect(txt).not.toContain('ID: CH-001')

    const pdfRes = await exportProjectFiles({
      projectRoot: summary.rootPath,
      title: '旧港夜雨',
      relPaths: ['正文/第001章_栈桥.md'],
      format: 'pdf',
      singleFileMode: true
    })
    expect(pdfRes.ok).toBe(true)
    expect(fs.existsSync(pdfRes.outputPath)).toBe(true)
    expect(fs.statSync(pdfRes.outputPath).size).toBeGreaterThan(200)
  })
})

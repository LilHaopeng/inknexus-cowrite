import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { afterEach, describe, expect, it } from 'vitest'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const bundledServer = path.join(repoRoot, 'build', 'plugin', 'dist', 'server.mjs')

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

describe('bundled MCP server stdio integration', () => {
  it('serves MCP App UI resource, enforces tool visibility & aux_pane metadata, and runs full co-writing roundtrip', async () => {
    expect(fs.existsSync(bundledServer)).toBe(true)

    const ws = makeTempDir('ink-mcp-ws-')
    const dataDir = makeTempDir('ink-mcp-data-')

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bundledServer, '--data-dir', dataDir, '--workspace', ws]
    })
    const client = new Client({ name: 'vitest-mcp-client', version: '1.0.0' })
    await client.connect(transport)

    try {
      // 1. Verify UI resource
      const resList = await client.listResources()
      const uiRes = resList.resources.find((r) => r.uri === 'ui://inknexus/workbench.html')
      expect(uiRes).toBeDefined()
      expect(uiRes?.mimeType).toBe('text/html;profile=mcp-app')

      const readRes = await client.readResource({ uri: 'ui://inknexus/workbench.html' })
      const htmlItem = readRes.contents[0]
      expect(htmlItem.mimeType).toBe('text/html;profile=mcp-app')
      const htmlText = 'text' in htmlItem ? htmlItem.text : ''
      expect(htmlText).toContain('<!doctype html>')
      expect(Buffer.byteLength(htmlText, 'utf8')).toBeLessThan(10 * 1024 * 1024)

      // 2. Verify tools & AGY metadata
      const toolsList = await client.listTools()
      const openTool = toolsList.tools.find((t) => t.name === 'open_workbench')
      expect(openTool).toBeDefined()
      const meta = openTool?._meta as Record<string, unknown>
      expect((meta?.ui as Record<string, unknown>)?.resourceUri).toBe('ui://inknexus/workbench.html')
      const agyUi = meta?.['com.google.antigravity/ui'] as {
        entrypoints?: Array<{ type: string; title: string }>
      }
      expect(agyUi?.entrypoints?.[0]).toEqual({ type: 'aux_pane', title: '墨枢共创台' })

      const appTools = toolsList.tools.filter((t) => t.name.startsWith('app_'))
      expect(appTools.length).toBeGreaterThanOrEqual(10)
      for (const appTool of appTools) {
        const vis = ((appTool._meta as Record<string, unknown>)?.ui as { visibility?: string[] })
          ?.visibility
        expect(vis).toEqual(['app'])
      }

      const modelTools = toolsList.tools.filter((t) => !t.name.startsWith('app_'))
      expect(modelTools.map((t) => t.name).sort()).toEqual([
        'get_writer_context',
        'init_or_get_project',
        'manage_style_library',
        'open_workbench',
        'save_review_report',
        'update_stage_status'
      ])

      // 3. Empty-arg open_workbench call (required for AGY "+" entrypoint) starts blank
      const emptyOpen = await client.callTool({ name: 'open_workbench', arguments: {} })
      expect(emptyOpen.isError).toBeFalsy()
      const emptyPayload = emptyOpen.structuredContent as { activeProject: unknown; activeFile: unknown }
      expect(emptyPayload.activeProject).toBeNull()
      expect(emptyPayload.activeFile).toBeNull()

      // 4. Create project -> verify empty open STILL defaults to blank page in new conversations!
      const createdRes = await client.callTool({
        name: 'init_or_get_project',
        arguments: { title: '雨夜旧书店', premise: '典当记忆的旧书店' }
      })
      const createdJson = JSON.parse(
        (createdRes.content as Array<{ type: string; text: string }>)[0].text
      )
      const projectRoot = createdJson.summary.rootPath as string

      const emptyOpenAfterCreate = await client.callTool({ name: 'open_workbench', arguments: {} })
      const emptyAfterPayload = emptyOpenAfterCreate.structuredContent as {
        activeProject: unknown
        projects: Array<{ title: string }>
      }
      expect(emptyAfterPayload.activeProject).toBeNull()
      expect(emptyAfterPayload.projects.some((p) => p.title === '雨夜旧书店')).toBe(true)

      // Explicit projectRoot loads the book
      const explicitOpen = await client.callTool({
        name: 'open_workbench',
        arguments: { projectRoot }
      })
      const explicitPayload = explicitOpen.structuredContent as {
        activeProject: { title: string } | null
      }
      expect(explicitPayload.activeProject?.title).toBe('雨夜旧书店')

      // Directory browser lists subdirectories and flags novel folders
      const browseRes = await client.callTool({
        name: 'app_browse_directory',
        arguments: { dirPath: ws }
      })
      const browsePayload = browseRes.structuredContent as {
        entries: Array<{ name: string; hasNovelHint: boolean }>
      }
      const novelEntry = browsePayload.entries.find((e) => e.name === '雨夜旧书店')
      expect(novelEntry?.hasNovelHint).toBe(true)

      // Write initial chapter on disk, then simulate author edit via app_save_file
      const chPath = path.join(projectRoot, '正文', '第001章_借书人.md')
      fs.writeFileSync(chPath, '# 第001章 借书人\n\n柜台上放着一只旧怀表。', 'utf8')

      await client.callTool({
        name: 'app_save_file',
        arguments: {
          projectRoot,
          relPath: '正文/第001章_借书人.md',
          content: '# 第001章 借书人\n\n柜台上放着一只停摆的铜怀表。'
        }
      })

      // Save independent review report (auto converts to inline annotations)
      await client.callTool({
        name: 'save_review_report',
        arguments: {
          projectRoot,
          status: 'REVISE',
          filesReviewed: ['正文/第001章_借书人.md'],
          wordCount: 25,
          dimensions: { logic: 'PASS', styleVoice: 'REVISE' },
          summary: '铜怀表意象很好，建议补一点环境声。',
          issues: [
            {
              severity: 'S2',
              dimension: '文风与角色声口',
              file: '正文/第001章_借书人.md',
              quote: '柜台上放着一只停摆的铜怀表。',
              issue: '环境氛围偏干',
              suggestion: '补一句门外雨声或钟摆声'
            }
          ]
        }
      })

      const ctxRes = await client.callTool({
        name: 'get_writer_context',
        arguments: { projectRoot, relPath: '正文/第001章_借书人.md' }
      })
      const ctxJson = JSON.parse(
        (ctxRes.content as Array<{ type: string; text: string }>)[0].text
      )
      expect(ctxJson.recentAuthorManualEdits.length).toBe(1)
      expect(ctxJson.recentAuthorManualEdits[0].summary).toContain('停摆的铜怀表')
      expect(ctxJson.openAnnotations.length).toBe(1)
      expect(ctxJson.openAnnotations[0].source).toBe('reviewer')

      // 5. Save a custom personal style and verify list returns 9
      await client.callTool({
        name: 'manage_style_library',
        arguments: {
          action: 'save',
          styleCard: {
            name: '旧书店暖灯风',
            tagline: '温润克制带纸页尘香',
            suitableFor: '都市奇幻',
            perspective: '贴近店主限知',
            rhythm: '舒缓有停顿',
            sensory: '纸张、雨气、暖黄灯光',
            dialogue: '简短温和',
            sampleExcerpt: '雨点敲在玻璃门上，旧书页翻动时带起一阵发甜的樟脑味。'
          }
        }
      })
      const stylesRes = await client.callTool({
        name: 'manage_style_library',
        arguments: { action: 'list' }
      })
      const styles = JSON.parse((stylesRes.content as Array<{ type: string; text: string }>)[0].text)
      expect(styles.length).toBe(9)

      // 6. Delete project -> immediately excluded from projects and detected by app_check_updates
      const delRes = await client.callTool({
        name: 'app_delete_project',
        arguments: { workspaceRoot: ws, projectRoot, mode: 'permanent' }
      })
      const delPayload = delRes.structuredContent as {
        activeProject: unknown
        projects: Array<{ title: string }>
      }
      expect(delPayload.activeProject).toBeNull()
      expect(delPayload.projects.some((p) => p.title === '雨夜旧书店')).toBe(false)

      const pollAfterDel = await client.callTool({
        name: 'app_check_updates',
        arguments: { workspaceRoot: ws, projectRoot }
      })
      const pollPayload = pollAfterDel.structuredContent as {
        projectDeleted: boolean
        projects: Array<{ title: string }>
      }
      expect(pollPayload.projectDeleted).toBe(true)
      expect(pollPayload.projects.length).toBe(0)
    } finally {
      await client.close()
    }
  })
})

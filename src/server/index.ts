import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import type { WorkbenchPayload, WorkflowStage } from '../shared/types'
import { browseDirectory, pickDirectoryNative } from './directory-browser'
import { exportProjectFiles } from './exporter'
import { importManuscriptFile } from './importer'
import {
  buildProjectSummary,
  computeFileRev,
  deleteNovelProject,
  initNovelProject,
  listProjectAssets,
  readProjectFile,
  saveProjectFile,
  scanWorkspaceProjects,
  assertInsideDir
} from './project-scanner'
import { CoWriteStore } from './store'

export const WORKBENCH_APP_URI = 'ui://inknexus/workbench.html'
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app'

const APP_ONLY_META = {
  ui: { visibility: ['app'] as const }
}

const WORKBENCH_PANE_META = {
  ui: { resourceUri: WORKBENCH_APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [{ type: 'aux_pane', title: '墨枢共创台' }]
  }
}

export interface ServerRuntimeOptions {
  dataDir: string
  defaultWorkspaceRoot: string
  appHtmlPath: string
}

function resolveDefaultAppHtmlPath(): string {
  const envOverride = process.env.INKNEXUS_COWRITE_APP_HTML?.trim()
  if (envOverride && fs.existsSync(envOverride)) return envOverride
  const currentDir = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.join(currentDir, 'app.html'),
    path.resolve(currentDir, '../../build/ui/index.html'),
    path.resolve(currentDir, '../dist/app.html')
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  return candidates[0]
}

function isInsidePluginInstallDir(dirPath: string): boolean {
  const norm = path.resolve(dirPath).replace(/\\/g, '/').toLowerCase()
  return norm.includes('/.gemini/config/plugins/') || norm.includes('/.gemini/antigravity/')
}

function fileUriToPath(uri: string): string | null {
  try {
    if (!uri.startsWith('file://')) return null
    return fileURLToPath(uri)
  } catch {
    return null
  }
}

function resolveDefaultWorkspaceRoot(): string {
  const fromEnv = process.env.INKNEXUS_COWRITE_WORKSPACE?.trim()
  if (fromEnv && fs.existsSync(fromEnv)) return path.resolve(fromEnv)
  const cwd = process.cwd()
  if (cwd && fs.existsSync(cwd) && !isInsidePluginInstallDir(cwd)) {
    return path.resolve(cwd)
  }
  const docsInk = path.join(os.homedir(), 'Documents', 'InkNexus')
  fs.mkdirSync(docsInk, { recursive: true })
  return docsInk
}

function buildWorkbenchPayload(
  store: CoWriteStore,
  defaultWorkspaceRoot: string,
  opts?: {
    workspaceRoot?: string
    projectRoot?: string | null
    relPath?: string
    notice?: string
  }
): WorkbenchPayload {
  let state = store.getState(defaultWorkspaceRoot)
  if (opts?.workspaceRoot && fs.existsSync(opts.workspaceRoot)) {
    state = store.updateState({ workspaceRoot: path.resolve(opts.workspaceRoot) }, defaultWorkspaceRoot)
  }

  const workspaceRoot = state.workspaceRoot
  const projects = scanWorkspaceProjects(workspaceRoot, store)

  // Default to a clean blank home state unless a specific projectRoot was explicitly requested.
  // This prevents a brand-new conversation from automatically carrying over a previous chat's novel.
  const explicitProjectRoot = typeof opts?.projectRoot === 'string' && opts.projectRoot.trim()
    ? opts.projectRoot.trim()
    : null

  let activeProject =
    (explicitProjectRoot
      ? projects.find((p) => p.rootPath.toLowerCase() === path.resolve(explicitProjectRoot).toLowerCase())
      : undefined) ??
    (explicitProjectRoot && fs.existsSync(explicitProjectRoot)
      ? buildProjectSummary(explicitProjectRoot, store, workspaceRoot)
      : undefined) ??
    null

  if (activeProject && !projects.some((p) => p.id === activeProject!.id)) {
    projects.unshift(activeProject)
  }

  const assets = activeProject ? listProjectAssets(activeProject.rootPath, store) : []
  const targetRelPath =
    opts?.relPath?.replace(/\\/g, '/') ??
    (activeProject ? store.getLastOpenedFile(activeProject.rootPath, workspaceRoot) : undefined) ??
    assets.find((a) => a.category === 'prose')?.relPath ??
    assets.find((a) => a.relPath === '00_创作档案.md')?.relPath ??
    assets[0]?.relPath

  let activeFile: WorkbenchPayload['activeFile'] = null
  if (activeProject && targetRelPath) {
    try {
      activeFile = readProjectFile(activeProject.rootPath, targetRelPath, store)
      store.rememberOpenedFile(activeProject.rootPath, activeFile.relPath, workspaceRoot)
    } catch {
      if (assets[0]) {
        activeFile = readProjectFile(activeProject.rootPath, assets[0].relPath, store)
      }
    }
  } else if (activeProject) {
    store.updateState({ lastProjectRoot: activeProject.rootPath }, workspaceRoot)
  }

  return {
    workspaceRoot,
    projects,
    activeProject,
    assets,
    activeFile,
    annotations: activeProject ? store.listAnnotations(activeProject.rootPath) : [],
    reviews: activeProject ? store.listReviews(activeProject.rootPath) : [],
    styles: store.listStyles(),
    stageState: activeProject ? store.getStageState(activeProject.rootPath) : null,
    recentAuthorEdits: activeProject ? store.listAuthorEdits(activeProject.rootPath) : [],
    notice: opts?.notice
  }
}

export function createCoWriteServer(options: ServerRuntimeOptions): {
  server: McpServer
  store: CoWriteStore
} {
  const store = new CoWriteStore(options.dataDir)
  let detectedHostWorkspace: string | null = null
  let hostRootsChecked = false

  const server = new McpServer(
    {
      name: 'inknexus-cowrite-workbench',
      version: '0.1.0'
    },
    {
      capabilities: {
        tools: {},
        resources: {}
      }
    }
  )

  async function resolveEffectiveWorkspaceRoot(explicit?: string): Promise<string> {
    if (explicit && fs.existsSync(explicit)) {
      const resolved = path.resolve(explicit)
      store.updateState({ workspaceRoot: resolved }, options.defaultWorkspaceRoot)
      return resolved
    }
    if (!hostRootsChecked && !detectedHostWorkspace) {
      hostRootsChecked = true
      try {
        const clientCaps = server.server.getClientCapabilities()
        if (clientCaps?.roots) {
          const res = await server.server.listRoots()
          const firstPath = res?.roots?.map((r) => fileUriToPath(r.uri)).find((p) => p && fs.existsSync(p))
          if (firstPath && !isInsidePluginInstallDir(firstPath)) {
            detectedHostWorkspace = path.resolve(firstPath)
          }
        }
      } catch {
        // host may not expose roots/list; fall back gracefully
      }
    }
    const saved = store.getState(detectedHostWorkspace || options.defaultWorkspaceRoot).workspaceRoot
    if (isInsidePluginInstallDir(saved)) {
      const clean = detectedHostWorkspace || options.defaultWorkspaceRoot
      store.updateState({ workspaceRoot: clean }, clean)
      return clean
    }
    return saved
  }

  // ---- UI Resource (single-file MCP App HTML) ----
  server.registerResource(
    '墨枢共创台侧边栏',
    WORKBENCH_APP_URI,
    {
      title: '墨枢共创台',
      description: '人机共创小说侧边栏工作台（资产树、富文本编辑、划词批注、审稿转批注、个人文风库、纯 Node Word 导出）',
      mimeType: MCP_APP_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false
        }
      }
    },
    async () => {
      const htmlPath = process.env.INKNEXUS_COWRITE_APP_HTML?.trim() || options.appHtmlPath
      const html = fs.existsSync(htmlPath)
        ? fs.readFileSync(htmlPath, 'utf8')
        : '<!doctype html><html lang="zh-CN"><body><p>墨枢共创台界面尚未构建，请运行 npm run build。</p></body></html>'
      return {
        contents: [
          {
            uri: WORKBENCH_APP_URI,
            mimeType: MCP_APP_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false
              }
            }
          }
        ]
      }
    }
  )

  // ====================================================================
  // MODEL-VISIBLE TOOLS (Compact 6-tool surface for lightweight context)
  // ====================================================================

  server.registerTool(
    'open_workbench',
    {
      title: '墨枢共创台',
      description:
        '【仅在用户明确点名「启动墨枢小说工作台」激活墨枢共创台后调用】打开或刷新 AGY 右侧栏「墨枢共创台」。新建作品、更新设定/细纲/正文或保存审稿报告后定位到对应文件。全部参数可选。',
      inputSchema: z.object({
        workspaceRoot: z.string().optional().describe('工作区根目录路径（可选，默认使用当前或上次目录）'),
        projectRoot: z.string().optional().describe('要打开的作品根目录路径（可选）'),
        relPath: z.string().optional().describe('要聚焦打开的相对文件路径，如 正文/第001章_栈桥.md（可选）'),
        stage: z
          .enum(['spark', 'world', 'outline', 'style', 'prose', 'review'])
          .optional()
          .describe('同步更新进度条阶段（可选）'),
        notice: z.string().optional().describe('显示在侧边栏顶部的简短编辑部提示（可选）')
      }),
      _meta: WORKBENCH_PANE_META
    },
    async (args) => {
      if (args.projectRoot && args.stage) {
        store.setStageState(args.projectRoot, { stage: args.stage, note: args.notice })
      }
      const ws = await resolveEffectiveWorkspaceRoot(args.workspaceRoot)
      const payload = buildWorkbenchPayload(store, ws, { ...args, workspaceRoot: ws })
      // Keep model-visible structured payload compact (omit full file body if huge; UI fetches via app_read_file)
      const lightActiveFile = payload.activeFile
        ? {
            ...payload.activeFile,
            content: payload.activeFile.content.length > 60_000 ? '' : payload.activeFile.content,
            truncated: payload.activeFile.content.length > 60_000
          }
        : null

      const summaryLine = payload.activeProject
        ? `已在右侧栏打开《${payload.activeProject.title}》${lightActiveFile ? ` · ${lightActiveFile.relPath}（约 ${lightActiveFile.wordCount} 字）` : ''}。`
        : `已在右侧栏打开墨枢共创台（当前目录 ${payload.workspaceRoot}，共发现 ${payload.projects.length} 部作品）。`

      return {
        content: [{ type: 'text', text: summaryLine }],
        structuredContent: {
          ...payload,
          activeFile: lightActiveFile
        } as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'init_or_get_project',
    {
      title: '查找或创建小说作品',
      description:
        '【仅在用户明确点名「启动墨枢小说工作台」激活墨枢共创台后调用】扫描工作区现有作品（兼容新目录与旧 InkNexus 各类作品目录），或为新点子初始化精简五文件小说工程并返回路径。',
      inputSchema: z.object({
        workspaceRoot: z.string().optional().describe('工作区路径（默认当前工作区）'),
        title: z.string().optional().describe('作品名；提供后会查找同名作品，不存在则新建'),
        projectRoot: z.string().optional().describe('已知作品绝对路径（直接加载）'),
        premise: z.string().optional().describe('初始点子或主题摘要（仅新建时写入档案）'),
        protagonistGender: z.string().optional().describe('已确认的主角性别，如男/女/双主角（可选）'),
        protagonistName: z.string().optional().describe('已确认的主角姓名（可选）'),
        pacingMode: z.string().optional().describe('节奏档位说明，如网文快节奏/精品中长篇'),
        totalWordCount: z.string().optional().describe('预计总字数范围，如 2–3 万字 或 10 万字以上'),
        plannedChapters: z.string().optional().describe('预计章节数，如 8–10 章'),
        targetChapterWords: z.number().int().positive().optional().describe('单章目标字数，默认 3000')
      })
    },
    async (args) => {
      const ws = await resolveEffectiveWorkspaceRoot(args.workspaceRoot)

      if (args.projectRoot && fs.existsSync(args.projectRoot)) {
        const summary = buildProjectSummary(args.projectRoot, store, ws)
        const assets = listProjectAssets(summary.rootPath, store)
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ action: 'loaded', project: summary, assetCount: assets.length }, null, 2)
            }
          ]
        }
      }

      const existing = scanWorkspaceProjects(ws, store)
      if (args.title) {
        const matched = existing.find((p) => p.title.toLowerCase() === args.title!.trim().toLowerCase())
        if (matched) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ action: 'found', project: matched }, null, 2)
              }
            ]
          }
        }
        const created = initNovelProject({
          workspaceRoot: ws,
          title: args.title,
          premise: args.premise,
          protagonistGender: args.protagonistGender,
          protagonistName: args.protagonistName,
          pacingMode: args.pacingMode,
          totalWordCount: args.totalWordCount,
          plannedChapters: args.plannedChapters,
          targetChapterWords: args.targetChapterWords,
          store
        })
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ action: 'created', ...created }, null, 2)
            }
          ]
        }
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                workspaceRoot: ws,
                projectCount: existing.length,
                projects: existing.slice(0, 20).map((p) => ({
                  title: p.title,
                  rootPath: p.rootPath,
                  stage: p.stage,
                  chapterCount: p.chapterCount,
                  wordCount: p.wordCount
                }))
              },
              null,
              2
            )
          }
        ]
      }
    }
  )

  server.registerTool(
    'get_writer_context',
    {
      title: '读取写手共创上下文',
      description:
        '【仅在用户明确点名「启动墨枢小说工作台」激活墨枢共创台后调用】派发写作、修改或审稿前获取当前阶段、已锁定正典文件、写手近期手改 Diff、未解决批注与个人文风库摘要。',
      inputSchema: z.object({
        projectRoot: z.string().describe('作品根目录绝对路径'),
        relPath: z.string().optional().describe('目标文件相对路径（可选，用于筛选该文件相关批注与手改）')
      })
    },
    async (args) => {
      const summary = buildProjectSummary(args.projectRoot, store, options.defaultWorkspaceRoot)
      const canonLocks = store.listCanonLocks(args.projectRoot)
      const authorEdits = store.listAuthorEdits(args.projectRoot, args.relPath).slice(0, 6)
      const openAnnotations = store
        .listAnnotations(args.projectRoot, args.relPath)
        .filter((a) => a.status === 'open')
      const customStyles = store.listStyles().filter((s) => !s.builtin)

      const result = {
        project: {
          title: summary.title,
          rootPath: summary.rootPath,
          stage: summary.stage,
          chapterCount: summary.chapterCount,
          wordCount: summary.wordCount
        },
        canonLocks,
        recentAuthorManualEdits: authorEdits.map((e) => ({
          filePath: e.filePath,
          time: new Date(e.timestamp).toISOString(),
          summary: e.summary
        })),
        openAnnotations: openAnnotations.map((a) => ({
          id: a.id,
          filePath: a.filePath,
          source: a.source,
          severity: a.severity,
          quote: a.quote,
          body: a.body,
          suggestion: a.suggestion
        })),
        personalStyleCount: customStyles.length,
        personalStyles: customStyles.map((s) => ({ id: s.id, name: s.name, tagline: s.tagline }))
      }

      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
      }
    }
  )

  server.registerTool(
    'save_review_report',
    {
      title: '保存独立编辑审稿报告',
      description:
        '【仅在用户明确点名「启动墨枢小说工作台」激活墨枢共创台后调用】把独立审稿编辑（ink-editor-reviewer）输出的结构化审稿 JSON 存入右侧栏，并可选自动转为编辑器高亮批注。',
      inputSchema: z.object({
        projectRoot: z.string().describe('作品根目录绝对路径'),
        status: z.enum(['PASS', 'REVISE']).describe('审稿结论'),
        filesReviewed: z.array(z.string()).describe('本次审阅的相对文件路径列表'),
        wordCount: z.number().int().nonnegative().describe('审阅净字数'),
        dimensions: z.record(z.string(), z.enum(['PASS', 'REVISE'])).describe('六维审稿结论'),
        summary: z.string().describe('面向写手的简洁人话总评'),
        issues: z
          .array(
            z.object({
              severity: z.enum(['S0', 'S1', 'S2']),
              dimension: z.string(),
              file: z.string(),
              quote: z.string(),
              issue: z.string(),
              suggestion: z.string()
            })
          )
          .describe('结构化问题清单，quote 须精确匹配原文'),
        autoConvertToAnnotations: z
          .boolean()
          .optional()
          .default(true)
          .describe('是否自动将审稿问题映射为右侧栏编辑器行内「AI 审稿批注」（默认 true）')
      })
    },
    async (args) => {
      const report = store.saveReviewReport(args.projectRoot, {
        status: args.status,
        filesReviewed: args.filesReviewed,
        wordCount: args.wordCount,
        dimensions: args.dimensions,
        summary: args.summary,
        issues: args.issues
      })
      store.setStageState(args.projectRoot, {
        stage: 'review',
        activeRole: '独立审稿编辑',
        note: `盲审完成（${args.status}，共 ${report.issues.length} 条建议）`
      })

      let convertedCount = 0
      if (args.autoConvertToAnnotations !== false && report.issues.length > 0) {
        const conv = store.convertReviewIssuesToAnnotations(args.projectRoot, report.id)
        convertedCount = conv.convertedCount
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                ok: true,
                reviewId: report.id,
                status: report.status,
                issueCount: report.issues.length,
                convertedAnnotations: convertedCount
              },
              null,
              2
            )
          }
        ]
      }
    }
  )

  server.registerTool(
    'manage_style_library',
    {
      title: '管理内置与个人文风库',
      description:
        '【仅在用户明确点名「启动墨枢小说工作台」激活墨枢共创台后调用】列出内置 8 大文风与本机个人文风、查看详情，或将自定义文风永久记忆到本机个人文风库。',
      inputSchema: z.object({
        action: z.enum(['list', 'get', 'save', 'delete']),
        styleId: z.string().optional(),
        styleCard: z
          .object({
            id: z.string().optional(),
            name: z.string(),
            tagline: z.string(),
            suitableFor: z.string(),
            perspective: z.string(),
            rhythm: z.string(),
            sensory: z.string(),
            dialogue: z.string(),
            sampleExcerpt: z.string(),
            notes: z.string().optional()
          })
          .optional()
      })
    },
    async (args) => {
      if (args.action === 'list') {
        const list = store.listStyles().map((s) => ({
          id: s.id,
          name: s.name,
          builtin: s.builtin,
          tagline: s.tagline,
          suitableFor: s.suitableFor
        }))
        return { content: [{ type: 'text', text: JSON.stringify(list, null, 2) }] }
      }
      if (args.action === 'get') {
        const card = args.styleId ? store.getStyle(args.styleId) : null
        return {
          content: [{ type: 'text', text: card ? JSON.stringify(card, null, 2) : '{"error":"未找到指定文风"}' }]
        }
      }
      if (args.action === 'save') {
        if (!args.styleCard) {
          return { isError: true, content: [{ type: 'text', text: '保存文风时必须提供 styleCard 对象' }] }
        }
        const saved = store.saveCustomStyle(args.styleCard)
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ ok: true, message: `已将文风「${saved.name}」记住到本机个人文风库`, style: saved }, null, 2)
            }
          ]
        }
      }
      if (args.action === 'delete') {
        const ok = args.styleId ? store.deleteCustomStyle(args.styleId) : false
        return { content: [{ type: 'text', text: JSON.stringify({ ok }) }] }
      }
      return { isError: true, content: [{ type: 'text', text: '未知 action' }] }
    }
  )

  server.registerTool(
    'update_stage_status',
    {
      title: '更新共创阶段进度',
      description: '【仅在用户明确点名「启动墨枢小说工作台」激活墨枢共创台后调用】更新右侧栏顶部六阶段进度条与当前协作提示。',
      inputSchema: z.object({
        projectRoot: z.string(),
        stage: z.enum(['spark', 'world', 'outline', 'style', 'prose', 'review']),
        activeRole: z.string().optional(),
        note: z.string().optional()
      })
    },
    async (args) => {
      const updated = store.setStageState(args.projectRoot, {
        stage: args.stage as WorkflowStage,
        activeRole: args.activeRole,
        note: args.note
      })
      return { content: [{ type: 'text', text: JSON.stringify(updated) }] }
    }
  )

  // ====================================================================
  // APP-ONLY TOOLS (Hidden from model; zero context bloat; bypass 1 MiB cap)
  // ====================================================================

  server.registerTool(
    'app_get_state',
    {
      description: '侧边栏拉取当前工作台状态（不传 projectRoot 时返回空白起始页与作品列表）',
      inputSchema: z.object({
        workspaceRoot: z.string().optional(),
        projectRoot: z.string().nullable().optional(),
        relPath: z.string().optional()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      const ws = await resolveEffectiveWorkspaceRoot(args.workspaceRoot)
      const payload = buildWorkbenchPayload(store, ws, {
        workspaceRoot: ws,
        projectRoot: args.projectRoot ?? null,
        relPath: args.relPath
      })
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: payload as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_browse_directory',
    {
      description: '浏览本机目录索引以可视化选择小说工作目录',
      inputSchema: z.object({
        dirPath: z.string().optional()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      const ws = await resolveEffectiveWorkspaceRoot()
      const result = browseDirectory(args.dirPath, ws)
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: result as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_pick_directory_native',
    {
      description: '调用操作系统原生文件夹选择框选择工作目录',
      inputSchema: z.object({
        initialDir: z.string().optional()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      const ws = await resolveEffectiveWorkspaceRoot()
      const res = await pickDirectoryNative(args.initialDir || ws)
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: res as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_set_workspace',
    {
      description: '切换作品扫描根目录（返回新目录的作品列表，并停留在空白起始页供选择）',
      inputSchema: z.object({ workspaceRoot: z.string() }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      const resolved = path.resolve(args.workspaceRoot.trim())
      if (!fs.existsSync(resolved)) {
        return { isError: true, content: [{ type: 'text', text: `目录不存在：${resolved}` }] }
      }
      const payload = buildWorkbenchPayload(store, resolved, {
        workspaceRoot: resolved,
        projectRoot: null
      })
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: payload as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_create_project',
    {
      description: '从侧边栏新建作品工程',
      inputSchema: z.object({
        title: z.string(),
        premise: z.string().optional(),
        targetChapterWords: z.number().int().positive().optional()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      const ws = await resolveEffectiveWorkspaceRoot()
      const created = initNovelProject({
        workspaceRoot: ws,
        title: args.title,
        premise: args.premise,
        targetChapterWords: args.targetChapterWords,
        store
      })
      const payload = buildWorkbenchPayload(store, ws, {
        workspaceRoot: ws,
        projectRoot: created.summary.rootPath,
        relPath: created.entryRelPath,
        notice: `已创建新作品《${created.summary.title}》`
      })
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: payload as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_read_file',
    {
      description: '读取指定文件的完整内容与批注',
      inputSchema: z.object({
        projectRoot: z.string(),
        relPath: z.string()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      const file = readProjectFile(args.projectRoot, args.relPath, store)
      store.rememberOpenedFile(args.projectRoot, file.relPath, options.defaultWorkspaceRoot)
      const snapshots = store.listSnapshots(args.projectRoot, file.relPath)
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          file,
          snapshots
        } as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_save_file',
    {
      description: '保存写手在侧边栏编辑器修改的文档，自动记录手改 Diff 与快照',
      inputSchema: z.object({
        projectRoot: z.string(),
        relPath: z.string(),
        content: z.string(),
        createSnapshot: z.boolean().optional()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      const saved = saveProjectFile({
        projectRoot: args.projectRoot,
        relPath: args.relPath,
        content: args.content,
        source: 'author',
        createSnapshot: args.createSnapshot,
        store
      })
      const recentAuthorEdits = store.listAuthorEdits(args.projectRoot)
      const assets = listProjectAssets(args.projectRoot, store)
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          saved,
          recentAuthorEdits,
          assets
        } as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_create_file',
    {
      description: '在作品内新建章节/细纲/设定文档',
      inputSchema: z.object({
        projectRoot: z.string(),
        relPath: z.string(),
        initialContent: z.string().optional()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      const norm = args.relPath.replace(/\\/g, '/').replace(/^\/+/, '')
      const finalRel = /\.(md|txt)$/i.test(norm) ? norm : `${norm}.md`
      const abs = assertInsideDir(args.projectRoot, finalRel)
      if (!fs.existsSync(abs)) {
        fs.mkdirSync(path.dirname(abs), { recursive: true })
        const title = path.basename(finalRel).replace(/\.(md|txt)$/i, '')
        fs.writeFileSync(abs, args.initialContent ?? `# ${title}\n\n`, 'utf8')
      }
      const payload = buildWorkbenchPayload(store, options.defaultWorkspaceRoot, {
        projectRoot: args.projectRoot,
        relPath: finalRel
      })
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: payload as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_check_updates',
    {
      description: '轻量轮询工作区作品列表及当前文件是否被后台更新或删除',
      inputSchema: z.object({
        workspaceRoot: z.string().optional(),
        projectRoot: z.string().nullable().optional(),
        relPath: z.string().optional(),
        knownRev: z.string().optional()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      const ws = await resolveEffectiveWorkspaceRoot(args.workspaceRoot)
      const projects = scanWorkspaceProjects(ws, store)

      if (!args.projectRoot) {
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: {
            projects,
            projectDeleted: false,
            fileChanged: false,
            latestRev: ''
          } as unknown as Record<string, unknown>
        }
      }

      if (!fs.existsSync(args.projectRoot)) {
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: {
            projects,
            projectDeleted: true,
            fileChanged: false,
            latestRev: ''
          } as unknown as Record<string, unknown>
        }
      }

      let fileChanged = false
      let latestRev = args.knownRev || ''
      let latestContent: string | undefined

      if (args.relPath) {
        const abs = assertInsideDir(args.projectRoot, args.relPath)
        if (fs.existsSync(abs)) {
          const { rev } = computeFileRev(abs)
          latestRev = rev
          if (args.knownRev && rev !== args.knownRev) {
            fileChanged = true
            latestContent = fs.readFileSync(abs, 'utf8')
          }
        }
      }

      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          projects,
          projectDeleted: false,
          fileChanged,
          latestRev,
          latestContent,
          assets: listProjectAssets(args.projectRoot, store),
          reviews: store.listReviews(args.projectRoot),
          annotations: store.listAnnotations(args.projectRoot),
          stageState: store.getStageState(args.projectRoot)
        } as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_toggle_canon_lock',
    {
      description: '切换文件的正典只读锁定状态',
      inputSchema: z.object({
        projectRoot: z.string(),
        relPath: z.string(),
        locked: z.boolean()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      const locks = store.setCanonLock(args.projectRoot, args.relPath, args.locked)
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          locks,
          assets: listProjectAssets(args.projectRoot, store)
        } as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_snapshots',
    {
      description: '列出或恢复文件历史快照',
      inputSchema: z.object({
        action: z.enum(['list', 'restore']),
        projectRoot: z.string(),
        relPath: z.string(),
        snapshotId: z.string().optional()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      if (args.action === 'restore' && args.snapshotId) {
        const snapContent = store.readSnapshotContent(args.projectRoot, args.relPath, args.snapshotId)
        if (snapContent === null) {
          return { isError: true, content: [{ type: 'text', text: '未找到对应历史快照' }] }
        }
        saveProjectFile({
          projectRoot: args.projectRoot,
          relPath: args.relPath,
          content: snapContent,
          source: 'restore',
          createSnapshot: true,
          store
        })
      }
      const file = readProjectFile(args.projectRoot, args.relPath, store)
      const snapshots = store.listSnapshots(args.projectRoot, args.relPath)
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { file, snapshots } as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_annotations',
    {
      description: '增删改查行内批注（作者批注与独立审稿批注）',
      inputSchema: z.object({
        action: z.enum(['upsert', 'status', 'reply', 'delete']),
        projectRoot: z.string(),
        id: z.string().optional(),
        filePath: z.string().optional(),
        quote: z.string().optional(),
        category: z.enum(['style', 'logic', 'plot', 'memo', 'review']).optional(),
        body: z.string().optional(),
        suggestion: z.string().optional(),
        status: z.enum(['open', 'resolved', 'dismissed']).optional(),
        author: z.string().optional()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      let annotations = store.listAnnotations(args.projectRoot)
      if (args.action === 'upsert' && args.filePath && args.body) {
        annotations = store.upsertAnnotation(args.projectRoot, {
          id: args.id,
          filePath: args.filePath,
          quote: args.quote || '整篇批注',
          category: args.category || 'style',
          source: 'author',
          body: args.body,
          suggestion: args.suggestion
        })
      } else if (args.action === 'status' && args.id && args.status) {
        annotations = store.updateAnnotationStatus(args.projectRoot, args.id, args.status)
      } else if (args.action === 'reply' && args.id && args.body) {
        annotations = store.addAnnotationReply(args.projectRoot, args.id, args.author || '作者', args.body)
      } else if (args.action === 'delete' && args.id) {
        annotations = store.deleteAnnotation(args.projectRoot, args.id)
      }
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { annotations } as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_review_action',
    {
      description: '将审稿问题一键转为行内批注，或驳回某条审稿建议',
      inputSchema: z.object({
        action: z.enum(['convert', 'dismiss']),
        projectRoot: z.string(),
        reviewId: z.string(),
        issueIds: z.array(z.string()).optional(),
        issueId: z.string().optional()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      if (args.action === 'convert') {
        const res = store.convertReviewIssuesToAnnotations(args.projectRoot, args.reviewId, args.issueIds)
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: res as unknown as Record<string, unknown>
        }
      }
      const reviews = args.issueId
        ? store.dismissReviewIssue(args.projectRoot, args.reviewId, args.issueId)
        : store.listReviews(args.projectRoot)
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          reviews,
          annotations: store.listAnnotations(args.projectRoot)
        } as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_styles',
    {
      description: '侧边栏管理内置与本机个人文风库',
      inputSchema: z.object({
        action: z.enum(['list', 'save', 'delete']),
        styleId: z.string().optional(),
        styleCard: z
          .object({
            id: z.string().optional(),
            name: z.string(),
            tagline: z.string(),
            suitableFor: z.string(),
            perspective: z.string(),
            rhythm: z.string(),
            sensory: z.string(),
            dialogue: z.string(),
            sampleExcerpt: z.string(),
            notes: z.string().optional()
          })
          .optional()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      if (args.action === 'save' && args.styleCard) {
        store.saveCustomStyle(args.styleCard)
      } else if (args.action === 'delete' && args.styleId) {
        store.deleteCustomStyle(args.styleId)
      }
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { styles: store.listStyles() } as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_delete_project',
    {
      description: '安全删除小说作品（默认移入系统回收站并清理插件缓存）',
      inputSchema: z.object({
        workspaceRoot: z.string().optional(),
        projectRoot: z.string(),
        mode: z.enum(['trash', 'permanent']).optional().default('trash')
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      const ws = await resolveEffectiveWorkspaceRoot(args.workspaceRoot)
      const resolvedTarget = path.resolve(args.projectRoot)
      const deleted = await deleteNovelProject({
        projectRoot: resolvedTarget,
        workspaceRoot: ws,
        mode: args.mode ?? 'trash',
        store
      })

      // Give Windows Recycle Bin a brief settle window if NTFS still lists the entry
      for (let i = 0; i < 6 && fs.existsSync(resolvedTarget); i++) {
        await new Promise((r) => setTimeout(r, 80))
      }

      const payload = buildWorkbenchPayload(store, ws, {
        workspaceRoot: ws,
        projectRoot: null,
        notice: deleted.message
      })
      const targetLower = resolvedTarget.toLowerCase()
      payload.projects = payload.projects.filter(
        (p) => path.resolve(p.rootPath).toLowerCase() !== targetLower
      )

      return {
        content: [{ type: 'text', text: deleted.message }],
        structuredContent: {
          ...payload,
          deleted
        } as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_export',
    {
      description: '导出纯净 Word (.docx)、PDF (.pdf) 或 TXT (.txt) 至作品 交付/ 目录（支持整书或目录内单文件）',
      inputSchema: z.object({
        projectRoot: z.string(),
        title: z.string(),
        relPaths: z.array(z.string()).optional(),
        format: z.enum(['docx', 'txt', 'pdf']),
        scopeLabel: z.string().optional(),
        singleFileMode: z.boolean().optional()
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      let targetPaths = args.relPaths && args.relPaths.length > 0 ? args.relPaths : []
      let scopeLabel = args.scopeLabel
      if (targetPaths.length === 0) {
        const assets = listProjectAssets(args.projectRoot, store)
        const prose = assets.filter((a) => a.category === 'prose')
        if (prose.length > 0) {
          targetPaths = prose.map((a) => a.relPath)
          scopeLabel = scopeLabel || '全部正文'
        } else {
          targetPaths = assets.map((a) => a.relPath)
          scopeLabel = scopeLabel || '全部文档'
        }
      }
      const result = await exportProjectFiles({
        projectRoot: args.projectRoot,
        title: args.title,
        relPaths: targetPaths,
        format: args.format,
        scopeLabel,
        singleFileMode: args.singleFileMode
      })
      return {
        content: [{ type: 'text', text: result.message }],
        structuredContent: result as unknown as Record<string, unknown>
      }
    }
  )

  server.registerTool(
    'app_import',
    {
      description: '导入 .docx / .txt / .md 已有草稿或文风样稿',
      inputSchema: z.object({
        projectRoot: z.string(),
        fileName: z.string(),
        contentBase64: z.string(),
        role: z.enum(['prose', 'outline', 'world', 'style-sample'])
      }),
      _meta: APP_ONLY_META
    },
    async (args) => {
      const result = await importManuscriptFile(args)
      const assets = listProjectAssets(args.projectRoot, store)
      return {
        content: [{ type: 'text', text: result.message }],
        structuredContent: {
          ...result,
          assets
        } as unknown as Record<string, unknown>
      }
    }
  )

  return { server, store }
}

function parseCliArgs(argv: string[]): ServerRuntimeOptions {
  let dataDir = path.join(os.homedir(), '.gemini', 'config', 'plugin-data', 'inknexus-cowrite')
  let defaultWorkspaceRoot = resolveDefaultWorkspaceRoot()
  let appHtmlPath = resolveDefaultAppHtmlPath()

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[++i]
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = arg.slice('--data-dir='.length)
    } else if (arg === '--workspace' && argv[i + 1]) {
      defaultWorkspaceRoot = argv[++i]
    } else if (arg.startsWith('--workspace=')) {
      defaultWorkspaceRoot = arg.slice('--workspace='.length)
    } else if (arg === '--app-html' && argv[i + 1]) {
      appHtmlPath = argv[++i]
    } else if (arg.startsWith('--app-html=')) {
      appHtmlPath = arg.slice('--app-html='.length)
    }
  }

  return { dataDir, defaultWorkspaceRoot, appHtmlPath }
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2))
  const { server } = createCoWriteServer(opts)
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

const resolvedArgv = process.argv[1] ? path.resolve(process.argv[1]) : ''
const resolvedMeta = path.resolve(fileURLToPath(import.meta.url))
const isMainEntry =
  Boolean(resolvedArgv) &&
  (process.platform === 'win32'
    ? resolvedArgv.toLowerCase() === resolvedMeta.toLowerCase()
    : resolvedArgv === resolvedMeta)

if (isMainEntry) {
  main().catch((err) => {
    console.error('[inknexus-cowrite] MCP server failed to start:', err)
    process.exit(1)
  })
}

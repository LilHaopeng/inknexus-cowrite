import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables
} from '@modelcontextprotocol/ext-apps'
import { z } from 'zod'
import { WORKFLOW_STAGES, type AnnotationItem, type ProjectSummary, type WorkbenchPayload } from '../shared/types'

export interface HostBridgeCapabilities {
  canSendMessage: boolean
  canUpdateContext: boolean
  canCallTools: boolean
}

type ToolResultListener = (payload: Partial<WorkbenchPayload>) => void

const MAX_CONCURRENT_TOOL_CALLS = 3

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // iframe clipboard permission may fall back to execCommand
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.left = '-9999px'
    ta.style.top = '0'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

class McpWorkbenchBridge {
  private app: App | null = null
  private connected = false
  private connecting: Promise<void> | null = null
  private listeners = new Set<ToolResultListener>()
  private inFlight = 0
  private queue: Array<() => void> = []

  async connect(onPayload: ToolResultListener): Promise<HostBridgeCapabilities> {
    this.listeners.add(onPayload)
    if (this.connected && this.app) {
      return this.getCapabilities()
    }
    if (!this.connecting) {
      this.connecting = this.doConnect()
    }
    await this.connecting
    return this.getCapabilities()
  }

  private async doConnect(): Promise<void> {
    const app = new App({ name: '墨枢共创台', version: '0.1.0' }, {})
    this.app = app

    // Register handlers BEFORE connecting so no initial tool result is missed
    app.ontoolresult = (result) => {
      const structured = (result as { structuredContent?: Partial<WorkbenchPayload> })?.structuredContent
      if (structured && typeof structured === 'object') {
        for (const fn of this.listeners) fn(structured)
      }
    }

    app.onhostcontextchanged = (ctx) => {
      if (ctx?.theme) applyDocumentTheme(ctx.theme)
      if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
    }

    await app.connect()
    this.connected = true

    const ctx = app.getHostContext()
    if (ctx?.theme) applyDocumentTheme(ctx.theme)
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  }

  getCapabilities(): HostBridgeCapabilities {
    const caps = this.app?.getHostCapabilities() as Record<string, unknown> | undefined
    return {
      canSendMessage: Boolean(caps?.message),
      canUpdateContext: Boolean(caps?.updateModelContext),
      canCallTools: Boolean(caps?.serverTools ?? this.connected)
    }
  }

  private async acquireSlot(): Promise<void> {
    if (this.inFlight < MAX_CONCURRENT_TOOL_CALLS) {
      this.inFlight++
      return
    }
    await new Promise<void>((resolve) => {
      this.queue.push(() => {
        this.inFlight++
        resolve()
      })
    })
  }

  private releaseSlot(): void {
    this.inFlight = Math.max(0, this.inFlight - 1)
    const next = this.queue.shift()
    if (next) next()
  }

  async callTool<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown>
  ): Promise<T> {
    if (!this.app || !this.connected) {
      throw new Error('侧边栏尚未连接到墨枢服务')
    }
    await this.acquireSlot()
    try {
      const res = (await this.app.callServerTool({ name, arguments: args })) as {
        isError?: boolean
        content?: Array<{ type: string; text?: string }>
        structuredContent?: T
      }
      if (res?.isError) {
        const msg = res.content?.map((c) => c.text).filter(Boolean).join(' ') || `工具 ${name} 执行失败`
        throw new Error(msg)
      }
      if (res?.structuredContent !== undefined) {
        return res.structuredContent
      }
      const rawText = res?.content?.find((c) => c.type === 'text')?.text
      if (rawText) {
        try {
          return JSON.parse(rawText) as T
        } catch {
          return { text: rawText } as unknown as T
        }
      }
      return {} as T
    } finally {
      this.releaseSlot()
    }
  }

  async sendMessage(text: string): Promise<boolean> {
    if (!this.app || !this.connected) return false
    const caps = this.getCapabilities()
    if (!caps.canSendMessage) return false
    await this.app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }]
    })
    return true
  }

  async attachContext(label: string, text: string): Promise<boolean> {
    if (!this.app || !this.connected) return false
    const caps = this.getCapabilities()
    if (!caps.canUpdateContext) return false
    await this.app.updateModelContext({
      content: [{ type: 'text', text: `[墨枢共创台 · ${label}]\n${text}` }]
    })
    return true
  }

  async clearContext(): Promise<boolean> {
    if (!this.app || !this.connected) return false
    const caps = this.getCapabilities()
    if (!caps.canUpdateContext) return false
    await this.app.updateModelContext({ content: [] })
    return true
  }

  async syncSelectedProjectContext(
    project: ProjectSummary,
    activeRelPath?: string | null
  ): Promise<boolean> {
    const stageLabel =
      WORKFLOW_STAGES.find((s) => s.id === project.stage)?.label || project.stage
    const lines = [
      `书名：《${project.title}》`,
      `项目根目录：${project.rootPath}`,
      `当前阶段：${stageLabel}（正文 ${project.chapterCount} 章，约 ${project.wordCount} 字）`,
      ...(activeRelPath ? [`右侧栏当前打开文件：${activeRelPath}`] : []),
      '协作说明：如果写手在本对话中表示要续写、修改或调整这本小说，请直接以该作品根目录为准调用 get_writer_context 并读取磁盘设定/大纲/正文进行衔接。'
    ]
    return this.attachContext('当前右侧栏选中作品', lines.join('\n'))
  }

  async openFileInAgyTab(absPath: string): Promise<boolean> {
    if (!this.app || !this.connected) return false
    const normalized = absPath.replace(/\\/g, '/')
    const uri = normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`
    try {
      const result = await this.app.request(
        {
          method: 'com.google.antigravity/toggle-aux-pane',
          params: { tabType: 'fileView', uri }
        },
        z.object({ isError: z.boolean().optional() }).passthrough()
      )
      return !result.isError
    } catch {
      return false
    }
  }

  formatAnnotationRevisionPrompt(
    projectTitle: string,
    relPath: string,
    selected: AnnotationItem[]
  ): string {
    const lines = selected.map((ann, idx) => {
      const tag =
        ann.source === 'reviewer'
          ? `独立编辑建议${ann.severity ? `(${ann.severity})` : ''}`
          : '我的批注'
      const parts = [
        `${idx + 1}. 【${tag}】原文：“${ann.quote}”`,
        `   意见：${ann.body}`
      ]
      if (ann.suggestion) parts.push(`   建议改法：${ann.suggestion}`)
      if (ann.replies.length > 0) {
        parts.push(`   补充备注：${ann.replies.map((r) => r.body).join(' / ')}`)
      }
      return parts.join('\n')
    })

    return [
      `请安排执笔主笔按以下 ${selected.length} 条批注，精准修改《${projectTitle}》中的「${relPath}」：`,
      '',
      ...lines,
      '',
      '要求：只针对上述批注处及直接相连的上下文做精细修订，保留我在右侧栏其他地方的手改原样；改完后直接落盘并刷新右侧栏给我审阅。'
    ].join('\n')
  }
}

export const mcpBridge = new McpWorkbenchBridge()

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { describe, expect, it } from 'vitest'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const pluginDir = path.resolve(__dirname, '..', 'build', 'plugin')

const ALLOWED_PLUGIN_JSON_KEYS = new Set([
  'name',
  'description',
  'logo',
  'suggestedPrompts',
  'displayName',
  'version',
  'author',
  'homepage',
  'repository',
  'disabled'
])

describe('AGY plugin manifest, explicit trigger isolation & lightweight budgets', () => {
  it('has valid plugin.json with explicit trigger keyword and existing logo', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'plugin.json'), 'utf8'))
    for (const key of Object.keys(manifest)) {
      expect(ALLOWED_PLUGIN_JSON_KEYS.has(key)).toBe(true)
    }
    expect(manifest.name).toBe('inknexus-cowrite')
    expect(manifest.version).toBe('0.2.0')
    expect(manifest.description).toContain('启动墨枢小说工作台')
    expect(Array.isArray(manifest.suggestedPrompts)).toBe(true)
    expect(manifest.suggestedPrompts.length).toBe(3)
    for (const prompt of manifest.suggestedPrompts) {
      expect(prompt).toContain('启动墨枢小说工作台')
    }
    expect(fs.existsSync(path.join(pluginDir, manifest.logo))).toBe(true)
  })

  it('has valid mcp_config.json referencing PLUGIN_ROOT and PLUGIN_DATA', () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(pluginDir, 'mcp_config.json'), 'utf8'))
    expect(cfg.mcpServers.workbench.command).toBe('node')
    expect(cfg.mcpServers.workbench.args).toContain('${PLUGIN_ROOT}/dist/server.mjs')
    expect(cfg.mcpServers.workbench.args).toContain('${PLUGIN_DATA}')
  })

  it('ships no global rules/AGENTS.md hijack and only declares read-only ink-editor-reviewer subagent', () => {
    expect(fs.existsSync(path.join(pluginDir, 'rules', 'AGENTS.md'))).toBe(false)

    const agentsDir = path.join(pluginDir, 'agents')
    const agentFiles = fs.readdirSync(agentsDir).filter((f) => f.endsWith('.md'))
    expect(agentFiles).toEqual(['ink-editor-reviewer.md'])

    const reviewer = fs.readFileSync(path.join(agentsDir, 'ink-editor-reviewer.md'), 'utf8')
    expect(reviewer).toMatch(/^---\r?\n/)
    expect(reviewer).toContain('subagent: true')
    expect(reviewer).toContain('mainAgent: false')
    expect(reviewer).toContain('tools: [read_file]')
    expect(reviewer).toContain('启动墨枢小说工作台')

    const rolesDir = path.join(pluginDir, 'skills', 'inknexus-cowrite', 'references', 'roles')
    for (const roleFile of ['world-architect.md', 'outline-architect.md', 'prose-writer.md']) {
      expect(fs.existsSync(path.join(rolesDir, roleFile))).toBe(true)
    }
  })

  it('keeps skill concise with explicit trigger + Swarm guidance and app.html < 10 MiB', () => {
    const skill = fs.readFileSync(
      path.join(pluginDir, 'skills', 'inknexus-cowrite', 'SKILL.md'),
      'utf8'
    )
    expect(skill.length).toBeLessThanOrEqual(4500)
    expect(skill).not.toMatch(/\d~\d/)
    expect(skill).toContain('启动墨枢小说工作台')
    expect(skill).toContain('swarm')
    expect(skill).toContain('ink-editor-reviewer')

    const htmlSize = fs.statSync(path.join(pluginDir, 'dist', 'app.html')).size
    expect(htmlSize).toBeGreaterThan(10_000)
    expect(htmlSize).toBeLessThan(10 * 1024 * 1024)
  })
})

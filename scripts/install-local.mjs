import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const buildPluginDir = path.join(repoRoot, 'build', 'plugin')
const installDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'inknexus-cowrite')

function syncDirInPlace(src, dest) {
  fs.mkdirSync(dest, { recursive: true })
  const srcEntries = fs.readdirSync(src, { withFileTypes: true })
  const srcNames = new Set(srcEntries.map((e) => e.name))

  // Remove stale entries not present in the new build (ignore locked dirs on Windows)
  for (const existing of fs.readdirSync(dest, { withFileTypes: true })) {
    if (!srcNames.has(existing.name)) {
      try {
        fs.rmSync(path.join(dest, existing.name), { recursive: true, force: true })
      } catch {
        // ignore if locked
      }
    }
  }

  for (const entry of srcEntries) {
    const s = path.join(src, entry.name)
    const d = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      syncDirInPlace(s, d)
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d)
    }
  }
}

const skipBuild = process.argv.includes('--skip-build')
if (!skipBuild) {
  execFileSync(process.execPath, [path.join(__dirname, 'build-plugin.mjs')], {
    stdio: 'inherit'
  })
}

if (!fs.existsSync(buildPluginDir)) {
  throw new Error(`请先运行构建生成 ${buildPluginDir}`)
}

syncDirInPlace(buildPluginDir, installDir)
console.log(`[install-local] 已同步更新纯净插件至：${installDir}`)

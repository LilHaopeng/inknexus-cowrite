import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

export interface DirectoryQuickLink {
  label: string
  path: string
}

export interface DirectoryEntryInfo {
  name: string
  path: string
  hasNovelHint: boolean
}

export interface DirectoryBrowseResult {
  currentPath: string
  parentPath: string | null
  quickLinks: DirectoryQuickLink[]
  entries: DirectoryEntryInfo[]
}

export interface NativePickResult {
  supported: boolean
  cancelled: boolean
  path?: string
  error?: string
}

const SKIP_SYSTEM_DIRS = new Set([
  '$recycle.bin',
  '$winreagent',
  'system volume information',
  'recovery',
  'perflogs',
  'programdata',
  'windows',
  'node_modules',
  '.git'
])

function detectQuickNovelHint(dirPath: string): boolean {
  try {
    const children = fs.readdirSync(dirPath, { withFileTypes: true })
    return children.some(
      (c) =>
        (c.isDirectory() &&
          ['正文', '大纲', '设定', '剧本', 'InkNexus', '长文小说', '短篇网文'].includes(c.name)) ||
        (c.isFile() &&
          ['00_创作档案.md', '00_故事DNA.md', '00_脑洞与节拍.md'].includes(c.name))
    )
  } catch {
    return false
  }
}

function listWindowsDrives(): DirectoryQuickLink[] {
  const drives: DirectoryQuickLink[] = []
  for (let code = 67; code <= 90; code++) {
    const letter = String.fromCharCode(code)
    const root = `${letter}:\\`
    try {
      if (fs.existsSync(root)) {
        drives.push({ label: `${letter} 盘`, path: root })
      }
    } catch {
      // ignore inaccessible drives
    }
  }
  return drives
}

export function browseDirectory(
  targetPath?: string,
  currentWorkspace?: string
): DirectoryBrowseResult {
  const home = os.homedir()
  const fallback =
    currentWorkspace && fs.existsSync(currentWorkspace) ? path.resolve(currentWorkspace) : home
  const resolved =
    targetPath && fs.existsSync(targetPath) ? path.resolve(targetPath) : fallback

  const parsedParent = path.dirname(resolved)
  const parentPath = parsedParent && parsedParent !== resolved ? parsedParent : null

  const quickLinks: DirectoryQuickLink[] = []
  const seen = new Set<string>()
  const pushLink = (label: string, p: string) => {
    if (!p || !fs.existsSync(p)) return
    const key = path.resolve(p).toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    quickLinks.push({ label, path: path.resolve(p) })
  }

  if (currentWorkspace) pushLink('当前目录', currentWorkspace)
  pushLink('文档/InkNexus', path.join(home, 'Documents', 'InkNexus'))
  pushLink('文档', path.join(home, 'Documents'))
  pushLink('桌面', path.join(home, 'Desktop'))
  if (process.platform === 'win32') {
    for (const d of listWindowsDrives()) pushLink(d.label, d.path)
  } else {
    pushLink('主目录', home)
  }

  const entries: DirectoryEntryInfo[] = []
  try {
    const raw = fs.readdirSync(resolved, { withFileTypes: true })
    for (const item of raw) {
      if (!item.isDirectory()) continue
      if (item.name.startsWith('.') || SKIP_SYSTEM_DIRS.has(item.name.toLowerCase())) continue
      const full = path.join(resolved, item.name)
      entries.push({
        name: item.name,
        path: full,
        hasNovelHint: detectQuickNovelHint(full)
      })
    }
    entries.sort((a, b) => {
      if (a.hasNovelHint !== b.hasNovelHint) return a.hasNovelHint ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
    })
  } catch {
    // permission denied on certain system directories; return empty children cleanly
  }

  return {
    currentPath: resolved,
    parentPath,
    quickLinks,
    entries: entries.slice(0, 120)
  }
}

export async function pickDirectoryNative(initialDir?: string): Promise<NativePickResult> {
  if (process.platform === 'win32') {
    const init =
      initialDir && fs.existsSync(initialDir) ? path.resolve(initialDir).replace(/'/g, "''") : ''
    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'CenterScreen'
$owner.WindowState = 'Minimized'
$owner.ShowInTaskbar = $false
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = '选择小说工作目录（墨枢共创台）'
$dlg.UseDescriptionForTitle = $true
$dlg.ShowNewFolderButton = $true
${init ? `$dlg.SelectedPath = '${init}'` : ''}
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {
  [Console]::Out.Write($dlg.SelectedPath)
}
`.trim()

    return await new Promise<NativePickResult>((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-Command', psScript],
        { timeout: 120_000, windowsHide: true },
        (err, stdout) => {
          if (err) {
            resolve({ supported: true, cancelled: true, error: err.message })
            return
          }
          const picked = (stdout || '').trim()
          if (!picked) {
            resolve({ supported: true, cancelled: true })
          } else {
            resolve({ supported: true, cancelled: false, path: path.resolve(picked) })
          }
        }
      )
    })
  }

  if (process.platform === 'darwin') {
    return await new Promise<NativePickResult>((resolve) => {
      execFile(
        'osascript',
        ['-e', 'POSIX path of (choose folder with prompt "选择小说工作目录（墨枢共创台）")'],
        { timeout: 120_000 },
        (err, stdout) => {
          if (err) {
            resolve({ supported: true, cancelled: true })
            return
          }
          const picked = (stdout || '').trim()
          resolve(
            picked
              ? { supported: true, cancelled: false, path: path.resolve(picked) }
              : { supported: true, cancelled: true }
          )
        }
      )
    })
  }

  return { supported: false, cancelled: true, error: '当前系统不支持原生弹窗，请使用内置目录索引选择' }
}

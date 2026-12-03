import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import JSZip from 'jszip'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const buildPluginDir = path.join(repoRoot, 'build', 'plugin')
const releaseDir = path.join(repoRoot, 'release')

async function run() {
  if (!process.argv.includes('--skip-build')) {
    execFileSync(process.execPath, [path.join(__dirname, 'build-plugin.mjs')], {
      stdio: 'inherit'
    })
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
  const zip = new JSZip()

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name)
      const rel = path.relative(buildPluginDir, abs).replace(/\\/g, '/')
      if (entry.isDirectory()) {
        walk(abs)
      } else if (entry.isFile()) {
        zip.file(`inknexus-cowrite/${rel}`, fs.readFileSync(abs))
      }
    }
  }
  walk(buildPluginDir)

  fs.mkdirSync(releaseDir, { recursive: true })
  const outPath = path.join(releaseDir, `inknexus-cowrite-v${pkg.version}.zip`)
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  fs.writeFileSync(outPath, buf)
  console.log(`[pack-zip] 已生成分发压缩包：${outPath} (${(buf.length / 1024).toFixed(1)} KiB)`)
}

run().catch((err) => {
  console.error('[pack-zip] 打包失败:', err)
  process.exit(1)
})

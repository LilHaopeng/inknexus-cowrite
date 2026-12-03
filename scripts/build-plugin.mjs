import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { build as esbuild } from 'esbuild'
import { build as viteBuild } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const pluginSrcDir = path.join(repoRoot, 'plugin')
const buildPluginDir = path.join(repoRoot, 'build', 'plugin')
const buildDistDir = path.join(buildPluginDir, 'dist')

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name)
    const d = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      copyDirRecursive(s, d)
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d)
    }
  }
}

async function run() {
  console.log('[build-plugin] 1/4 清理并复制插件声明文件...')
  fs.rmSync(buildPluginDir, { recursive: true, force: true })
  copyDirRecursive(pluginSrcDir, buildPluginDir)
  fs.mkdirSync(buildDistDir, { recursive: true })

  console.log('[build-plugin] 2/4 使用 Vite singlefile 打包右侧栏 MCP App...')
  await viteBuild({
    configFile: path.join(repoRoot, 'vite.config.ts'),
    logLevel: 'warn'
  })

  const builtHtml = path.join(repoRoot, 'build', 'ui', 'index.html')
  if (!fs.existsSync(builtHtml)) {
    throw new Error(`未找到 Vite 产物：${builtHtml}`)
  }
  const targetHtml = path.join(buildDistDir, 'app.html')
  fs.copyFileSync(builtHtml, targetHtml)

  console.log('[build-plugin] 3/4 使用 esbuild 打包零依赖单文件 MCP Server...')
  const targetServer = path.join(buildDistDir, 'server.mjs')
  await esbuild({
    entryPoints: [path.join(repoRoot, 'src', 'server', 'index.ts')],
    outfile: targetServer,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    minify: true,
    sourcemap: false,
    banner: {
      js: "import { createRequire as __inkCreateRequire } from 'module'; const require = __inkCreateRequire(import.meta.url);"
    }
  })

  console.log('[build-plugin] 4/4 校验插件包体积与 JSON 合法性...')
  const htmlSize = fs.statSync(targetHtml).size
  const serverSize = fs.statSync(targetServer).size
  if (htmlSize === 0 || htmlSize >= 10 * 1024 * 1024) {
    throw new Error(`app.html 大小异常：${htmlSize} bytes（AGY MCP App 上限为 10 MiB）`)
  }
  JSON.parse(fs.readFileSync(path.join(buildPluginDir, 'plugin.json'), 'utf8'))
  JSON.parse(fs.readFileSync(path.join(buildPluginDir, 'mcp_config.json'), 'utf8'))

  console.log(
    `[build-plugin] 完成！dist/app.html = ${(htmlSize / 1024).toFixed(1)} KiB, dist/server.mjs = ${(serverSize / 1024).toFixed(1)} KiB`
  )
}

run().catch((err) => {
  console.error('[build-plugin] 构建失败:', err)
  process.exit(1)
})

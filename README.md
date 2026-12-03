# 墨枢共创台（`inknexus-cowrite`）

面向小说写手的 Antigravity（AGY）多角色人机共创插件与右侧栏编辑批注台（MIT 开源）。

> **显式口令触发隔离**：仅当在对话中明确说出「启动墨枢小说工作台」时激活插件工作流与右侧栏，不注入全局规则，不干扰日常对话与其他独立小说 Skill。

## 目录说明

- `plugin/`：AGY 插件声明清单（`plugin.json`、`mcp_config.json`、独立只读盲审子 Agent `agents/ink-editor-reviewer.md`，以及 `skills/inknexus-cowrite/` 下的核心共创编排、Swarm 三岗角色规范与四份轻量化参考库 `naming-guide.md`、`review-rubric.md`、`style-presets.md`、`story-sparks.md`）。
- `src/shared/`：共享类型、工程标签剥离/保留工具、内置八大文风卡。
- `src/server/`：本地 Node.js MCP Server（兼容扫描新工程与旧 InkNexus 目录、手改 Diff 追踪、批注与审稿转批注、个人文风库持久化、纯 Node Word `.docx` 导出与 `mammoth` 草稿导入）。
- `src/ui/`：基于 React 19 + Tiptap + `@modelcontextprotocol/ext-apps` 构建的单文件 AGY 右侧栏 MCP App。
- `scripts/`：零依赖构建（`build-plugin.mjs`）、本机一键安装（`install-local.mjs`）与分发压缩包打包（`pack-zip.mjs`）。
- `tests/`：Vitest 单元测试与真实 stdio MCP 协议端到端集成测试。

## 常用命令

```bash
npm install
npm run typecheck
npm run verify:plugin    # 全量构建 + 运行全部单元测试与 MCP 集成测试
npm run install:local    # 构建并安装纯净插件到 ~/.gemini/config/plugins/inknexus-cowrite/
npm run pack:zip         # 生成可分享给他人的零依赖插件 zip 包（release/）
```

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。

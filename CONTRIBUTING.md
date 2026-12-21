# 参与司南开发

开始前请读[仓库协作规则](AGENTS.md)。涉及产品和界面时，先查阅相关产品的设计资料，并在变更说明或文档中写明取舍和验证结果。

安装 Node.js 24 或更高版本，在仓库根目录执行以下命令。开发依赖只用于构建、测试和录制演示。

```sh
npm ci
npm run build
npm test
npx playwright-core install chromium
npm run test:ui
```

若已有 Chromium，可直接设置 `CHROMIUM_PATH` 并跳过浏览器下载。界面测试会启动独立的浏览器配置目录和临时服务，结束后关闭两者。普通测试不需要登录 Codex。

## 代码从哪里看起

| 目录 | 用途 |
| --- | --- |
| `plugins/codex-council/lib/` | 调度、角色会话、派工、协商、组织决议、岗位学习和 SQLite 存储 |
| `plugins/codex-council/skills/` | 控制台操作与中文编辑规则 |
| `ui/` | React 界面、MCP 通信和图标原稿 |
| `tools/` | 构建界面、生成许可声明和安装插件 |
| `tests/` | 调度测试、界面测试、演示录制与可选的模型实测 |

使用 `npm start` 在前台启动服务。开发时可设 `COUNCIL_HOME` 和 `COUNCIL_PORT`，避免改动已有组织。修改界面、图标或依赖后，运行 `npm run build` 并一并提交生成的插件资源和第三方声明。用 `npm run demo` 从示例组织重新生成演示动图、图标和截图。

### 需要实际模型的测试

`tests/live-*.mjs` 和 `tests/live.mjs` 需要已登录的 Codex，会消耗模型用量。它们使用临时工作目录。普通任务生成的会话在 Codex 里归档。可设置 `SINAN_TEST_MODEL` 指定一个支持低推理档位的模型。详情见[测试说明](docs/guide.md#安装与开发)。

```sh
node tests/live-sessions.mjs
node tests/live-lineage.mjs
node tests/live-learning.mjs
node tests/live-switch.mjs
node tests/live.mjs
node tests/live-negotiation.mjs
node tests/live-study.mjs
```

## 图标

[方形原稿](ui/sinan.svg)保留完整背景和居中的双色磁针。磁针相对竖直方向顺时针偏转 39°。修改时同步核对悬浮窗的双色版本和 macOS 菜单栏的单色轮廓。参考 [Apple 的应用图标指南](https://developer.apple.com/design/human-interface-guidelines/app-icons/)，把系统裁切与图形设计分开。构建时为插件和网页生成圆角版本。桌面端可用[无圆角的 1024 像素 PNG](docs/media/app-icon.png)。下图从左到右为 160、64、32、24 和 16 像素。

![浅色和深色背景中的司南图标](docs/media/sizes.png)

## 提交修改

请说明改动解决的具体问题、验证方式和仍有限制的地方。涉及调度或数据持久化时，尤其要检查取消任务、执行中断和旧数据升级。提交截图和测试数据前，用虚构的项目、目录和会话替换真实内容。

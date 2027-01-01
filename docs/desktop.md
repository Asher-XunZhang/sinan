# 司南桌面版

从 [GitHub Releases](https://github.com/Asher-XunZhang/sinan/releases/latest) 下载对应系统的压缩包并完整解压。Apple 芯片的 Mac 选 `macOS-arm64`，将「司南.app」放进「应用程序」。Windows 64 位电脑选 `Windows-x64`，保留整个目录，运行「司南.exe」。首次打开后在「司南设置 → Agent 接入」检查本机命令和登录状态。

0.12.2 的 Mac 版使用本地临时签名，未经 Apple 公证。Windows 版未签名。系统可能限制打开应用。也可以按下文从源码构建。

Windows 版把最小化、最大化和关闭按钮放在司南顶栏右侧。拖动顶栏空白区域可移动窗口。为保留系统按钮和原生窗口操作，采用 [Windows 标题栏设计](https://learn.microsoft.com/en-us/windows/apps/design/basics/titlebar-design)与 [Electron 自定义标题栏](https://www.electronjs.org/docs/latest/tutorial/custom-title-bar)的做法，给按钮留出系统实际占用的宽度。[Electron 会忽略拖动区内的指针事件](https://www.electronjs.org/docs/latest/tutorial/custom-window-interactions)。因此打开面板时暂时停用顶栏拖动，并让弹窗和菜单避开系统按钮。关闭后恢复拖动。[窗口恢复测试](../desktop/test-window-restore.mjs)检查关闭按钮、托盘恢复、模拟唤醒和草稿保留。

## 先选用哪份数据

| 入口 | 适用场景 | 数据和服务 |
| --- | --- | --- |
| [独立试用.command](../desktop/独立试用.command) | 在 Mac 上试两个 Agent 协作 | 使用 `~/Library/Application Support/Sinan Trial` 下的独立组织库和窗口配置，监听本机 47832 端口。再次打开保留试用数据。如果旧版仍在运行，启动脚本优先使用构建时间更新的试用版。 |
| 下载的桌面版或本地构建的主程序 | 查看现有组织和任务 | 默认复用插件的本机服务和数据，监听 47831 端口。没有服务时启动随包提供的后台。 |

独立试用只隔离司南的数据。默认沿用各 Agent 的本机登录，发送消息可能产生模型费用。接入真实项目后，授权写入会改动该目录。初次体验建议选一个临时项目。

「司南设置 → Agent 接入」按本机能否找到命令分组，列出当前组织使用各 Agent 的岗位数。达到五项时可按名称、标识或协议搜索。打开某一项才查询它的账号。按 Esc 返回列表会保留搜索词和阅读位置。检测到命令不代表已登录。

Codex 通过官方页面登录，退出会影响共享账号的本机客户端。dsh 默认沿用本机配置，此时司南无法核实登录状态。断开仅停止司南使用这份配置。也可以用 API Key 单独登录，司南会请求 [DeepSeek 模型列表](https://api-docs.deepseek.com/api/list-models)验证密钥，启用独立的会话目录。密钥只保留在服务内存中，重启需重新登录。

如果当前后台仍是只支持 Codex 的 0.8.1，主窗口可以查看原组织。要在原组织使用 dsh，可在上述设置中选择「切换至桌面版服务」。macOS 会先检查进程、数据库、监听端口、自启和待处理工作，确认后短暂断开本地连接。遇到运行中的任务、待回执或无法确认服务归属时会保留旧服务。Windows 或已配置自启的旧服务需通过原安装方式管理。旧插件后台不认识 dsh 岗位，混合使用期间请保持新版后台运行。独立试用无需切换。

### Codex 创建会话时等待系统授权

如果 macOS 弹出文件夹访问请求，先核对任务是否需要该目录。一次本地实测中，项目位于 Projects，启动会话时系统却询问是否允许访问“文稿”。本机技能目录有一个链接指向“文稿”。限制技能目录后，会话恢复正常。单凭超时无法判断具体原因。

可以为司南准备单独的 Codex 运行目录。此选项只适用于 macOS 默认数据目录。运行目录位于 `~/.local/share/codex-council/agent-runtime`，需事先配置同一用户的 Codex 账号、规则、会话目录和可用技能。确认配置无误后，在该目录创建空文件 `.use-shared-state`。司南数据目录和运行目录应为当前用户所有，权限为 `0700`，启用文件为 `0600`，三者都不能是链接。退出并重启本地服务后生效。

司南只为自己启动的 Codex 进程指定这个 `CODEX_HOME`，并通过 `CODEX_SQLITE_HOME` 沿用原用户的 `~/.codex` 会话索引。它不会自动复制登录信息、申请系统授权或修改其他客户端配置。已有的自定义数据目录、`CODEX_HOME` 或 `CODEX_SQLITE_HOME` 优先。移除启用文件并重启服务即可恢复默认配置。使用独立目录时，新增的本机技能需要在该目录配置，组织的岗位手册和项目权限仍按原规则生效。

配置依据见 [Codex 高级配置](https://developers.openai.com/codex/config-advanced/)。本机运行目录只影响司南拉起的子进程。系统文件夹访问仍由 macOS 管理。

## 在同一项工作中使用两个 Agent

1. 在「角色对话」选中后端工程师，点标题栏岗位名编辑，把「接入的 Agent」改为 DeepSeek Harness。让研发总监继续使用 Codex。切换时清空只适用于 Codex 的模型和推理档位。
2. 从一个新对话发出明确的任务，要求后端工程师执行、研发总监复核。左侧「最近对话」按工作分组，展开能找到参与者。「按角色」可以切换收件人。右侧工作区保留任务、文件、终端和复工操作。
3. 在原对话继续派工。司南依据组织、项目目录、任务关联、岗位和 Agent 查找可续接的会话。同一岗位切换 Agent 后，新 Agent 只拿到本轮许可的资料及适用的历史摘要，不能沿用另一 Agent 的原生会话编号。已开始的执行保留原 Agent。要求从原会话严格复工时，如无法核对会话会明确报错。
4. 在「组织决议 → 从对话复盘」先选 Codex 的记录，再切到 DeepSeek Harness 勾选另一条。要只供这次复盘使用，取消勾选组织检索授权。只想以后按需检索，可从「司南设置 → 会话检索 → 添加会话」授权。

新接入的项目默认由组织按交付安排独立复核，既有项目可在「项目设置 → 技术复核」选择「由组织按任务安排」。[查看分工、返工和增岗条件](guide.md#由组织安排复核)。

主窗口与悬浮窗共用当前对话和草稿。用 `⌘1` 和 `⌘2` 切换，Windows 用 `Ctrl`。悬浮窗可缩为快捷输入框或迷你窗口。菜单栏或托盘提供当前组织的待决策数、执行数和最近对话。关闭窗口会隐藏到后台，退出客户端也会保留司南服务，避免中止正在执行的工作。

### 移动迷你窗口

Windows 上按住折叠罗盘时，指针不动，图标就留在原位。移动达到 4 个屏幕逻辑像素后开始拖动。拖动时按 Esc 可回到原位。

按住罗盘拖动，靠近屏幕工作区四边松手即可吸附。移开指针后罗盘收成弧形侧签，悬停恢复罗盘，点按展开输入框。把侧签拖回屏幕中间就能解除吸附。聚焦罗盘后可按 Shift 加方向键贴边，按回车展开。客户端单独保存窗口位置，重开后按当前屏幕的可用范围恢复。

罗盘右上角的橙色数字表示待决策数，右下角的波形和数字表示执行中的对话数。贴边后仍显示磁针，橙点旁是待决策数，青点旁是执行数。待决策数沿用 CEO 办公室的统计，执行数沿用菜单栏的分组。同一对话有待决策事项时，优先显示在待决策中。超过 99 显示 99+，悬停可看完整数字。服务离线时改为断线提示。

## 调度和执行分别管什么

角色借助模型判断如何分工、哪里有风险、证据是否充分。司南核对组织规则和授权，安排任务依赖，记录交付和验收结论。Agent 管理原生会话，在获准的环境里执行操作。切换工具时请注意[交接范围和失败处理](agent-sessions.md)。

[Agent 清单](../plugins/codex-council/lib/agents.mjs)声明各工具的能力，[会话分派](../plugins/codex-council/lib/sessions.mjs)通过[适配器注册表](../plugins/codex-council/lib/agent-runtime.mjs)按岗位选择执行路径。组织导入只接受已知工具标识，不能指定可执行文件或参数。

| 能力 | Codex | DeepSeek Harness |
| --- | --- | --- |
| 接入 | 原生 App Server | 通过本机 `dsh` 的 ACP 配置走标准输入输出 |
| 会话 | 原生线程、执行中追加消息 | 按会话编号续接，支持取消，暂不支持向运行中的回合插入消息 |
| 材料和记录 | 图片、两种来源的授权问答和本岗位执行记录 | 文字、项目操作、两种来源的授权问答和本岗位执行记录。暂不接收图片，命令输出仅执行期间可看 |
| 模型和用量 | 岗位可选模型和推理档位 | 由 dsh 管理模型。上下文占用量不计作账单用量 |

收到 dsh 命令申请时，只有任务允许询问、请求能识别出具体命令且提供单次授权选项，才会交给用户决定。无法核对的请求会被拒绝。普通答复、简报和提示词优化会禁用 dsh 的项目读写与命令工具。结构化结果必须通过当前阶段的校验。工具不可用、会话失效或结果无效时，适配层不会自行改用其他工具或重放写操作。

## 设计依据和验证

- [Apple 列表](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables)、[搜索栏](https://developer.apple.com/design/human-interface-guidelines/search-fields)和 [VS Code 扩展管理](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace)把查找条目与管理详情分开。司南只列本机服务声明的 Agent，保留各自的登录方式。用 22 项模拟清单检查窄窗口、长名称、搜索、空结果和键盘返回，另用测试账号检查两个已有接入。
- 按 [Apple 图标指南](https://developer.apple.com/design/human-interface-guidelines/icons)简化小尺寸轮廓，折叠和贴边时均保留磁针与轴心，去掉刻度。macOS 菜单栏使用 [Electron 模板图像](https://www.electronjs.org/docs/latest/api/native-image#imagesettemplateimageoption)，镂空轴心和数字，让系统按背景着色。验收时核对四边吸附、带角标的磁针和待决策入口。
- 参考 [codex-usage 的定位逻辑](https://github.com/Asher-XunZhang/codex-usage/blob/17454ed5fb80443e3008069245ad8a39630b4957/src/macos/Features/Floating/CapsulePlacement.swift)和 [Electron 自定义窗口交互](https://www.electronjs.org/docs/latest/tutorial/custom-window-interactions)。系统拖动区会吞掉点击事件，罗盘改用指针捕获，松手才根据指针所在屏幕判断吸附。测试分别检查桌面窗口拖动、悬停、展开和多屏坐标计算。
- [Apple 通知角标](https://developer.apple.com/design/human-interface-guidelines/notifications)、[表盘小组件](https://developer.apple.com/design/human-interface-guidelines/complications)和[动效](https://developer.apple.com/design/human-interface-guidelines/motion)提供了在有限空间里提示状态的做法。司南在浮窗内显示计数，零值隐藏，不改系统应用图标。窗口形变响应系统的减少动态效果设置。

- [Agent Company 的任务队列](https://github.com/ouqingliang/agent-company/blob/main/docs/architecture.md)将调度和运行工具分开。司南沿用自己的岗位会话树和复核流程。考虑到项目操作可能已经写入文件，未照搬其[失效会话重开和自动重试](https://github.com/ouqingliang/agent-company/blob/main/src/execution/adapters/index.mjs)。测试覆盖同任务混用工具、跨工具拒绝续接、旧岗位读写和取消。
- [Vibe Kanban 的执行器能力声明](https://github.com/BloopAI/vibe-kanban/blob/main/crates/executors/src/executors/mod.rs)把各工具差异显式化。司南对图片、历史和追加指令分别处理。工具选择器提示差异，服务端再校验请求。
- [Zed 的外部代理](https://zed.dev/docs/ai/external-agents)和 [OpenCode 的 ACP 接入](https://opencode.ai/docs/cli/acp/)都允许工具保留原生登录。司南按 [ACP 会话约定](https://agentclientprotocol.com/protocol/v1/session-setup)接入 dsh，保留 Codex 的原生能力。用真实 dsh 命令行接本机模拟模型，验证跨进程续接、新会话隔离、只读拒写、项目写入和优化阶段的工具范围。
- [Apple 菜单栏](https://developer.apple.com/design/human-interface-guidelines/the-menu-bar)、[窗口](https://developer.apple.com/design/human-interface-guidelines/windows)和 [Windows 通知区域](https://learn.microsoft.com/en-us/windows/win32/shell/notification-area)用于确定常用入口和快捷键。待决策提示在主窗口也可见。参考 [Electron 安全指南](https://www.electronjs.org/docs/latest/tutorial/security)，渲染进程使用沙盒和上下文隔离，只开放限定的窗口与服务操作。打包应用测试覆盖导航、工具切换、草稿保留及拒绝缺少标头的请求。

参考 [Apple 设置](https://developer.apple.com/design/human-interface-guidelines/settings)，账号和安装状态放在同一个入口，岗位编辑只选择 Agent 和它支持的模型选项。参考 [Apple 面板](https://developer.apple.com/design/human-interface-guidelines/panels)和 [Electron 自定义标题栏](https://www.electronjs.org/docs/latest/tutorial/custom-title-bar)，Mac 主窗口保留系统按钮和拖动区域，导航与标题栏合并。悬浮窗把收件人、附件和发送放在一行，菜单栏按待确认、执行中和最近对话分组。打包测试检查窄窗口、草稿、收件人、授权移除和菜单面板里的待决策跳转。

折叠悬浮窗松手时以透明窗口的外沿判断是否贴边。默认缩放下窗口宽 128 点，磁针圆盘宽 60 点。这样窗口被菜单栏挡住时，剩余的透明留白也能触发吸附。采用 [Apple 窗口指南](https://developer.apple.com/design/human-interface-guidelines/windows)的窗口操作习惯，拖动时保留自由移动，释放时才贴边。位置测试覆盖多种缩放和屏幕原点，桌面测试模拟拖到上沿再移开。

### 小窗口下的弹窗操作

[Apple 的 Sheets 指南](https://developer.apple.com/design/human-interface-guidelines/sheets)建议保留用户熟悉的确认和取消操作。[MUI 的长对话框示例](https://mui.com/material-ui/react-dialog/#scrolling-long-content)把滚动限制在正文，[操作区实现](https://github.com/mui/material-ui/blob/master/packages/mui-material/src/DialogActions/DialogActions.js)单独保留按钮所需空间。司南沿用桌面版原有的底部按钮顺序，让内容区随可用高度缩小。内嵌在对话里的问题仍随对话显示。

在 Windows 桌面包中打开「保存的资料」的导出目录选择器，缩小窗口并放大到 125%。手动滚动之前，检查按钮上下边缘都在窗口内且可点击。再核对长表单滚动前后的按钮位置、取消和实际导出结果，防止自动化工具先把按钮滚入视口而漏掉问题。

## 在 Windows 上检查折叠罗盘

在仓库根目录安装开发依赖后，运行 `node desktop/test-mini-windows.mjs "解压目录\司南.exe"`。测试使用独立的临时组织和窗口配置，在应用内模拟指针事件，核对真实窗口的位置、大小、贴边和展开状态。另可用鼠标按住罗盘再拖动，中途停住，松手后检查是否仍在原位。

[Windows 窗口变化也可能引发鼠标移动消息](https://devblogs.microsoft.com/oldnewthing/20031001-00/?p=42343)。司南通过 [Electron 的屏幕指针接口](https://www.electronjs.org/docs/latest/api/screen#screengetcursorscreenpoint)核对实际位置，并在拖动中固定窗口尺寸，避免系统缩放取整累积误差。

## 在 macOS 上构建与检查

使用 Node.js 24 或更高版本。在仓库根目录执行以下命令。桌面依赖单独安装，打包时会按目标平台取得 Electron。

```sh
npm ci
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --prefix desktop
npm run desktop:build -- darwin win32
npm test
npm run desktop:test
npm run desktop:test-dsh
CHROMIUM_PATH=/path/to/chromium npm run test:ui
```

产物位于 `output/desktop/`。macOS arm64 使用本地临时签名，未经公证。Windows x64 输出便携包。桌面交互测试使用隔离的 macOS 应用和模拟执行器，dsh 测试需要本机安装命令行。两者都不能证明真实账号的模型质量或 Windows 上的交互表现。

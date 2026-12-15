<p align="center">
  <img src="docs/media/sinan.png" width="100" height="100" alt="司南">
</p>
<h1 align="center">司南 · Sinan</h1>
<p align="center"><strong>把项目交给一支能分工、会复盘的智能体团队。</strong></p>
<p align="center">
  <a href="#快速开始">快速开始</a>　·　<a href="docs/guide.md">使用指南</a>　·　<a href="https://github.com/Asher-XunZhang/sinan/releases">下载版本</a>　·　<a href="#桌面版构想">桌面版构想</a>
</p>
<p align="center"><code>Codex 插件</code>　<code>Node.js ≥ 24</code>　<a href="LICENSE"><code>MIT</code></a></p>

把目标告诉 CEO，团队自己决定谁来做、哪些工作能并行、由谁验收。每个角色在任务中拥有独立会话，结束后把有效的做法写进自己的岗位手册。下次接到类似任务，可以接着用。

![司南操作演示，拖动角色调整汇报关系，查看跨部门协商和独立会话，再打开工程师的岗位手册](docs/media/walkthrough.gif)

<p align="center"><sub>在隔离的示例组织中录制。任务、会话与手册内容为演示数据。</sub></p>

## 快速开始

准备 Node.js 24 或更高版本，以及已登录、支持插件和 App Server 的 Codex CLI。Windows PowerShell 和 macOS 终端都可以使用以下命令。仓库内含构建好的界面，安装时无需下载开发依赖。

```sh
git clone https://github.com/Asher-XunZhang/sinan.git
cd sinan
node tools/install.mjs
node plugins/codex-council/council.mjs start
```

安装程序会注册本地插件市场，同时安装司南和随附的 [humanizer-zh 中文润色技能](plugins/codex-council/skills/humanizer-zh/SKILL.md)，保留已有的全局技能。请保留这个目录，后续从这里更新。

Windows 上，安装程序会为当前用户定位 Node.js，无需修改 `.mcp.json`。如果 PowerShell 找不到 `node`，可以[使用 Codex 自带的 Node.js](docs/guide.md#windows-安装)。

在 Codex 中选择「司南 · Sinan」，输入 **打开司南组织图**，或打开[本机控制台](http://127.0.0.1:47831)。如果插件列表尚未更新，清除筛选后刷新或重新打开 Codex。

1. 在「项目 → 接入项目」选择一个已有目录，写下长期维护目标。新项目默认只读、手动运行。
2. 点「交给 CEO」，描述这次要解决的问题。各级负责人会按权限安排人手。
3. 到「CEO 办公室」查看结论和验收依据。想了解谁做过什么，可以展开「角色会话」。

## 一次发布检查，团队怎么配合

> 帮我判断新版能不能上线。核对安装步骤和服务入口，给出可复现的结果。先不要改文件。

| 你关心的事 | 团队怎么做 |
| --- | --- |
| 两个部门都需要同一位工程师 | 负责人先协商。若检查内容相同，可以约定一人派工、只查一次、双方各自验收。有分歧时交给共同上级。 |
| 工程师收到返工意见 | 回到本次任务里自己的会话，带着上次的结果修正，再交复核。其他岗位各有独立会话。 |
| 下次还要从头交代吗 | 汇报后，各岗位在自己的会话里复盘，再归档。新任务只读取适用的做法和反馈。例如检查服务时，除了状态码，还要核对返回内容。 |
| 团队需要调整吗 | 决策成员根据进度和负载提出方案并表决。默认先给建议。一次派工协商不会改变组织图。 |

每次模型调用都会消耗用量，包括岗位复盘和界面简报。简报只改变展示文字，原始结论、证据和表决记录都保留。岗位积累的是可查阅、可停用的经验，模型权重保持不变。

<details>
<summary><strong>查看组织图和分工记录</strong></summary>

实线表示直属关系，蓝色虚线表示项目管理。拖动角色可调整直属上级，从连接点拉线可增加横向关系。

![项目经理与工程师的交叉管理](docs/media/matrix.png)

![查看分歧、协商依据和最终安排](docs/media/negotiation.png)
</details>

## 长期使用

- **管理多个项目**　按项目设置维护周期、写入权限和目标，给不同岗位选择模型和推理档位。[运行与调度](docs/guide.md#持续运行)
- **让团队适应工作**　从公司、政府、王朝或空白模板开始。增减岗位、调整汇报关系、交接任务都可以交给决策成员讨论。[组织决议](docs/guide.md#调整组织结构)
- **从已有对话起步**　选择 1 至 4 条 Codex 对话生成建议，无需绑定项目。确认采纳后，候选方法才进入试用。[对话复盘](docs/guide.md#从已有对话复盘)
- **把经验带到新环境**　导出组织和岗位手册，在另一套司南中导入后重新绑定目录。导出不包含会话和任务历史，分享前请检查职责与方法正文。[迁移说明](docs/guide.md#导入与导出)

## 桌面版构想

当前版本只接入了 **Codex**。未来想把司南做成独立桌面 IDE，在同一工作区里，让不同岗位分别使用 Codex、Antigravity 或 Claude Code，围绕同一份代码分工和验收。

下一步要先分清哪些能力由司南管理，哪些由各客户端提供。组织、任务、权限和手册归司南管理。会话续接、工具调用与中断能力则逐个验证。其他客户端的适配和独立桌面版尚未发布。

## 参与项目

[开发与测试](CONTRIBUTING.md) · [版本记录](CHANGELOG.md) · [图标源文件](ui/sinan.svg) · [安全与隐私](SECURITY.md)

司南采用 [MIT 许可](LICENSE)。组织调度借鉴了 [Paperclip](https://github.com/paperclipai/paperclip)，分工与复核参考了 [Edict](https://github.com/cft0808/edict)。组织图使用 [React Flow](https://github.com/xyflow/xyflow)。中文编辑规则基于 [Humanizer-zh](https://github.com/op7418/Humanizer-zh)，随插件保留[原许可](plugins/codex-council/skills/humanizer-zh/LICENSE)。界面依赖的许可见[第三方声明](plugins/codex-council/THIRD_PARTY_NOTICES.txt)。

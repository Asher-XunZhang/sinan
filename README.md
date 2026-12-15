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

![司南操作演示，右键选择调整关系，点另一位角色，查看跨部门协商、独立会话和岗位手册](docs/media/walkthrough.gif)

<p align="center"><sub>在隔离的示例组织中录制。任务、会话与手册内容为演示数据。</sub></p>

## 快速开始

**Windows 一键安装**　安装并登录 Codex 后，下载[最新版本](https://github.com/Asher-XunZhang/sinan/releases/latest)中的 `sinan-版本号.zip`，完整解压，双击 `Install-Sinan.cmd`。安装成功后会自动打开本机控制台。重新打开 Codex 即可使用插件。

安装程序会查找系统或 Codex 自带的 Node.js 24 及以上版本，无需 Git、npm 或管理员权限。如果提示缺少运行环境，或要升级旧版，请看 [Windows 安装说明](docs/guide.md#windows-安装)。

### 命令行安装

准备 Node.js 24 或更高版本，以及已登录、支持插件和 App Server 的 Codex CLI。Windows PowerShell 和 macOS 终端都可以使用以下命令。仓库内含构建好的界面，安装时无需下载开发依赖。

```sh
git clone https://github.com/Asher-XunZhang/sinan.git
cd sinan
node tools/install.mjs
node plugins/codex-council/council.mjs start
```

安装程序会注册本地插件市场，同时安装司南和随附的 [humanizer-zh 中文润色技能](plugins/codex-council/skills/humanizer-zh/SKILL.md)，保留已有的全局技能。请保留这个目录，后续从这里更新。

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

实线表示直属关系，蓝色虚线表示项目管理。左键拖动卡片只改变位置。右键选「调整关系」，再点另一张卡。无论先选哪位角色，司南都会按层级列出相同的可选关系。

![项目经理与工程师的交叉管理](docs/media/matrix.png)

![查看分歧、协商依据和最终安排](docs/media/negotiation.png)

![在角色对话中查看进度、询问情况和下达指令](docs/media/dialogue.png)
</details>

## 长期使用

- **查看复盘效果**　在「CEO 办公室」查看最近两组任务的完成、返工、方法复用和回退记录。组织复盘也可以只提议改进岗位方法。[复盘如何改进后续任务](docs/self-improvement.md)
- **授权调整分工**　最高负责人可以在任务中授予或收回架构管理权。获授权的成员可直接增设岗位、调整汇报关系、合并角色并交接项目。
- **管理多个项目**　按项目设置维护周期、写入权限和目标，给不同岗位选择模型和推理档位。[运行与调度](docs/guide.md#持续运行)
- **搭建自己的团队**　选择公司、政府、王朝或军队，也可以在空白组织中逐个填写角色和职责，或导入 [YAML 模板](docs/guide.md#自定义组织)。增减岗位、调整汇报关系、交接任务都可以交给决策成员讨论。[组织决议](docs/guide.md#调整组织结构)
- **直接找角色沟通**　在「角色对话」选择任务和角色，查看进度、询问细节，或在执行中直接下达指令。[询问与指令](docs/guide.md#角色对话)
- **从已有对话起步**　选择 1 至 4 条 Codex 对话生成建议，无需绑定项目。确认采纳后，候选方法才进入试用。[对话复盘](docs/guide.md#从已有对话复盘)
- **复用组织和经验**　点左上角组织名，选「导出组织」。想手改角色和层级，选「组织模板 YAML」。想连同岗位手册和项目分工一起迁移，选「组织与手册 YAML」。两种文件都从「导入 YAML 或 JSON」载入。[迁移说明](docs/guide.md#导入与导出)

### YAML 示例

[公司](plugins/codex-council/templates/company.yaml) · [政府](plugins/codex-council/templates/government.yaml) · [王朝](plugins/codex-council/templates/dynasty.yaml) · [军队](plugins/codex-council/templates/military.yaml)

在「新建组织」中也能下载这四份示例。每个角色用 `title` 填名称，`duty` 填职责，`parent` 填直属上级的名称。只有最高负责人的 `parent` 填 `null`。导入模板后可以逐个检查角色，点「保存」才会创建新组织。[完整字段说明](docs/guide.md#自定义组织)

## 团队如何在任务中调整自己

例如，编辑部每周需要独立核对周报。撰稿人不能复核自己的稿件，主编和运营主理人也不能兼任。拥有「管理组织架构」权限的运营主理人可以发现这个缺口，增设事实核查员。下一轮，主编把核查任务交给运营主理人，由他派给新岗位，验收后再向主编汇报。

最高负责人默认拥有架构管理权，可以在任务中选择授权对象并收回权限。其他获授权角色可以调整分工、增设和合并岗位，不能转授权或调整最高负责人。授权调整经系统校验后直接执行，变动可以在「组织决议」中核对。一般组织复盘仍按表决和执行设置处理。

在仓库根目录运行 `node tests/live-evolution.mjs` 可用临时组织复现周报场景。`node tests/live-authority.mjs` 还会检查授权、交接、撤权和最高负责人保护。两项测试都会实际调用 Codex，角色提出的方案可能不同。[更多复盘验证](docs/self-improvement.md#怎样验证)

## 桌面版构想

当前版本只接入了 **Codex**。未来想把司南做成独立桌面 IDE，在同一工作区里，让不同岗位分别使用 Codex、Antigravity 或 Claude Code，围绕同一份代码分工和验收。

下一步要先分清哪些能力由司南管理，哪些由各客户端提供。组织、任务、权限和手册归司南管理。会话续接、工具调用与中断能力则逐个验证。其他客户端的适配和独立桌面版尚未发布。

## 参与项目

[开发与测试](CONTRIBUTING.md) · [版本记录](CHANGELOG.md) · [图标源文件](ui/sinan.svg) · [安全与隐私](SECURITY.md)

司南采用 [MIT 许可](LICENSE)。组织调度借鉴了 [Paperclip](https://github.com/paperclipai/paperclip)，分工与复核参考了 [Edict](https://github.com/cft0808/edict)。组织图使用 [React Flow](https://github.com/xyflow/xyflow)。中文编辑规则基于 [Humanizer-zh](https://github.com/op7418/Humanizer-zh)，随插件保留[原许可](plugins/codex-council/skills/humanizer-zh/LICENSE)。界面依赖的许可见[第三方声明](plugins/codex-council/THIRD_PARTY_NOTICES.txt)。

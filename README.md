<p align="center">
  <img src="docs/media/sinan.png" width="76" height="76" alt="司南">
</p>
<h1 align="center">司南 · Sinan</h1>
<p align="center"><strong>让 Codex 和 DeepSeek Harness 在同一个团队里分工、交付和复盘。</strong></p>
<p align="center">
  <a href="https://github.com/Asher-XunZhang/sinan/releases/latest"><strong>下载桌面版和插件</strong></a>　·　<a href="#快速开始">快速开始</a>　·　<a href="docs/guide.md">使用指南</a>　·　<a href="LICENSE">MIT</a>
</p>

你只管说目标。谁来做、谁来验收、两个部门意见不一致怎么办，交给团队。中途想换方向，也只需告诉他们一句话。

> 先别发布了。登录出了问题，前端复现，后端核对两个版本的差异。

![在角色对话里改变目标，团队确认新的分工](docs/media/switch-plan.gif)

<p align="center"><sub>在司南的示例组织中录制。以下演示均使用模拟任务和会话。</sub></p>

## 上次踩过的坑，下次谁来记？

上次工程师看到接口返回 200 就报了通过，复核时才发现线上跑的还是旧版本。这次，岗位手册提醒他用同一个请求核对状态码和版本号。

**你能看到这条经验从哪来、谁用过、最后有没有通过复核。** 打开学习记录，还能比较同一项目的返工次数和 token 用量。[看看司南怎样从任务中学习](docs/self-improvement.md)

![从上次返工到下次复用，打开工程师的岗位手册](docs/media/learning.gif)

## 团队共读规则，每个岗位保留自己的方法

跨部门如何交接，写进本组织唯一的规则正文。如何分析问题、选取证据，写进个人方法论。具体怎么查、如何验收，分别作为技能试用。角色在对话和复盘时根据依据判断是否值得更新。已有约定无需反复写入。详见[规则维护和逐级授权](docs/harness.md#共同规则和逐级授权)。

## 两个部门要同一个人，工程师只查一次

研发总监和项目经理同时找前端工程师核对发布入口。两人对过需求，决定由一方派工，另一方共用结果，各自验收。你可以展开协商记录，看看他们为什么这样安排。

![两位负责人协商后，共用一份检查结果](docs/media/coordination.gif)

## 团队可以自己发现缺了谁

假设你让编辑部每周交一份经过独立核实的周报。撰稿人不能复核自己的稿件，现有成员又都参与了写作。获得授权的主管可以增设事实核查员。下一次交周报，这个岗位就能参与核验。[查看这个场景的实测脚本](tests/live-evolution.mjs)

你也可以亲手调整团队。右键点一张角色卡，选「调整关系」，再点另一张。实线是直属关系，蓝色虚线是跨部门的项目管理关系。

![从组织图调整前端工程师的汇报关系](docs/media/relationships.gif)

## 快速开始

**Windows 插件安装**　安装并登录 Codex 后，下载[最新版本](https://github.com/Asher-XunZhang/sinan/releases/latest)中的 `sinan-版本号.zip`，完整解压，双击 `Install-Sinan.cmd`。安装成功后会自动打开本机控制台。重新打开 Codex 即可使用插件。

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
2. 在「CEO 办公室」发消息，描述要解决的问题。最高负责人会判断该直接答复、派工还是发起讨论。
3. 到「CEO 办公室」查看结论和验收依据。想了解谁做过什么，可以展开「角色会话」。

第一次可以试试这个只读任务。

> 帮我判断新版能不能上线。核对安装步骤和服务入口，给出可复现的结果。先不要改文件。

## 用自己的团队开工

- **设置司南**　点右上角齿轮管理项目联网和写入权限、对话偏好、模板、岗位资料、会话检索和 Agent 接入。[司南设置](docs/guide.md#司南设置)
- **从模板开始**　在「新建组织」里直接查看和编辑 [公司](plugins/codex-council/templates/company.yaml)、[政府](plugins/codex-council/templates/government.yaml)、[王朝](plugins/codex-council/templates/dynasty.yaml)或[军队](plugins/codex-council/templates/military.yaml)的 YAML。也能从空白组织搭建自己的角色、层级和职责。[自定义组织](docs/guide.md#自定义组织)
- **问问题或交付工作**　在「角色对话」里点「新对话」，直接提问或交办工作。需要项目时再选择。可点「+」或拖入附件。派工后留在原对话，续办时各岗位接着自己的上下文工作。点标题栏右侧的任务状态，展开[工作区](docs/guide.md#右侧工作区)，查看进度、项目文件和终端输出。在已结束的任务里明确要求继续工作，司南会按原项目的当前权限创建后续任务。
- **查找任务和消息**　点「任务与对话 → 查看全部」搜索、筛选或翻页。选中答复片段可直接批注，点注释列表里的编辑按钮回到原文。
- **约定分工**　在「司南设置 → 组织规则」维护本组织的共同约定。对具体任务的分工有建议时，可在任务中展开「协作记录」，核对交付和复核依据，在「分工反馈与复核意见」中补充或撤回意见。岗位会结合项目授权和同类任务结果选择直接执行或安排团队。
- **随时找人沟通**　点选一人或多人，直接问进展、改安排，回复边生成边显示。选「全体成员」让最高负责人协调。想马上叫停整项任务，点「立即终止」。[角色对话](docs/guide.md#角色对话)
- **从对话中学习**　在「组织决议 → 从对话复盘」选中会话。所有岗位分别学习，有依据的方法自动加入本人手册试用。「已复盘会话」可搜索、查看结果和重新复盘。[复盘指南](docs/guide.md#从已有对话复盘)
- **安排组织复盘**　选择固定间隔、最高负责人判断、决策者轮值判断或指定决策者判断。关闭定期组织复盘后，日常岗位学习继续运行。[设置说明](docs/guide.md#调整组织结构)
- **决定谁能调整团队**　「管理组织规则」「管理组织架构」「优化指令响应」可分别授权。角色能向直属上级逐级申请本次或长期权限。打开「组织决议」查看分工和交接记录。[调整组织结构](docs/guide.md#调整组织结构)
- **带走团队积累的经验**　在「组织 YAML 与导出」里选保存目录，需要迁移手册时选择「组织与手册 YAML」。多个组织可以批量导出。[导入与导出](docs/guide.md#导入与导出)

当前发布版以 Codex 插件提供。查看用量明细由本机直接统计。执行、复盘和界面简报会调用模型。岗位手册保存在本机，可查看方法的版本和使用记录，也能停用普通岗位的方法。

## 桌面版

桌面主窗口沿用插件的组织架构、CEO 办公室、角色对话、项目、组织决议和设置。可以切换到悬浮窗，也可以从菜单栏或系统托盘查看待决策数量、返回最近的对话。

在桌面版服务中，每个岗位可分别选用 Codex 或 DeepSeek Harness（dsh）。原有岗位默认继续使用 Codex。换 Agent 时可接续该岗位的进度，复盘也可以同时选取两种来源的会话。[下载 macOS 或 Windows 桌面版](https://github.com/Asher-XunZhang/sinan/releases/latest)，详见[安装、独立试用和能力范围](docs/desktop.md)。

## 参与项目

[开发与测试](CONTRIBUTING.md) · [版本记录](CHANGELOG.md) · [图标源文件](ui/sinan.svg) · [安全与隐私](SECURITY.md)

司南采用 [MIT 许可](LICENSE)。组织调度借鉴了 [Paperclip](https://github.com/paperclipai/paperclip)，分工与复核参考了 [Edict](https://github.com/cft0808/edict)。组织图使用 [React Flow](https://github.com/xyflow/xyflow)。中文编辑规则基于 [Humanizer-zh](https://github.com/op7418/Humanizer-zh)，随插件保留[原许可](plugins/codex-council/skills/humanizer-zh/LICENSE)。界面依赖的许可见[第三方声明](plugins/codex-council/THIRD_PARTY_NOTICES.txt)。

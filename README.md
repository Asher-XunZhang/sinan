<p align="center">
  <img src="docs/media/sinan.png" width="76" height="76" alt="司南">
</p>
<h1 align="center">司南 · Sinan</h1>
<p align="center"><strong>一个人，也能带一支会分工、会验收、会复盘的 AI 团队。</strong></p>
<p align="center">
  <a href="https://github.com/Asher-XunZhang/sinan/releases/download/v0.9.3/Sinan-0.9.3-macOS-arm64.zip"><strong>下载 macOS 版</strong></a>　·　<a href="https://github.com/Asher-XunZhang/sinan/releases/download/v0.9.3/Sinan-0.9.3-Windows-x64.zip"><strong>下载 Windows 版</strong></a>　·　<a href="https://github.com/Asher-XunZhang/sinan/releases/download/v0.9.3/sinan-0.9.3.zip"><strong>Codex 插件与源码</strong></a>
</p>
<p align="center">
  <a href="#快速开始">快速开始</a>　·　<a href="docs/guide.md">使用指南</a>　·　<a href="https://github.com/Asher-XunZhang/sinan/releases/tag/v0.9.3">v0.9.3 发布说明</a>　·　<a href="LICENSE">MIT</a>
</p>

做一个项目，你要在几个 AI 对话里来回复制需求、代码和测试结果？用司南，可以在同一条对话里把活交给整个团队。

> 先停下发布。前端复现登录异常，后端核对两个版本的差异。查清楚再告诉我能不能发。

**负责人重新分工，前后端各自排查，复核人检查最新结果。** 你能看到谁在处理、哪里卡住、还差哪项决定。司南运行在本机，桌面端和 Codex 插件可以共用同一套组织和项目。

![在角色对话里暂停原计划，查看前后端的新分工和讨论](docs/media/switch-plan.gif)

<p align="center"><sub>操作演示使用示例组织与模拟任务。</sub></p>

## 把项目交给司南，哪些事可以少操心？

### 换了 Agent，不用从头讲一遍

后端工程师用 **Codex** 定位了问题，换 **DeepSeek Harness（dsh）** 修改代码，再切回 Codex。司南会把中间改过什么、跑过哪些测试、还有什么没验证交接给同一岗位。前端和复核人各自保留工作记录。

在原对话继续派工，团队接着上次的进度做。另开对话，旧任务的消息不会自动带过去。能否续接原生会话取决于项目、账号和授权。[了解跨 Agent 交接](docs/agent-sessions.md)

### 谁写的，谁验的，验的是哪一版

工程师修复登录后，测试人员独立复现。假如修完又改了代码，旧版的通过记录不能替新版放行。负责人可以直接检查复核证据，把精力放在跨模块影响和遗留风险上。

新项目默认由组织按任务安排复核，执行人不能验收自己的交付。现有项目可在「项目设置 → 技术复核」切换。缺少独立复核人时，组织可以提议调整职责或增岗。关闭「自动调整架构」后，调整方案由你决定是否采纳。[查看分工和复核规则](docs/guide.md#由组织安排复核)

![司南桌面版的公司示例组织，实线表示直属关系，虚线表示跨部门项目协作](docs/media/desktop-organization.png)

### 几个项目等你拍板，在一处处理

在「CEO 办公室 → 待我决策」先处理最急的事。同一任务的问题依次出现，你可以当场答复，也能稍后再办。离开主窗口后，贴在屏幕边缘的迷你罗盘会显示待决策数和执行中的对话数。

临时叫停也能从原对话复工。假如工程师已交付，复核人只查了一半，点「复工」就能确认由谁接着查。[桌面操作与快捷键](docs/desktop.md)

### 两个功能都要后端，谁先做？

接口和回放能分开写时，同一个岗位可以派出两个实例。点开组织图里的编号，就能分别看进度、追问或暂停。遇到共享文件冲突，司南会拦下冲突的改动。[查看并行条件](docs/parallel-work.md)

### 上次漏掉的检查，下次有人记得

工程师看到接口返回 200 就报了通过，复核人却发现线上还是旧版本。下次交付时，岗位手册可以提醒他用同一请求核对状态码和版本号。打开手册，能追查这条方法的来源、谁用过、复核是否通过。

同岗实例共用一份手册，项目有各自的做法。旧任务继续使用领取时的版本。想把经验用到另一个项目，可以先检查提炼稿，指定试用范围，等独立验证通过后再启用。[方法论与版本管理](docs/role-instances.md#三层方法论)

在「组织决议 → 从对话复盘」还可以一起选取 Codex 和 dsh 的会话。默认允许本组织日后检索。取消勾选，就能让新选的材料只供本次复盘。[管理会话授权](docs/guide.md#从已有对话复盘)

### 把 token 花在能发现问题的地方

团队能共用同一份调查结果，各自核验负责的部分。[哪些汇报可以合并？](docs/self-improvement.md#每一级汇报解决什么问题)

衡量成本时，把受阻、返工、复盘和优化调用都算进去，看完成一项合格交付用了多少 token。

在「组织架构 → 系统提示词」授权**效能经理**后，司南可以根据交接记录查找重复工作。如果只是目标和分工逐字重复，程序可直接生成合并方案，省去一次模型调用。新旧版本仍须对照评测，已启用的版本可以回滚。[查看评测和实际用量](docs/guide.md#谁来维护共享提示词)

## 快速开始

### 桌面版

| 系统 | 下载与启动 |
| --- | --- |
| macOS · Apple 芯片 | 解压 [macOS arm64 版](https://github.com/Asher-XunZhang/sinan/releases/download/v0.9.3/Sinan-0.9.3-macOS-arm64.zip)，把「司南.app」拖到「应用程序」后打开。 |
| Windows · x64 | 完整解压 [Windows x64 版](https://github.com/Asher-XunZhang/sinan/releases/download/v0.9.3/Sinan-0.9.3-Windows-x64.zip)，保留整个文件夹，运行「司南.exe」。 |

桌面版自带司南后台，需另行安装所用 Agent 的命令行工具。打开「司南设置 → Agent 接入」检查命令和账号。已有岗位默认使用 Codex。要切换，在「角色对话」选中岗位，点标题栏的岗位名称，修改「接入的 Agent」。

桌面版默认沿用插件的本机服务、组织和任务。升级前请等任务结束。若仍在使用只支持 Codex 的旧后台，请先查看[服务切换与独立试用](docs/desktop.md#先选用哪份数据)。

> v0.9.3 的 Mac 版使用本地临时签名，未经 Apple 公证。Windows 版未签名，尚未在 Windows 真机上验收。[校验下载文件](https://github.com/Asher-XunZhang/sinan/releases/download/v0.9.3/SHA256SUMS.txt) · [从源码构建](docs/desktop.md#在-macos-上构建与检查)

### Codex 插件

先安装并登录支持插件和 App Server 的 Codex。Windows 用户可直接下载 [插件与源码](https://github.com/Asher-XunZhang/sinan/releases/download/v0.9.3/sinan-0.9.3.zip)，完整解压，双击 `Install-Sinan.cmd`。安装成功后会打开本机控制台。详见 [Windows 安装与升级](docs/guide.md#windows-安装)。

### 命令行安装

安装插件需要 Node.js 24 或更高版本。下载并解压源码的用户可直接在解压目录执行最后两行。仓库已包含构建好的界面，无需安装开发依赖。

```sh
git clone https://github.com/Asher-XunZhang/sinan.git
cd sinan
node tools/install.mjs
node plugins/codex-council/council.mjs start
```

安装程序会注册本地插件市场，安装司南和随附的 [humanizer-zh 中文润色技能](plugins/codex-council/skills/humanizer-zh/SKILL.md)。请保留命令行安装所用的目录，方便[后续升级](docs/guide.md#安装与开发)。重新打开 Codex，选择「司南 · Sinan」，输入“打开司南组织图”，也可以直接访问[本机控制台](http://127.0.0.1:47831)。

## 试一个只读任务

1. 在「项目 → 接入项目」选择已有目录，写下长期目标。新项目默认只读、手动运行。
2. 在「CEO 办公室」选中项目，发送下面这条消息。

   > 核对 README 的安装步骤和当前发布包。请一位成员逐项检查，另一位独立复核。列出不一致的地方，附文件路径和版本号。先不要改文件。

3. 在「角色对话」点参与者查看进度。打开「协作记录」，核对交付证据、复核人和验收结果。选中回复片段即可批注。

组织和岗位手册保存在本机。执行、复核、简报、复盘和提示词优化可能调用所选模型并产生费用。查看用量明细由本机直接统计。[安全与隐私](SECURITY.md) · [团队如何学习](docs/self-improvement.md)

## 示例与配置

<details>
<summary>展开三段操作演示（示例组织与模拟任务）</summary>

**两个部门共用一次检查**

![两位负责人协商后复用交付，各自验收](docs/media/coordination.gif)

**在组织图上调整汇报关系**

![调整前端工程师的直属关系和项目协作关系](docs/media/relationships.gif)

**从上次返工追溯岗位方法**

![打开工程师的岗位手册查看方法来源和复用记录](docs/media/learning.gif)

</details>

- 从 [公司](plugins/codex-council/templates/company.yaml)、[政府](plugins/codex-council/templates/government.yaml)、[王朝](plugins/codex-council/templates/dynasty.yaml)或[军队](plugins/codex-council/templates/military.yaml)模板开始，也可[自定义组织](docs/guide.md#自定义组织)。
- 在「司南设置 → 组织规则」维护[共同规则和逐级授权](docs/harness.md#共同规则和逐级授权)。迁移时可以[连同岗位手册一起导出](docs/guide.md#导入与导出)。
- [设置项目权限](docs/guide.md#司南设置) · [调整组织与复盘周期](docs/guide.md#调整组织结构) · [独立复核岗位缺口的实测脚本](tests/live-evolution.mjs)

## 参与项目

[反馈问题](https://github.com/Asher-XunZhang/sinan/issues) · [开发与测试](CONTRIBUTING.md) · [版本记录](CHANGELOG.md) · [图标源文件](ui/sinan.svg) · [安全与隐私](SECURITY.md)

司南采用 [MIT 许可](LICENSE)。组织调度借鉴了 [Paperclip](https://github.com/paperclipai/paperclip)，分工与复核参考了 [Edict](https://github.com/cft0808/edict)。组织图使用 [React Flow](https://github.com/xyflow/xyflow)。中文编辑规则基于 [Humanizer-zh](https://github.com/op7418/Humanizer-zh)，随插件保留[原许可](plugins/codex-council/skills/humanizer-zh/LICENSE)。界面依赖的许可见[第三方声明](plugins/codex-council/THIRD_PARTY_NOTICES.txt)。

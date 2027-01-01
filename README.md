<h1 align="center"><img src="docs/media/sinan.png" width="38" height="38" align="top" alt="司南"> 司南 · Sinan</h1>

<p align="center">
  <a href="#快速开始"><strong>下载</strong></a> · <a href="#试一个只读任务">试用</a> · <a href="docs/guide.md">使用指南</a> · <a href="#司南会怎样演进">演进方向</a>
</p>

https://github.com/user-attachments/assets/559a29f9-9be1-469c-ae0a-96830a829250

<p align="center"><sub>48 秒 · 开启声音听普通话解说 · 片中使用模拟项目</sub></p>

司南是运行在本机的 AI 组织管理平台。你定目标和权限，团队自主分工、执行和复核。**团队能根据交付结果调整岗位职责和工作方法，再用后续任务检验改进是否有效。**

## 为什么用司南

[Codex 的子 Agent](https://developers.openai.com/codex/subagents/) 和 [Claude Code 的 Agent Teams](https://code.claude.com/docs/en/agent-teams) 都能分工协作。**用司南，你可以让同一个组织跨任务积累经验，也可以更换它使用的 Agent 和模型。**

在司南里，团队成员通过 Agent 调用模型来分析问题、作出判断。Agent 管理会话、调用工具、执行任务。司南核对派工权限，把分工、交付证据和复核结果关联起来。换了工具，岗位职责和经过验证的工作方法仍然保留在你的组织里。

<picture>
  <source media="(max-width: 560px)" srcset="docs/media/sinan-coordination-narrow.svg">
  <img src="docs/media/sinan-coordination.svg" alt="司南中的团队从分工、验收到复盘，在授权范围内调整职责和方法。司南向 Agent 交代任务和约束，Agent 调用模型分析判断、使用工具执行，再将结果和证据交回。更换 Agent 或模型后，组织仍保留决策、交付记录和岗位手册。模型升级后自动评估如何精简协作是未来目标。">
</picture>

比如，有复核资格的成员都参与了这次开发，没人能独立验收。团队可以提议让另一位胜任的成员承担复核，或增设岗位。你可以亲自决定是否采纳，也可以授权组织自动采纳通过审议的方案。几个月后，你仍能查到当时为什么调整、后来由谁复核、验的是哪一版。

| 进展 | 团队能做什么 |
| --- | --- |
| [当前可用](CHANGELOG.md) | 审议岗位和职责调整。在岗位手册中保留新方法的试用和验证记录，必要时回退。 |
| [开发中](docs/product-vision.md#8-组织如何证明自己在进步) | 在单个项目内限次试行新分工，比较同类任务的质量、耗时和用量，再决定是否采纳。 |
| [未来目标](#司南会怎样演进) | 模型升级后，自动评估哪些岗位可以合并、哪些交接可以省去，保留必要的独立复核。 |

## 一次发布前的故障排查

有些问题只需要改进检查方法。假设发布前有用户反馈登录异常，你在原对话里临时调整计划。

> 暂停发布，查清登录异常。给我修复版的验证结果和发布建议，等我确认。

在这个示例里，前端复现问题，后端核对版本差异。登录请求返回了 `200`，独立复核人却发现响应来自旧版。团队给你的建议是**暂缓发布，修复版还没验过**。打开「协作记录」，就能核对分工、测试依据和待办事项。

![在角色对话里暂停原计划，查看前后端的新分工和讨论](docs/media/switch-plan.gif)

<p align="center"><sub>操作演示使用示例组织与模拟任务。</sub></p>

### 上次漏掉的检查，下次有人记得

这次靠复核人才发现验错了版本。复盘后，测试岗位可以把“用同一次请求核对状态码和服务版本”写进手册。下次试用这条方法时，测试人员在提交复核前就有机会发现问题。

<picture>
  <source media="(max-width: 560px)" srcset="docs/media/sinan-release-check-narrow.svg">
  <img src="docs/media/sinan-release-check.svg" alt="验收新版时，登录请求返回 HTTP 200，但响应来自旧版。核对版本后，团队发现需要在新版上重测。">
</picture>

你可以查到方法源于哪次返工、后来用过几次、独立复核是否通过。同一岗位的成员共享经过验证的方法，失效时可以停用或回退。要推广到其他项目，先提炼通用做法，再经授权在其他符合条件的项目独立验证。整个过程更新的是岗位手册，模型权重保持不变。

[团队怎样学习](docs/self-improvement.md) · [方法版本与跨项目复用](docs/role-instances.md#三层方法论)

### 换了 Agent，不用从头讲一遍

后端用 Codex 定位问题后，可以在原对话中改用 dsh 继续修复。司南按授权交接这个岗位做过的改动、跑过的测试和未解决的问题。接手的成员知道还要在修复版上重测。

![团队可以在 Codex 和 DeepSeek Harness（dsh）之间切换，项目决策、交付证据和岗位经验仍保留在司南](docs/media/sinan-team.svg)

当前可接入 **Codex 和 DeepSeek Harness（dsh）**，尚不支持接入 Claude Code。跨工具传递的是工作摘要，能否续接原生会话取决于项目、账号和授权。另开对话不会自动带入旧任务的消息。[了解跨 Agent 交接](docs/agent-sessions.md) · [调度和执行分别管什么](docs/desktop.md#调度和执行分别管什么)

## 什么时候值得用司南

| 你手头的工作 | 建议 |
| --- | --- |
| 问一个技术问题、改一行代码、写一次性脚本 | 直接使用熟悉的 Agent，省去协调开销。 |
| 多个模块一起改，反复转述需求、追问进度、找人复核 | 交给司南安排分工，在原对话里看进度、调整计划、查验收结果。 |
| 长期维护项目，常要追溯旧决策或避免重复返工 | 用司南保留交付依据和岗位经验，让后续任务有据可查。 |

分工、复核和复盘可能增加等待时间和模型费用。可以先试一个熟悉的任务，把返工和复核都算上，比较交付质量、总耗时、Token 用量以及你亲自介入的次数。

## 快速开始

从右上角的「外观与主题」选择工作简报、协作现场、快速委托或工作收件箱。用量图标可查看各项目和 Agent 的消耗，详见[首页、外观与用量](docs/guide.md#首页外观与用量)。

[最新发布说明](https://github.com/Asher-XunZhang/sinan/releases/latest) · [Codex 插件与源码](https://github.com/Asher-XunZhang/sinan/releases/download/v0.12.2/sinan-0.12.2.zip) · [MIT 许可](LICENSE)

### 桌面版

| 系统 | 下载与启动 |
| --- | --- |
| macOS · Apple 芯片 | 解压 [macOS arm64 版](https://github.com/Asher-XunZhang/sinan/releases/download/v0.12.2/Sinan-0.12.2-macOS-arm64.zip)，把「司南.app」拖到「应用程序」后打开。 |
| Windows · x64 | 完整解压 [Windows x64 版](https://github.com/Asher-XunZhang/sinan/releases/download/v0.12.2/Sinan-0.12.2-Windows-x64.zip)，保留整个文件夹，运行「司南.exe」。 |

桌面版自带司南后台，需另行安装所用 Agent 的命令行工具。打开「司南设置 → Agent 接入」检查命令和账号。已有岗位默认使用 Codex。要切换，在「角色对话」选中岗位，点标题栏的岗位名称，修改「接入的 Agent」。

桌面版默认沿用插件的本机服务、组织和任务。升级前请等任务结束。若仍在使用只支持 Codex 的旧后台，请先查看[服务切换与独立试用](docs/desktop.md#先选用哪份数据)。

> Mac 版使用本地临时签名，未经 Apple 公证。Windows 版未签名。[校验下载文件](https://github.com/Asher-XunZhang/sinan/releases/download/v0.12.2/SHA256SUMS.txt) · [从源码构建](docs/desktop.md#在-macos-上构建与检查)

### Codex 插件

先安装并登录支持插件和 App Server 的 Codex。Windows 用户可直接下载 [插件与源码](https://github.com/Asher-XunZhang/sinan/releases/download/v0.12.2/sinan-0.12.2.zip)，完整解压，双击 `Install-Sinan.cmd`。安装成功后会打开本机控制台。详见 [Windows 安装与升级](docs/guide.md#windows-安装)。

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

只读任务也会调用模型。组织和岗位手册保存在本机，所选 Agent 会按配置把任务所需的内容发给模型服务。执行、复核、简报、复盘和提示词优化均可能产生费用。用量明细由本机统计。[安全与隐私](SECURITY.md)

## 把项目交给司南，哪些事可以少操心？

![司南桌面版的公司示例组织，实线表示直属关系，虚线表示跨部门项目协作](docs/media/desktop-organization.png)

### 几个项目等你拍板，在一处处理

在「CEO 办公室 → 待我决策」先处理最急的事。同一任务的问题依次出现，你可以当场答复，也能稍后再办。离开主窗口后，贴在屏幕边缘的迷你罗盘会显示待决策数和执行中的对话数。

临时叫停也能从原对话复工。假如工程师已交付，复核人只查了一半，点「复工」就能确认由谁接着查。[桌面操作与快捷键](docs/desktop.md)

### 两个功能都要后端，谁先做？

接口和回放能分开写、名额和工作目录允许时，同一个岗位可以派出两个实例。点开组织图里的编号，就能分别看进度、追问或暂停。合入独立工作副本时，司南会检查文件冲突。两人都要改同一份数据库时，仍需安排写入顺序。[查看并行条件](docs/parallel-work.md)

### 谁写的，谁验的，验的是哪一版

新项目默认由组织按任务安排复核，执行人不能验收自己的交付。现有项目可在「项目设置 → 技术复核」切换。缺少独立复核人时，组织可以提议调整职责或增岗。关闭「自动调整架构」后，调整方案由你决定是否采纳。[查看分工和复核规则](docs/guide.md#由组织安排复核)

### 哪些历史对话可以用来复盘

在「组织决议 → 从对话复盘」可以一起选取 Codex 和 dsh 的会话。默认允许本组织日后检索。取消勾选，就能让新选的材料只供本次复盘。岗位手册更新后，已领取的任务仍沿用原版本。[管理会话授权](docs/guide.md#从已有对话复盘)

### 把 Token 花在能发现问题的地方

团队能共用同一份调查结果，各自核验负责的部分。[哪些汇报可以合并？](docs/self-improvement.md#每一级汇报解决什么问题)

衡量成本时，把受阻、返工、复盘和优化调用都算进去，看完成一项合格交付用了多少 Token。

**改了做法，下一单真的更好吗？** 最高负责人默认维护共享提示词，也可以委派给其他成员。司南用同一组案例比较不同做法，再用后续同类交付核对质量、耗时和 Token。自动启用的方案出现漏检或反复退回时，可以回到上一版。[查看评测和实际用量](docs/guide.md#谁来维护共享提示词)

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

## 司南会怎样演进

**如果明天一个 Agent 就能承担今天五个岗位的工作呢？** 司南应该帮你减少交接，保留必要的独立复核。让团队学会精简分工，和让它按需增加成员同样重要。

![司南的演进方向。先核对交付版本与证据，再试验不同分工、比较质量与成本，最终在用户授权内长期统筹多个项目和预算](docs/media/sinan-evolution.svg)

今天，你可以从协作记录查到交付版本和复核依据。接下来，我们希望团队在模型升级后，能用同类任务比较单个 Agent 和多人协作的效果，在质量达标的前提下选择耗时、费用和人工干预更少的方案。效果变差时，能退回原方案。

长期目标是让团队在你的预算和授权内持续经营多个项目，跟进反馈、安排优先级、验证改进。重大取舍由你决定。

[阅读完整的产品定位与演进方向](docs/product-vision.md) · [核对已发布功能](CHANGELOG.md)

## 参与项目

[反馈问题](https://github.com/Asher-XunZhang/sinan/issues) · [开发与测试](CONTRIBUTING.md) · [版本记录](CHANGELOG.md) · [图标源文件](ui/sinan.svg) · [安全与隐私](SECURITY.md)

司南采用 [MIT 许可](LICENSE)。组织调度借鉴了 [Paperclip](https://github.com/paperclipai/paperclip)，分工与复核参考了 [Edict](https://github.com/cft0808/edict)。组织图使用 [React Flow](https://github.com/xyflow/xyflow)。中文编辑规则基于 [Humanizer-zh](https://github.com/op7418/Humanizer-zh)，随插件保留[原许可](plugins/codex-council/skills/humanizer-zh/LICENSE)。界面依赖的许可见[第三方声明](plugins/codex-council/THIRD_PARTY_NOTICES.txt)。

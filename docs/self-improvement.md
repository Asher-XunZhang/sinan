# 司南怎样从任务中学习

司南把经验保存在组织内的岗位手册里。每次任务结束后，参与者核对结果。下一次遇到相似任务，角色会看到适用的方法、需要避开的情况和以往的复核意见。用户可以在「CEO 办公室」按项目查看返工和复用情况，在「岗位手册」查看每个版本的依据。学习发生在任务调度、提示词和手册上，模型权重保持不变。

所有岗位都参与用量复盘。最高负责人还会结合指令送达、会议结果和后续返工，改进响应方式。其他岗位经授权后也可提出自己的响应方法。查看[共同执行规则、用量统计和适用范围](harness.md)。

## 复盘体验的设计依据

- **让用户决定哪些事可以自动进行。** [Apple 的设计原则](https://developer.apple.com/design/human-interface-guidelines/design-principles)强调用户自主权和出错后的恢复。复盘的首要目标是让岗位从证据中学习。新方法先试用，验证前保留旧版。组织调整会影响其他人，单独选择是否审议、通过后是否自动执行。验收时让组织提案未通过，检查岗位仍能使用新方法。
- **把需要判断的偏好留给用户。** [Linear 设计团队关于设置的讨论](https://linear.app/now/settings-are-not-a-design-failure)区分产品应提供的默认行为和因人而异的选择。司南沿用已有复盘间隔，另提供三种判断方式，并在选中时说明额外调用。关闭定期复盘后，界面隐藏间隔和判断人。验收时检查切换、保存、恢复设置以及实际调用次数。
- **先显示用户用来做决定的信息。** [Linear 对信息密度和视觉层级的处理](https://linear.app/now/behind-the-latest-design-refresh)和 [Apple 的列表与表格指南](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables)启发了两处设计。用量先显示本次总数，展开后再对照历史任务。已复盘会话在宽窗口按列对齐，窄窗口将时间、次数和结果排在标题下方。验收时用长标题、键盘选择和窄窗口检查可读性，并核对展开用量不会调用模型。
- **把查找历史和授予权限分开。** [VS Code 的会话历史文档](https://code.visualstudio.com/docs/agents/run/sessions/session-history)说明了会话同步和模型上下文的不同作用。司南在本地保存已复盘会话索引，重新复盘默认仅使用本次选择。验收时核对再次学习后仍保留原有检索权限范围，重复的方法只保留一份。

## 从一次返工到下一次交付

假设工程师第一次核对文件时漏查了末尾换行。复核人指出遗漏，工程师返工后通过验收。司南记录这次返工，把“检查最后一个字节”列为候选做法。后续任务实际采用、一次交付通过复核，才算取得一次正面证据。若检查时工具无法启动，应记录环境问题，暂缓评价这个方法。

同一套流程适用于内置模板、空白组织和 YAML 创建的角色。单人组织也能保留经验和试用方法。没有其他角色复核时，执行方法仍待验证。组织复盘表决需要至少两位决策成员。关闭定期组织复盘后，日常任务继续积累岗位经验。

## 怎样比较同类技能

[Anthropic 的工程实践](https://www.anthropic.com/engineering/building-effective-agents)提醒开发者衡量多阶段方案的时延与成本。司南在本地给可比技能排序，不为了选方法再问一次模型。先按任务相关性、验证情况和反例筛选。只在适用条件、不适用情况、验收要求、使用范围和成功次数相同，且没有失败记录的正式技能之间比较。

每种技能取同一岗位、项目、阶段、模型和推理档位最近三个不同任务的记录。三次都要通过，耗时和用量都有记录。只有某种方法在两项中位数上都不劣于其他方法且至少一项更好，才会提前。若快慢和用量各有取舍，或存在返工、数据不完整，保留原顺序。该规则只影响推荐位置，不能改变审批、独立复核和验证门槛。单人组织可以积累方法论和技能，没有独立复核的结果不算通过验证。

[回放测试](../tests/learning.test.mjs)覆盖四种内置架构、单人和自定义组织。回放验证程序如何选取方法，不代表真实任务的准确率、时延或用量已经改善。

## 参考了哪些开源实现

下表按一项经验从提出到验证的顺序列出改动。链接指向参考项目的实现或维护者文档。司南沿用自己的调度器和 SQLite 存储，无需安装这些项目。

| 环节 | 开源参考 | 司南的处理 |
| --- | --- | --- |
| 1. 整理手册 | [Hermes Agent 的经验积累](https://github.com/NousResearch/hermes-agent) | 同一岗位、阶段和范围内，统一文本格式后比较条件、例外、步骤和验收标准，合并完全相同的记录。 |
| 2. 候选试用 | [DSPy 的 GEPA 优化流程](https://github.com/stanfordnlp/dspy/blob/main/docs/docs/getting-started/gepa-optimization.md) | 提出方法的任务不计成绩。后续任务必须收到并报告实际采用的 ID 才能计分。同一方法每项任务只计一次。 |
| 3. 选择相关方法 | [Deep Agents 的技能加载](https://github.com/langchain-ai/deepagents/blob/main/libs/deepagents/deepagents/middleware/skills.py) | 先按岗位、职责、阶段和项目筛选，再根据任务与适用条件的词语重合度、历史结果排序。只把选中的方法正文加入提示词。 |
| 4. 保留失败反馈 | [Reflexion 的反思记录](https://github.com/noahshinn/reflexion/blob/main/alfworld_runs/generate_reflections.py) | 优先保留同项目最新反馈和一次返工或受阻的记录，提醒角色核对上次遗漏。 |
| 5. 限制输入长度 | [Agent Skills 的按需加载规范](https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx) | 每个岗位每阶段最多载入 5 条方法、2 条反馈，序列化后的手册输入最多 4800 个 UTF-16 代码单元。同一会话重复进入该阶段时复用已有上下文。 |
| 6. 独立复核 | [GEPA 的文本反馈](https://github.com/stanfordnlp/dspy/blob/main/dspy/teleprompt/gepa/gepa.py) | 复核人对照实际产物和验收标准给出具体理由。执行方法还需在两项不同任务中获得通用性认可，才可跨项目推荐。 |
| 7. 返工归因 | [TextGrad 的文字评价](https://github.com/zou-group/textgrad) | 复盘同时看到首次退回理由和最终结果。返工后完成不算一次通过。同一方法在多个分支使用时，保留失败证据。 |
| 8. 保留旧版与回退 | [autoresearch 的实验取舍](https://github.com/karpathy/autoresearch/blob/master/program.md) | 替换有成功记录的方法需要新版通过两项后续任务，中途失败则重新累计。连续两次验证失败暂停新版，保留的旧版重新参与检索。 |
| 9. 记录效果 | [Anthropic 的技能评测统计](https://github.com/anthropics/skills/blob/main/skills/skill-creator/scripts/aggregate_benchmark.py) | 记录步骤耗时、模型和可用的 token 数。办公室把最近最多 12 项有学习记录的任务按结束时间分成等量两组，展示完成、返工、复用、通过试用和回退次数。 |
| 10. 固定用例回放 | [Anthropic 的技能评测流程](https://github.com/anthropics/skills/blob/main/skills/skill-creator/SKILL.md) | 固定岗位和任务序列，检查首次提出、新版试用、原版保留和失败回退。另用三份不同订单检验真实复用。 |
| 11. 识别运行条件 | [Harbor 的执行、验证与异常记录](https://github.com/Harbor-Framework/harbor/blob/main/src/harbor/models/trial/result.py) | 区分交付问题、环境限制和外部依赖。仅因后两项受阻时，该执行步骤不扣方法分，也不产生新方法。阻塞原因由角色根据证据报告，可在步骤原文中复查。 |
| 12. 避免误用 | [技能触发条件与反例](https://github.com/anthropics/skills/blob/main/skills/skill-creator/SKILL.md) | 除了适用条件，还可写入不适用情形。执行人先核对两者，不适用时跳过。复核人也能看到这些限制。 |
| 13. 改进组织分工 | [Agent Lightning 的任务评测](https://github.com/microsoft/agent-lightning/tree/main/skills) | 组织复盘根据近期表现和至多 16 条岗位记录检查反复出现的问题。方法须关联原任务、角色和阶段，独立试用。 |
| 14. 从历史对话学习 | [Hermes Agent 的技能学习](https://github.com/NousResearch/hermes-agent) 与 [LangMem 的记忆作用域](https://langchain-ai.github.io/langmem/reference/memory/) | 各岗位分别从选定会话提出方法。司南按组织、岗位和适用范围保存，保留来源，不改全局技能或模型权重。 |
| 15. 试用新版本 | [GEPA 的反思与评估](https://github.com/gepa-ai/gepa) | 依据失败记录提出修订，用后续任务验证。保留原有版本比较规则，未引入额外的候选搜索轮次。 |
| 16. 决定何时复盘 | [LangGraph 的条件路由与并行工作流](https://docs.langchain.com/oss/python/langgraph/workflows-agents) | 汇报或岗位复盘返回结构化判断，由调度器校验并决定是否入队。只有轮值成员缺少可复用的轮次时才单独判断。 |

## 怎样验证

在仓库根目录运行以下命令。前两项使用固定输入，带 `live` 的测试会调用已登录的 Codex 并消耗模型用量。真实测试使用独立临时组织，不修改现有项目。

| 命令 | 检查重点 |
| --- | --- |
| `node --test tests/learning.test.mjs` | 组织隔离、候选与旧版、返工、回退、环境故障、输入长度和出处 |
| `node --test tests/council.test.mjs` | 真实调度与存储、模拟模型答复、组织表决到下一次实际试用的全过程 |
| `node tests/live-learning.mjs` | 三份订单依次合计 48、70、62。第二轮试用第一轮的方法，第三轮检查复用后能否减少重复总结，再观察组织复盘。 |
| `node tests/live-switch.mjs` | 验证负责人判断、旧任务退出、相关角色会议、新任务交付、指令响应复盘和立即终止。 |
| `node tests/live.mjs` | 读取临时文件、独立核对字节、分阶段复盘和下一轮复用 |
| `node tests/live-authority.mjs` | 最高负责人授权与撤权，获授权成员增设岗位、调整汇报线、合并岗位和交接项目 |
| `node tests/live-evolution.mjs` | 只给独立核实周报的业务需求，检查角色是否主动补足团队能力、下一轮能否调动新增岗位 |

评估实际收益时，优先比较同一项目、难度和验收标准接近的任务。观察返工是否减少、复核结果是否稳定，再看耗时和用量。固定用例可以验证学习机制，真实复用能证明经验进入下一轮。两者都不能单独证明长期提速，也不能保证每次修订都优于旧版。

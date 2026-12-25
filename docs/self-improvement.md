# 司南怎样从任务中学习

司南把经验保存在组织内的岗位手册里。每次任务结束后，参与者核对结果。下一次遇到相似任务，角色会看到适用的方法、需要避开的情况和以往的复核意见。用户可以在「CEO 办公室」按项目查看返工和复用情况，在「岗位手册」查看每个版本的依据。学习发生在任务调度、提示词和手册上，模型权重保持不变。

所有岗位都参与用量复盘。最高负责人还会结合指令送达、会议结果和后续返工，改进响应方式。其他岗位经授权后也可提出自己的响应方法。查看[共同执行规则、用量统计和适用范围](harness.md)。

## 组织怎样改进分工和复核

先分清要改进的对象。某次发布漏查了版本号，可以让岗位试用一条检查方法。若每次交付都在等同一位复核人，就要看任务依赖、授权和实际排队时间，再判断是否调整分工。这两种改进可以分别验证。方法试用成功，不能据此断定整个团队需要增员。

评估时，把同类任务的交付质量、总耗时、模型用量和用户介入次数放在一起看。模型升级后，也值得重新检查哪些交接可以省去。[产品定位文档](product-vision.md#8-组织如何证明自己在进步)说明评估原则。当前源码支持[单个项目的分工试验与撤回](organization-relations.md#如何试验和撤回)。现有记录能统计指令条数，用户花在理解问题和做决定上的时间还要另行观察。

在「角色对话」打开一个已结束的项目任务，展开「协作记录」。先看这项交付由谁负责、谁实际执行、谁核实了哪些证据，再看是否返工、哪些指令没有确认落实。发现分错了人、检查有遗漏或重复，可以在「分工反馈与复核意见」里说明。反馈可以改，也可以撤回。删除任务后，后续协作比较不再使用该样本，已经形成的岗位方法仍按手册管理。

### 谁来交付

司南从任务开始时的组织关系和项目授权中找候选人。每项交付有一位负责人。部门负责人可以将具体工作交给成员，指定项目经理的项目由项目经理验收。角色会看到不同选人方案需要谁复核，比较以往的结果、岗位职责、当前负荷和依赖，再决定本次做法。岗位名和模板名不参与选择。负责人也可以承担符合自己职责的工作，前提是项目允许，且不与独立复核冲突。

### 哪些检查可以合并

执行人提供来源、核验结果和缺口。复核人按风险、历史遗漏和证据时效选择全面复算、针对变更核验或其他独立检查。无论选择哪种，都要核实关键结论和必查项。项目指定的复核人、审计、项目经理验收和最高负责人汇报仍须保留。单人组织可以积累经验，不能把自查算作独立复核。

在固定复核的逐级派工中，如果同一负责人对同一成员的上一次同类交付已完成独立复核和验收，并且有通过依据，这次就可以考虑在同一轮完成两项判断。复核人需另写验收结论，也可留空，随后单独验收。发生返工、存在多分支、额外复核或审计、项目经理、协调冲突、任务内新消息或未覆盖项时，保留单独验收。模型不能借此免除核验。

### 每一级汇报解决什么问题

一份交付向上走一层，应该多回答一个问题。以发版为例，工程师能证明补丁修复了登录，测试人员能证明清空缓存后仍能登录。项目负责人还要判断旧客户端能否配合新接口上线。三份结论不同，即使都写着“通过”，也各有用处。

| 环节 | 需要保留的判断 | 可以省下的工作 |
| --- | --- | --- |
| 执行人交付 | 改动范围、具体版本、复现步骤和未覆盖项 | 多个部门向同一人索取同一份材料时，共用一次调查 |
| 独立复核与指定审计 | 复现关键路径、找反例、检查修正后的最新版本。审计按授权另作判断 | 已有可靠记录时按变化和风险选取检查范围，避免照抄执行人的结论 |
| 直属负责人验收 | 多分支接口是否一致，失败是否影响其他交付，谁能解决分歧 | 符合上节条件的单项交付，可以由同一人同轮作出复核和验收两项判断 |
| 项目负责人验收 | 业务目标是否全部满足，依赖是否齐全，能否放行下游 | 直接引用技术证据，常规测试不必从头再跑 |
| 最高负责人汇报 | 能交付什么，哪些事项还受阻，需要用户做什么决定 | 交付路径与剩余风险说清楚即可，完整经过留在协作记录 |

**当前实现。** [直接指派](../plugins/codex-council/lib/execution.mjs)和[逐级派工](../plugins/codex-council/lib/hierarchy.mjs)走不同路径。指定项目负责人时仍须项目验收。按任务安排复核时，总监可依据测试人员的证据判断风险，目前仍单独验收。[同轮验收条件](../plugins/codex-council/lib/collaboration.mjs)只适用于部分固定复核任务。没有自动跳过所有中间层。[最终检查](../plugins/codex-council/lib/harness.mjs)逐项核对最后一次交付后的必审记录，上级摘要不能补齐缺失的核验。

**怎样判断多花的 token 是否值得。** 让不同角色先独立查证，只有结论冲突或证据不足时再围绕分歧讨论。把正确拦截、误退和放行后才发现的缺陷分开统计。漏检应按已知缺陷或后续实际发现来核对，不能从零返工反推零漏检。比较方案时，使用同一批带有已知问题和正常样本的任务，固定验收标准，统计从第一次执行到最终合格的全部用量，另看严重缺陷、等待时间和后续修复成本。不能为了测算开销而在真实交付中撤掉必审。

[多角色讨论研究](https://arxiv.org/abs/2305.14325)在部分推理任务上观察到改进。[区分独立投票和讨论的对照实验](https://arxiv.org/abs/2508.17536)发现，多数收益也可能来自独立作答。[多 Agent 协作研究](https://arxiv.org/abs/2512.08296)显示，任务能否并行拆分会影响结果。这些研究支持按任务选择协作方式，不能用来估算司南的漏检率。司南使用[分工、核验与迭代反馈](https://www.anthropic.com/research/building-effective-agents)，日常复核属于执行时的协作。岗位手册和提示词会更新，当前没有用奖励训练决策策略。

### 用后续结果检验经验

岗位可以从相似目标中找回返工教训和交接记录，最多取最近 24 项。评估分工和提示词效果时，司南还会核对组织、项目、职责、权限、模型、复核安排和项目验收配置。两次委托要有相同的完整目标，或在同一版项目验收配置中属于同一用例。仅凭措辞相似，无法证明新分工更快或更省。

例如，“修复账单导出中重复订单被重复计费的问题”和“导出对账单时，订单号相同的记录只算一笔”可以共用下列验收用例。在项目根目录的 `sinan.harness.json` 中按需设置 `comparisonCases`。已有配置请保留原有必验项。

```json
{
  "version": 1,
  "checks": { "entry": "相同订单号只计费一次" },
  "comparisonCases": [
    {
      "id": "invoice-export",
      "goals": [
        "修复账单导出中重复订单被重复计费的问题",
        "导出对账单时，订单号相同的记录只算一笔"
      ]
    }
  ]
}
```

每组有唯一编号，至少两种完整说法。各组不能重复收录同一目标。只把工作量和验收要求相当的说法列在一起。司南在开工时记录匹配的编号和配置摘要，不会自动推断任意两句话的含义相同，也不会追认旧记录。修改配置后，从新版开始积累对照样本。

如果要求中另加“并迁移全部历史账目”，这条委托不再匹配上面的用例。带有附件、执行中收到用户追加指令、改派或复工时，原始目标也不足以说明实际工作量。司南保留这些任务的记录，把未匹配的试验结果排除在对照统计之外，并暂缓采纳。单纯询问进度不影响比较。即便目标完全相同，实际数据量仍可能变化，负责人还需检查交付和复核依据。

这一做法借鉴了 [LangSmith 的数据集版本](https://docs.langchain.com/langsmith/manage-datasets)、[Orca 的场景评测](https://github.com/stablyai/orca/blob/e1f82b3c2c7d781ef2604538f1fc0d12dbfc29f1/src/cli/bot-orchestration-eval/bot-orchestration-eval-scenarios.ts#L82-L108)和 [SWE-bench 对跳过检查的处理](https://github.com/SWE-bench/SWE-bench/blob/main/tests/test_grading_skipped.py)。司南在本机对照已记录的用例与结果，无需为每次匹配调用模型。

在「项目 → 分工试验」中，司南参考 [LangSmith 逐例比较实验的方式](https://docs.langchain.com/langsmith/compare-experiment-results)，对同一用例的原分工和本次分工分别统计。每条原始记录在同一组只计一次。结果也会提供给复盘和表决，写入决议前会重新核对。

- 首次通过指完成交付、通过独立复核且没有返工。任一用例首次通过率下降，其他用例省下的 Token 也无法抵消。漏检、指令遗漏、复核缺口和用量不完整都会阻止采纳。
- 每次交付的用量包含可归属的派工、讨论、实施、返工、复核和岗位复盘。相同会话中同一轮调用只计一次。耗时按开工至汇报计算，缺少汇报时间时用任务记录的执行时长。Token 数不能直接换算为费用。
- 任一用例只有退步，或所有用例均无改善时，保留原分工。如果速度、用量和质量各有得失，由决策角色按事先约定的标准权衡。单次改善只说明这组样本的结果。采纳后继续检查后续任务，出现退步或证据失效会暂停对新任务套用该方案，保留原决议。

日常派工建议另有要求。同一分工和复核方案在两项不同任务中通过验证后，才列为有依据的参考。实际返工、交付受阻或收到纠正后暂停推荐这套方案，后续重新累计。没有独立验证或用户核实、指令送达不明、外部环境受阻等样本不计作通过。复核人正确找出问题时，保留发现和纠正过程，不把退回等同于复核失误。

各方案都有三次完整的通过记录时，比较最近三次任务用时和 token 总数的中位数。只有在两项都不差、至少一项更好时，才按成本优先推荐。司南在任务开始时保留当时的参考方案，用后续实际执行与核验记录检验它。任务不能用自己的结果为自己提供推荐依据。「协作记录」显示沿用相同方案的次数、一次通过、有问题和待核实的数量。相同方案可能由岗位独立选出，不能据此推断推荐产生了多少收益。

### 会话复用与用量

同一任务、同一岗位的同一个 Codex 线程中，只省略此前成功送达且没有变化的背景。复用前检查线程、工作目录、权限、模型、组织规则版本和实际文本。线程压缩、调用失败或条件变化后重新提供所需背景。新指令、当次交付和核验要求每轮照常发送。近期任务改用简短索引。

筛选、比较和展示不额外调用模型。交付和复核所需的证据、反馈与历史仍占用上下文。节省的背景字符按 UTF-16 代码单元计数。缓存输入由 Codex 用量事件报告，已含在输入总数内。统计断档时不向相邻轮次分摊，不用字符数估算实际 token 收益。

### 本次验收与设计依据

| 验收 | 观察到的结果 |
| --- | --- |
| 两个相同的自定义组织，各核算三张账单 | 首轮之后只给一次不同的岗位偏好。东组沿用原执行人并合并验收，西组换人并保留单独验收。六次合计都正确。东组总用量从 178,554 降到 149,147，西组从 177,117 增到 200,055。账单和上下文有变化，无法把差异全归因于验收方式。 |
| 无用户偏好的独立对照 | 只把一组首轮交付替换成重复计费的错误样本，其他阶段由真实模型执行。复核发现多计 31 元，退回后从 79 修正为 48。次轮换了执行人，保留单独验收。另一组沿用原执行人并同轮验收。两组都正确得到 70。这个结果不能证明换人一定更好。 |
| 同一份 48 项清单，只变更第 17 项 | 固定历史、交付和汇报，只让两组复核人实际调用模型。历史准确的一组比对差异并用归档合计复算，有过漏检反馈的一组重新计算新旧两版。均得到 3872。两次复核分别用了 18,201 和 18,253 tokens，差距很小。 |

以上是开发期间隔离环境的单次观察。复跑时模型可以作出其他选择。自动回放还覆盖内置组织、单人、自定义和矩阵关系，验证改权限后重新判断、缺少证据时回退、并行分支保留验收和用量缺失处理。

- [GitLab 的单一负责人实践](https://handbook.gitlab.com/handbook/people-group/directly-responsible-individuals/)帮助区分交付责任和具体执行。[Google 的代码审查指南](https://google.github.io/eng-practices/review/reviewer/looking-for.html)强调明确核验内容。司南把两者用到每项交付，并保留用户配置的复核关系。
- [GEPA](https://github.com/gepa-ai/gepa)和 [Anthropic 的智能体评测实践](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)启发了反例回看、多指标比较和结果验证。这里利用已有任务做比较，无需为了搜索方案额外重跑真实业务。
- [上下文工程实践](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)和 [Codex App Server 的线程事件](https://developers.openai.com/codex/app-server/)用于确定可以复用的内容以及何时必须补发。测试模拟压缩和中断，真实运行核对用量事件。
- 参考 [Apple 的反馈指南](https://developer.apple.com/design/human-interface-guidelines/feedback)和 [Linear 的信息层次设计](https://linear.app/now/behind-the-latest-design-refresh)，把依据和可撤回的反馈放在任务附近，默认收起明细。界面检查覆盖桌面和 390 像素窄窗口。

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
| 6. 独立复核 | [GEPA 的文本反馈](https://github.com/stanfordnlp/dspy/blob/main/dspy/teleprompt/gepa/gepa.py) | 复核人对照实际产物和验收标准给出具体理由。跨项目的提炼稿还需在获准的目标项目独立验证，来源项目的成功不能代替验证。 |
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

在仓库根目录运行以下命令。带 `live` 的测试会调用已登录的 Codex 并消耗模型用量。真实测试使用独立临时组织，不修改现有项目。

| 命令 | 检查重点 |
| --- | --- |
| `node --test tests/learning.test.mjs` | 组织隔离、候选与旧版、返工、回退、环境故障、输入长度和出处 |
| `node --test tests/council.test.mjs` | 真实调度与存储、模拟模型答复、组织表决到下一次实际试用的全过程 |
| `node tests/live-learning.mjs` | 三份订单依次合计 48、70、62。第二轮试用第一轮的方法，第三轮检查复用后能否减少重复总结，再观察组织复盘。 |
| `node --test tests/cooperation.test.mjs tests/council.test.mjs` | 各种架构下的分工、复核、验收和历史比较，以及线程压缩与用量。 |
| `node tests/live-cooperation.mjs` | 两组真实模型三轮比较，仅第一轮结束后给出不同岗位偏好。 |
| `SINAN_INJECT_GAP=1 node tests/live-cooperation.mjs` | 两组两轮，仅替换一份错误交付，不给偏好，观察退回和下一次安排。 |
| `node tests/live-review.mjs` | 仅复核人调用真实模型，对照两种历史下的复核方法。 |
| `node tests/live-switch.mjs` | 验证负责人判断、旧任务退出、相关角色会议、新任务交付、指令响应复盘和立即终止。 |
| `node tests/live.mjs` | 读取临时文件、独立核对字节、分阶段复盘和下一轮复用 |
| `node tests/live-authority.mjs` | 最高负责人授权与撤权，获授权成员增设岗位、调整汇报线、合并岗位和交接项目 |
| `node tests/live-evolution.mjs` | 只给独立核实周报的业务需求，检查角色是否主动补足团队能力、下一轮能否调动新增岗位 |

评估实际收益时，优先比较同一项目、难度和验收标准接近的任务。观察返工是否减少、复核结果是否稳定，再看耗时和用量。固定用例可以验证学习机制，真实复用能证明经验进入下一轮。两者都不能单独证明长期提速，也不能保证每次修订都优于旧版。

## 提示词优化与复工的设计依据

执行人和复核人可能各自做对了工作，却在交接时缺少版本或证据。原先同一对岗位连续退回两次、两对岗位各退回一次、另有指令未送达这三组样本会生成相同的优化输入。现在先在本地核对交付和回执，再决定要不要让模型改写。运行中的任务和优化器分开，生成阶段只接收统计、匿名交付记录、当前方法及受限的评测历史。项目原文片段须单独授权，仅用于本轮评测。

| 借鉴的机制 | 司南如何采用 | 边界与验收 |
| --- | --- | --- |
| [MAPRO 第 3 节](https://aclanthology.org/2026.findings-eacl.233.pdf)区分岗位表现和交接效果。[MAS-PromptBench 适配说明](https://github.com/juyangbai/MAS-PromptBench/blob/ca336b14bed6d8be963914f36495ad309f332eb0/optimizers/mapro/regime.py#L80-L100)记录了工程简化 | 以项目、配置、执行人和复核人分组，在同一分支和轮次匹配实际交付。记录退回后是否有再次交付及独立核验。保留已验证的复核要求 | 只定位交接信号，不推断责任，不跑全组织组合搜索。用不同岗位、不同配置、送达存疑和返工后通过的样本核对 |
| [OPRO](https://github.com/google-deepmind/opro/blob/a76bdce2cbf6d4a0d1e570a6fcfe17be9c2abdd7/opro/optimization/opt_utils.py#L49-L86)保留候选与评分，[GEPA](https://github.com/gepa-ai/gepa/blob/a1c0d0339aaac1b547448c3b7f0aa7eab63ecc47/src/gepa/core/adapter.py#L16-L34)利用逐例反馈 | 保留最近 24 次有效对照。按维护人 Agent 类型、模型、推理档位与题集过滤，按渲染后的内容去重，优先选最近一次未采纳的方案和高分方案，同分优先近期记录，最多四组 | 只回传题目类别，不带答案、项目对话或自由评价。检查历史上限、切换 Agent 和撤权。模拟成绩不能证明真实用量下降 |
| [Self-RAG](https://arxiv.org/abs/2310.11511)按需取证，[Apple 机器学习指南](https://developer.apple.com/design/human-interface-guidelines/machine-learning)提醒主动建议需降低误报 | 同类任务最近一次交付退回时提醒执行人先核对证据。缺口影响决策才按当前授权查原始资料。未确认送达时提示先查回执 | 沿用执行轮次和原权限，不增设后台联网或独立会话。检查已授权和离线任务、正常交付后停止提醒 |
| [prompt_evolution 的洞见手册](https://github.com/Skyseezhang321/prompt_evolution/blob/cef14468d6d03c1b2bbc5035a51f6f37addcde54/docs/insight_handbook_20260609.md#L9-L18)将外部依据与本地验证分开，[Promptfoo](https://www.promptfoo.dev/docs/configuration/expected-outputs/)用程序断言检查结果 | 派工、复核、等待、汇报、放行和摘要之外，增加版本交接、未知回执、资料尚未本地验证三项。任一版缺答或超出选项都不采纳 | 原版和候选分开调用，随机安排顺序并独立计量。历史回放和成对回归作为额外检查。评测节省不能推算为整项任务节省 |

[上下文工程实践](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)建议选择与本次决策相关的信息。司南在执行、复核和汇报时只传递项目统计得出的建议。普通成功任务已有可用经验时，保留方法和经验，省去旧答复正文。遇到受阻、返工或方法失效时，仍提供相关依据。原记录仍可追溯。[减少请求的做法](https://developers.openai.com/api/docs/guides/latency-optimization)用于自动检查中的确定性去重，只有目标重复时由本地程序生成候选，模型负责回归评测。按 [Apple 的反馈指引](https://developer.apple.com/design/human-interface-guidelines/feedback)，实际用量放在版本依据旁。模拟成绩和真实交付成本分开展示，缺少计量时不估算。

[Promptbreeder](https://arxiv.org/abs/2309.16797)同时探索指令与产生指令的方法。司南只允许修改分析建议，固定评价器、工具权限与验收底线。新策略要通过它生成的候选来验证。若原策略产生的候选也合格，优先保留原策略。参考 [Anthropic 的评测实践](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)，用独立会话分别计量，保留无法判定的结果。参考 [SWE-bench 的评分实现](https://github.com/SWE-bench/SWE-bench/blob/main/swebench/harness/grading.py)，有分项记录时成对检查误退与漏放。这里重放的是历史交付判断，项目本身的测试仍须在交付时运行。

对话交互参考 Apple 的[输入指南](https://developer.apple.com/design/human-interface-guidelines/entering-data)和[反馈指南](https://developer.apple.com/design/human-interface-guidelines/feedback)。在确认卡直接新建项目，复用原对话中的补充，同时保留独立发送和最终确认。只有实际派出且下游仍在工作的岗位才显示「等汇报」。在宽屏和窄屏验证输入、收起与恢复、唯一任务创建、角色状态和气泡布局。

复现入口为 `tests/prompts.test.mjs`、`tests/council.test.mjs` 和 `tests/ui.mjs`。界面复用原有系统提示词窗口，在评测记录里查看基线、候选分数、错项和采用结果。已采用版本仍从原入口回滚。

[Langfuse 的提示词版本管理](https://langfuse.com/docs/prompt-management/features/prompt-version-control) 将使用中的版本与历史版本分开。司南在领取任务时固定版本，人工回滚只切换后续使用的版本。参考 Apple 的[按钮](https://developer.apple.com/design/human-interface-guidelines/buttons)和[反馈](https://developer.apple.com/design/human-interface-guidelines/feedback)指引，把维护人、当前版本、是否调用模型和失败原因放在同一处，选择其他版本后就能看到恢复操作。

[GitHub Actions 的重跑机制](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs) 提供了仅重做部分工作的先例。司南通过 [Codex App Server](https://developers.openai.com/codex/app-server/) 核对最后一轮并恢复原线程。项目文件可能已变化，所以确认前列出接手人和阶段，接手人先核对工作现场。测试覆盖复核中断后继续、退回、重排、排队期间再终止、过期授权、错误候选、版本切换和窄屏操作。

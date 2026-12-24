# 司南如何兼顾效率、准确性和成本

交给司南一个目标，首先要能核实交付结果。团队可以自己选择分工、沟通方式和岗位方法。节省时间和 token 的前提是完成用户要求、保留必要核验。

## 怎样在历史里认出一项工作

同一项目下多条指令常以相同的长分支名开头。[Apple 的文字指南](https://developer.apple.com/design/human-interface-guidelines/writing)和[列表指南](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables)建议突出能区分条目的内容。司南把动作和目标放在第一行，把状态、项目或角色、时间留在第二行。右侧工作区可以展开原始要求，原文仍参与搜索。

[Open WebUI 的标题模板](https://github.com/open-webui/open-webui/blob/main/backend/open_webui/config.py)让模型从对话中提炼结构化标题。司南将 `shortTitle` 放进已有的收件决策中，省去单独一轮调用。对话取第一条消息的标题，后续执行取对应交办消息的标题。拟标题不改写目标、授权证据、派工依据或活动时间。模型可能遗漏限定条件，验收仍以原文为准。

旧长记录按需补齐。界面只发当前组织和可见记录的编号，服务端取已保存的目标或首条消息，去掉确认提示与批注格式，长文保留开头 600 和末尾 200 个字符。每批最多 10 条，以独立、只读的临时调用生成，按组织和原文摘要缓存在本机。不能用这个入口传入任意指令。模型失败或标题不合格时保留本地摘录。额外用量与界面简报一样，不计入项目任务。

## 选文和批注

浏览器在捕获阶段也会传递[子控件的失焦事件](https://developer.mozilla.org/en-US/docs/Web/API/Element/blur_event)。从输入框或角色按钮移到正文时，只有窗口本身失焦才取消拖选。松开左键后用[选区范围](https://developer.mozilla.org/en-US/docs/Web/API/Selection/getRangeAt)记录文字和偏移。分工按交办轮次和接收岗位定位，执行中的说明和结束后的任务原文共用同一标记，偏移不含状态前缀。重新定位时还要比对原文，内容变化时保留摘录。

[交互测试](../tests/interaction.test.mjs)检查标题、确认原文、检索、缓存和组织隔离。[浏览器测试](../tests/chat-selection.mjs)在相同分工的主管与执行人视图中分别拖选、保存并重新编辑，执行结束后比对高亮原文。另用真实模型在临时组织验证直接答复与派工，核对旧长记录的标题和去重结果。

## 如何从对话发起和跟进工作

[Apple 的侧栏指南](https://developer.apple.com/design/human-interface-guidelines/sidebars)提醒设计者考虑侧栏占用的空间。[VS Code 的辅助侧栏](https://code.visualstudio.com/docs/configure/custom-layout#_secondary-side-bar)允许在主内容两侧同时查看不同资料。司南左边保留角色列表，右边按需展开任务、文件和终端。考虑到用户常常只需要发消息，工作区默认收起，窄窗口一次显示一块内容。停止操作留在对话标题栏，无需先打开工作区。

任务状态沿用调度器快照。运行期间，司南在匹配的角色会话和轮次内接收 [Codex App Server 事件](https://developers.openai.com/codex/app-server/)，按命令编号合并输出。已有归档按任务记录的会话编号读取。只接受命令与文件补丁事件，不返回推理内容，不把命令输出加入任务快照或模型上下文。每个运行任务最多暂存 50 条命令和 100 个变更路径，任务结束时随调度记录释放。查看文件要重新核对组织、项目和目录。预览展示磁盘现状，补丁记录不等于完整的 Git 差异。

[工作区测试](../tests/workspace.test.mjs)覆盖跨组织、路径越界、交错输出、截断和部分归档失败。[界面测试](../tests/ui.mjs)用临时项目和可控的角色事件验证宽窄窗口、草稿、文件刷新、续办和归档切换。另用真实 Codex 在临时只读目录执行短命令，检查开始、完成、输出和退出码，并用本机历史任务核对归档读取。

同一段对话可以先讨论再执行。明确要求执行且未选项目时由用户在确认框选项目。已结束的项目工作只沿用同组织、同项目、同目录的目标，派工和确认时按照当前授权检查。续办时以最新要求为准，旧指令没有执行效力。不会自动重放旧消息。撤回授权不会删除已经产生的回复。

历史检索按相关度排序，同分时优先较新的轮次。参考 [Claude 的引用设计](https://platform.claude.com/docs/en/build-with-claude/citations)，角色返回检索编号，由司南核对本次检索命中和当前授权，再展示会话标题、时间和轮次。来源存在不保证推断正确。预约回执、实测记录和当前可用性要分别核对。

在角色对话里向主管提交技术核验任务，过去会把主管直接写成执行人。参考 [OpenAI Agents SDK 的交接设计](https://openai.github.io/openai-agents-python/handoffs/)，司南先根据项目成员、复核分工和有效管理关系列出候选岗位。收件人根据职责，在原有的意图判断中一并给出执行岗位和理由。候选信息增加输入长度，但不为选人单独调用模型。创建任务或确认执行时重新检查授权。判断结果可能受岗位描述影响，可从任务记录核对实际分工。

[React 的聊天示例](https://react.dev/learn/preserving-and-resetting-state#resetting-a-form-with-a-key)用不同的键隔离输入状态。司南还按组织、会话和角色筛选传给模型的消息。旧消息缺少会话编号，保留在单独的历史入口。

### 长任务受阻后如何继续

| 先前的假设 | 处理方式 | 验证 |
| --- | --- | --- |
| 单轮经过 30 分钟就可能卡住 | 借鉴 [Temporal 的活动心跳](https://docs.temporal.io/develop/typescript/activities/timeouts)，分别限制无进展时间和总时长。只有当前轮次的输出或新的完成事件才能续期。持续静默的长命令仍可能超时。 | 模拟时钟覆盖持续工作、重复事件、总时限和取消。 |
| 任务结束即可转交 | 借鉴 [Argo 的依赖条件](https://argo-workflows.readthedocs.io/en/latest/enhanced-depends-logic/)，检查上游 ID、成功状态和指定复核记录，必要时再核对项目内的非空普通文件。文件内容由复核人判断。 | 在调度器中模拟退回、续接、通过、等待文件和文件变成软链接。 |
| 更换一个模型要重开整组线程 | 使用 [Codex App Server](https://developers.openai.com/codex/app-server/) 的线程恢复和逐轮设置。角色身份与授权独立校验，历史效果统计仍区分模型。 | 覆盖末轮中断、末轮替换、权限变更和单次知会。 |

因停滞中断后，本次执行或复核最多增加一轮模型调用。未收到中断回执、仍在等待授权或已取消时，不重放操作。指定原线程的恢复若无法验证，会报告原因并保留现场。依赖检查在本机完成，不轮询模型。只有显式续接才会接管等待条件。

借鉴 [Thunderbird 的会话分组](https://support.mozilla.org/en-US/kb/message-threading-thunderbird)和 [Apple 的反馈指引](https://developer.apple.com/design/human-interface-guidelines/feedback)，记录列表按根会话分组，保留每次执行的状态和失败原因。同行的打开、删除可分别用键盘操作。删除前核对整组成员与最后消息，遇到新增执行或待处理消息就停止。浏览器验收检查非当前行的取消与删除、草稿保留、搜索和窄屏列表。

### 同一段对话如何保留各岗位的上下文

[AutoGen 的角色身份](https://microsoft.github.io/autogen/stable/user-guide/core-user-guide/core-concepts/agent-identity-and-lifecycle.html)将类型与实例键分开。[LangGraph 的持久子图](https://docs.langchain.com/oss/python/langgraph/use-subgraphs#per-thread)可以在同一线程里保留子图状态，但同一份状态不宜并发写入。[其隔离测试](https://github.com/langchain-ai/langgraph/blob/e9711e6a0177877dde3ba2dfa08dbba69f678a7e/libs/langgraph/tests/test_subgraph_persistence.py#L302)也区分了多次调用与不同子图。司南按组织、根对话和岗位 ID 关联工作。岗位改名保留原 ID。同岗并行时，[会话管理](../plugins/codex-council/lib/sessions.mjs)为每个实例分别维护执行环境和原生会话。派工、返工和复核各自留有执行记录。排队的后续指令按实际执行顺序衔接，保留原发起人。全新对话不会自动附上同项目最近的任务标题。岗位能力、组织规则和显式授权的检索范围仍可沿用。

[OpenAI Agents SDK 的 SQLiteSession](https://github.com/openai/openai-agents-python/blob/f7ac2cad8e334d781edc43ec7e1b7362093242f1/src/agents/memory/sqlite_session.py#L281)按会话筛选历史。司南还要区分同一会话中的不同执行。读取历史和终端时，按任务实际拥有的轮次过滤，统计用量时扣除续接前的累计值。只有在目录、权限、授权来源以及归档末轮匹配时，才恢复这个岗位的 Codex 会话。版本不兼容或旧记录缺少轮次归属时，仅提取本条派工链上该岗位的有限摘要。续接本身不另调模型，带入已有上下文仍会占用输入。

[会话测试](../tests/lineage.test.mjs)覆盖权限变化、历史归属和排队顺序。[真实 Codex 验收](../tests/live-lineage.mjs)让两个岗位在两组对话中各运行两轮。首轮分别给出随机校验码，次轮不再提供校验码。核对每个岗位只能答出本组自己的码，另一组首次进入时没有旧码，并检查四个会话里的八轮记录分别属于各自的执行。这个用例验证短对话的衔接和隔离，不能据此推断长对话压缩后的记忆效果。

### 在对话里发起和修改工作

参考 Apple 的[文本栏](https://developer.apple.com/design/human-interface-guidelines/text-fields)和[展开控件](https://developer.apple.com/design/human-interface-guidelines/disclosure-controls)，办公室直接展示收件人、消息框和项目，把排期放在展开区。是否派工沿用角色对话的判断流程。参考[工具栏](https://developer.apple.com/design/human-interface-guidelines/toolbars)与[拖放](https://developer.apple.com/design/human-interface-guidelines/drag-and-drop)，角色编辑靠近角色名称，文件既可拖入也可用键盘打开选择器。图片用 [Codex App Server](https://developers.openai.com/codex/app-server/) 的本地图片输入，其他文件提供副本，短文本可直接读取。界面验收覆盖宽窄窗口、选择文件、拖入、移除和草稿保留。临时项目另用真实模型分别检查提问、派工、组织讨论和图文输入。

[OpenAI Agents SDK 的人工确认流程](https://openai.github.io/openai-agents-python/human_in_the_loop/)在行动前保留待决内容。司南把含糊的修改批注转为可编辑建议，明确要求执行时按当前权限派工。交付已有结果、复盘仍在进行时也允许续办，避免在两个阶段之间只能得到答复。原有任务的交付结果保持不变。

界面遵循 Apple 对[弹出式按钮](https://developer.apple.com/design/human-interface-guidelines/pop-up-buttons)、[开关](https://developer.apple.com/design/human-interface-guidelines/toggles)和[布局](https://developer.apple.com/design/human-interface-guidelines/layout)的建议。选择前能看清用途，选择后能读出当前值。权限开关即时保存，编辑多行 YAML 则保留校验和保存步骤。复盘相关按钮对齐并允许换行。长任务需要同时显示标题和状态，项目筛选还要支持多选，因此使用 [Base UI Select](https://base-ui.com/react/components/select) 和 [Autocomplete](https://base-ui.com/react/components/autocomplete)统一弹层，保留键盘操作和自由输入模型名的能力。

[交互测试](../tests/interaction.test.mjs)核对消息隔离、自己执行、跨岗位交接、过期授权和确认。[界面验收](../tests/ui.mjs)使用模拟的 Codex 服务，检查切换和取消、权限保存失败与连续修改、模板恢复和任务打开后的执行人。模拟测试能验证路由和权限，无法保证模型每次都选中最合适的岗位。

## 怎样改进分工而不固定岗位名称

[OpenAI Agents SDK](https://openai.github.io/openai-agents-python/multi_agent/) 区分协调和交接。司南允许收件人在已有判断中区分直接交给某人和交给负责人安排团队。选择后者时，调度器沿用已选负责人，不再让最高负责人重复选人。团队没有合法下属、任务超出项目授权或缺少必要复核时，不得直接当成交付成功。明确指定项目经理的项目保留原有授权路径。

[Reflexion](https://arxiv.org/abs/2303.11366) 用文字反馈帮助后续尝试。[LangMem](https://langchain-ai.github.io/langmem/reference/prompt_optimization/) 将对话与反馈相结合。司南选取同组织、项目和岗位的相似派工记录，最多带入两条，优先考虑有反馈的结果，并记录候选来源。岗位方法另有试用流程，需区分返工、外部阻塞和独立核验。这里只更新本地记录，没有训练模型权重。读取记录和选择路径复用已有模型轮次，额外上下文会消耗输入 token，实际派工、执行、复核与岗位复盘也会产生用量。

参考 [Codex 的分层说明](https://developers.openai.com/codex/guides/agents-md/)，一个组织实例内只有一份共同规则。独立对话里的写入请求需匹配本条用户原文，架构调整另查角色授权和明确的组织变更意图。共同规则不写入个人手册，不能授予操作权限。服务器能限制可执行动作，无法保证对每句话都作出准确解释。用户可以在设置中检查、修改和停用。

[调度测试](../tests/council.test.mjs)覆盖直接执行、团队拆解、复核和后续复用。[交互测试](../tests/interaction.test.mjs)模拟模型选错动作、跨组织访问、旧版本修改和删除竞争。另在隔离目录用只读模型测试了一段职责约定，首轮写入一条规则，下一轮选择部门派工并由部门复核。该样例只验证判断，不代表真实项目已执行或模型每次都作出相同选择。

## 共同规则和逐级授权

[LangChain 对单份档案和条目集合的区分](https://docs.langchain.com/oss/python/concepts/memory)适用于这里的两个问题。所有岗位需要读到同一版交接约定，每个岗位也需要一份连贯的方法论。具体操作则参考 [Agent Skills](https://agentskills.io/what-are-skills) 的按需使用思路，分项记录适用条件、做法和核验方式。司南沿用本地手册格式。规则不随组织包迁移。个人方法论和技能可随组织包迁移，来源会话不随包导出。

复盘时只给一名规则维护人提供保留、局部修订或补充规则的输出字段。优先复用本人复盘，只有开展模型复盘而维护人缺席时，才可能额外调用一次只读模型。提交时核对组织版本、权限、依据、正文版本和唯一待替换原文。每次写入都在本地存储事务中完成。当前正文和最近被替换段落的摘要可拦截原文复制，不能识别所有改写。旧版启用内容合并成一篇，混合状态中的停用内容仅存档。

申请沿直属关系逐级上报。借鉴 [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/handoffs/) 的交接思路，审批人取得本次事项和必要依据，不继承申请人的任务工具。参考 [Kubernetes RBAC 的授权限制](https://kubernetes.io/docs/reference/access-authn-authz/rbac/#restrictions-on-role-binding-creation-or-update)，上级只能授予自己持有的权限。人员和路径由服务端确定。无权的中间层本地转发，每个实际决策的上级增加一次模型调用。批准一次的架构任务绑定原申请人、目标、组织版本和任务编号，追加任务不继承。长期授权可由用户收回。应用前再次验证撤回状态与版本。

按 Apple 的[设置](https://developer.apple.com/design/human-interface-guidelines/settings)和[反馈](https://developer.apple.com/design/human-interface-guidelines/feedback)原则，授权放在编辑角色的特殊权限中。设置显示当前维护人及最近判断。对话里分别展示审批决定和执行回执，避免把获批误解为架构已修改。只读提问不会发起写入。用隔离模型核对了交接规则、本人技能和仅讨论增设部门的三种消息。自动化测试另覆盖逐级转交、拒绝、一次与永久授权、并发更新、撤回、默认权限、迁移和缺席补判。

## 历史查找与行内批注

参考 Apple 的[搜索栏](https://developer.apple.com/design/human-interface-guidelines/search-fields)、[提醒](https://developer.apple.com/design/human-interface-guidelines/alerts)和[浮层](https://developer.apple.com/design/human-interface-guidelines/popovers)设计。高频切换用下拉框，查找旧记录时再展开搜索和分页。两者共享活跃时间排序。删除弹窗说明会丢失哪些内容，服务端复查任务状态和最后一条消息。沿用既有记录保留范围，无法恢复已裁剪的历史。

批注框贴近选文，编辑时按消息编号和文本偏移重新定位并核对原文。编号跟随当前草稿顺序。按选区长短和可用空间调整显示位置。界面验收覆盖正反向拖选、修改和取消、对话搜索、删除确认和窄窗口。另用 20 条示例记录比较下拉框和弹窗排序，检查删除第三页唯一一项后自动回到第二页。

## 执行中怎样接收新指令

假设最高负责人已经分工，研发总监正等工程师交付。这时用户发来“用最新的远程提交核对”。等待工程师交付后才发送这句话，会让本次核验失去意义。

- [Pi RPC](https://docs.pi.dev/latest/rpc-commands) 把执行中调整和下一轮追加分开。[LangGraph](https://docs.langchain.com/langsmith/double-texting) 区分排队、中断、回滚和拒绝。司南把当前指令送到正在工作的岗位，只有用户明确切换方案才进入原有的替换流程。收到普通指令不会停止整组角色。
- [Codex App Server](https://learn.chatgpt.com/docs/app-server) 的 `turn/steer` 需要目标线程和当前轮次。[同一个 Codex 线程](../plugins/codex-council/lib/codex-sessions.mjs)一次只运行一轮。同岗实例各有线程，可以并行。指令要核对任务、目标实例和当前轮次。等待中的岗位可以在原任务线程启动只读轮次，不获取项目写锁。核对结果时，区分[工作记录和原生会话](agent-sessions.md)，分别检查目标分支和实际回执。
- 参考 [DSPy GEPA](https://github.com/stanfordnlp/dspy/blob/main/docs/docs/api/optimizers/GEPA/overview.md) 的反馈和验证方式，把收到指令、采用方法和交付成功分开记录。回执只证明接收。是否查到最新提交，还要看远程引用、提交号和复核记录。没有访问权限时要说明受阻原因。

测试见 [interaction.test.mjs](../tests/interaction.test.mjs)。核对的情形包括下属尚未结束时连续发送两条要求、已完成的工作经明确转交后补派一次、旧轮次不能批准新操作，以及撤销会话授权后过滤尚未返回的查询结果。

## 哪些规则固定，哪些可以调整

| 工作环节 | 司南固定检查的内容 | 团队可以优化的内容 |
| --- | --- | --- |
| 派工 | 保留领取时的组织快照，开工前核对当前授权、工作目录和写入范围。 | 选择负责人，合并重复需求，确定并行和先后顺序。 |
| 执行 | 同岗实例分别使用自己的会话。保留分工、执行结果和用户指令。 | 复用上游交付，补齐缺漏，按需询问其他岗位。 |
| 验收 | 按最终交付逐项核对所需的技术复核、审计、项目验收和最高负责人汇报。 | 选择检查方法和佐证材料。 |
| 复盘 | 区分提议、采用、通过、返工和受阻。分开记录用量和交付质量。 | 按岗位汇总改进建议，调整下次的检索范围、沟通和交接做法。 |
| 组织调整 | 校验提交者、当前权限、组织版本和交接关系。 | 获授权角色可以调动、增设或合并岗位。组织规则、架构变更和响应优化各自授权，申请只沿直属上级传递。 |

[共同规则和验收检查](../plugins/codex-council/lib/harness.mjs)随系统发布。所有角色启动会话时都收到相同的基本要求。角色职责、导入的 YAML、岗位手册和组织表决都不能改写这段程序。最高负责人可以改进自己的方法，也要遵守这些要求。

## 一次任务里如何调整

派工时，负责人把目标转成能核验的交付条件。一个实例就能完成的工作可以直接交付。需要多个实例时按依赖安排，保留规定的独立复核。有证据表明两方需要完全相同的检查时，可以共享同一次执行结果，各自验收。

执行中，司南根据当前分支的进度给后续岗位提示。已有复核记录时，验收人重点检查交付间的依赖和遗漏。有退回记录时，执行人逐项补证，验收人再核对问题是否解决。独立复核人先看交付物，避免把同事的结论当作自己的验证结果。

任务准备标为完成时，调度器再检查一遍记录。例如，同一份交付在返工前通过了某项检查，返工后的版本仍需取得该项检查的通过记录。其他分支、旧版本或执行人自己的意见不能替代。缺失必要记录会把任务标为受阻，并说明原因。用户选择不设技术复核，或单人组织没有上级时，按实际配置执行。缺少独立复核的执行方法不能据此通过试用。

记录完整只能证明相应的检查有结果。判断结论是否正确仍要看测试、实际产物和其他可复现的证据。

## 每次复盘怎样节省用量

**岗位复盘**会把本次用量与同岗位、同职责、同项目、同阶段、同模型设置和同推理档位的近期记录比较。取最多 5 项有用量记录、无返工或阻塞的成功任务，用中位数作参考。每项任务在同一组中最多取一次。角色需要写明下次可以省掉哪项重复工作，以及必须保留什么检查。打开「岗位手册 → 复盘记录与反馈 → 用量复盘」可查看。

- 没有可比记录时，先保留数据和改进建议。任务难度可能不同，用量变化只用于发现值得检查的地方。
- 当前阶段用量高出参考值 15% 以上时，检查重复读取、派工和汇报，保留完整岗位复盘。这个比例是提示阈值，不能用于判定岗位低效。
- 近期方法已验证、用量稳定且适用条件匹配时，下一轮优先读取最相关的两条方法。若涉及候选与旧版对照，可以保留配对版本。一般上限为五条，仍优先保留失败反馈。
- 同一岗位再次采用已经通过验证的同一方法，任务一次完成且各执行分支均通过独立复核时，单阶段执行、复核或汇报岗位可以直接依据结果更新记录，省去一次模型总结。最多连续这样记录三次，随后进行完整复盘。
- 发生返工、阻塞、争议、任务内对话、方案替换或组织调整请求时，保留完整复盘。用量缺失或明显增加的岗位也需要完整复盘。没有确认的结果不会作为节省开销的依据。

**组织复盘**根据一次完成、返工和分工情况判断改进机会。阶段用量和基准值由本机计算，岗位收到精简的趋势提示，提案人无需在报告中重写明细。只凭一次较高的 token 记录无法判断应当撤岗还是降低模型档位。

**指令响应**由最高负责人统筹。拥有「优化指令响应」权限的岗位，可以根据任务中的指令、讨论时长、送达和后续返工总结自己的响应方法。最高负责人处理新指令时可参考这些经验。撤权后，该岗位的经验退出响应推荐。授权这项能力不会同时授予架构管理权。

## 怎样看结果

「CEO 办公室」和项目学习记录按结束时间比较两组任务，每组最多 6 项。只统计保留学习记录的已完成和受阻项目任务。建议优先比较目标、难度、权限、模型和验收标准相近的任务。

| 指标 | 统计口径 |
| --- | --- |
| 无需返工就完成 | 有执行记录，任务已完成，且没有进入第二次执行。任务配置可能不同，需另看是否设置独立复核。 |
| 平均每项 tokens | 只对用量记录完整的样本取算术平均。旁边列出有效样本数。缺失用量不会按零计算。 |
| 省去的岗位复盘调用 | 直接按验收结果更新记录的岗位次数。保留实际交付、复核和方法评分。 |
| 通过试用 | 后续任务实际采用了已提供的方法，且符合相应的验证要求。具体见[岗位学习规则](self-improvement.md)。 |

用量取自 Codex 返回的会话累计 token 差值，覆盖任务步骤、产生工作指令的负责人决策、团队讨论和模型岗位复盘。单独询问、仅答复的团队消息、界面简报、另立的组织复盘和取消的旧任务不计入这项平均值。它反映已记录的任务用量，无法直接换算为完整账单。统计用量时也要看耗时和返工，避免把少做工作当成效率提升。

## 设计参考与复现

- [OpenAI 的 Harness 工程实践](https://openai.com/index/harness-engineering/)把可验证的约束交给代码执行。司南据此把交付记录检查放在调度器中。
- [autoresearch 的实验规则](https://github.com/karpathy/autoresearch/blob/master/program.md)将可改动的实验方案和固定的评价方式分开。司南允许角色修订方法，保留原有验收要求。
- [Anthropic 的上下文工程实践](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)强调按需提供相关信息。司南用历史表现调整下一轮带入的方法和反馈。
- [DSPy 的 GEPA 实践](https://github.com/stanfordnlp/dspy/blob/main/docs/docs/getting-started/gepa-optimization.md)使用文字反馈改进后续指令。司南保留返工理由和下一轮具体做法，再根据实际结果判断是否保留。

运行 `node --test tests/learning.test.mjs tests/council.test.mjs` 检查缺失复核、返工、回退、权限和用量统计。运行 `node tests/live-learning.mjs` 会调用真实 Codex，连续核对三份不同订单，检查复用和用量，再进行组织复盘。测试在临时组织内运行，模型输出及实际节省幅度可能变化。

## 回执、分工复盘与组织调整

**问题跟随原对话。** 参考 [Codex App Server](https://developers.openai.com/codex/app-server/) 的工具调用和用户输入请求。实测异步提问返回的 `accepted` 只说明请求已被接收。司南用 `sinan_ask_user` 在调用所在轮次等待答案，旧线程可继续使用同步用户输入。执行请求绑定组织、任务、岗位、线程和轮次，中断后失效。普通对话的澄清只送回原角色。参考 [Apple 列表与表格](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables)，办公室将列表和审阅区并排放置，窄屏上下排列。任务间可任选先后，同一组的顺序由服务端再次检查。回答问题和授予权限分别处理。

**辨认状态和查找历史。** 参考 [Apple 反馈](https://developer.apple.com/design/human-interface-guidelines/feedback)和[动效](https://developer.apple.com/design/human-interface-guidelines/motion)指南，动态提示只移动小图标，选中行保留状态文字和形状，开启减少动态效果时不移动。借鉴 [Thunderbird 的会话分组](https://support.mozilla.org/en-US/kb/message-threading-thunderbird)，按明确的会话关系归并记录，不按相似标题合并。独立的自动记录默认隐藏，仍可以查看。桌面布局原型沿用网页的组织图和全局导航，[React Flow 的视口模型](https://reactflow.dev/learn/concepts/the-viewport)让画布独立平移和缩放，不挤占会话目录。

**识别反复代做的工作。** 参考 Google SRE 对[重复劳动](https://sre.google/sre-book/eliminating-toil/)和[复盘条件](https://sre.google/sre-book/postmortem-culture/)的区分。独立复核可能需要重跑测试，单凭命令条数无法判断职责错位。司南复用已有执行或复核轮次提供的常规工作说明与验证证据，按不同执行计数，沿用组织的复盘周期、席位和队列限制。判断本身不增加模型轮次，提前启动复盘会产生模型调用。缺少证据的旧记录无法补判。角色可用 `sinan_read_decisions` 分页查询本组织的决议摘要，按任务查看时只沿已记录的关联追溯。

**保留人工决定权。** 参考 [Apple 开关](https://developer.apple.com/design/human-interface-guidelines/toggles)和[设置](https://developer.apple.com/design/human-interface-guidelines/settings)指南，以及 [Argo CD 的自动同步开关](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/)。将是否自动生效与复盘频率分开。组织图和组织决议共用一份设置，关闭时标记在途调整，生效前复查。重新开启不会追认旧提案，也不会自动扩大角色权限。

用 `npm test` 检查跨组织隔离、轮次失效、权限、旧记录、分工复盘和提案撤销。用 `npm run test:ui` 检查动效位移、减少动态效果、分组顺序、暂缓、草稿和手机宽度。界面测试使用隔离服务和模拟角色。另用真实 Codex 在独立组织中验证两个新对话反序答复、原会话接收及按编号核对决议。测试组织中的调整不应用到用户组织。

## 每个项目要保留什么样的验收依据

项目可在根目录放一份可选的 `sinan.harness.json`，把反复出现的失败场景写成验收要求。比如处理多个客户的订单时，仅核对单个客户的合计可能漏掉跨客户去重错误。

```json
{
  "version": 1,
  "checks": {
    "interaction": "不同客户使用同一订单号时分别计费，重复事件只计一次。",
    "recovery": "恢复后重放最后一批事件，余额保持不变。"
  }
}
```

可选维度有 `entry`（业务入口）、`integration`（跨模块）、`compatibility`（兼容）、`recovery`（异常恢复）和 `interaction`（多条件组合）。至少填一项，每项不超过 180 个字符。文件须为普通文件，不超过 16 KiB，不能使用链接。文件只增加检查要求，不能授权命令、提权或关闭复核。

司南领取任务时记录文件内容和摘要。复核人在看到实现前独立拟定验收条件，系统再逐项加入项目要求。缺少独立复核、漏验或中途修改已有约定，都不能按原记录放行。复工时若约定变更，须重新验收。不提供配置时沿用原有的风险判断。自动分配 Git 工作区、运行任意仓库脚本不在本项功能内。

### 现有能力与缺口

[项目配置](../plugins/codex-council/lib/domain.mjs)保存目录、权限、执行与复核安排。[岗位手册](../plugins/codex-council/lib/practice.mjs)能根据项目和阶段取回经验。[交付检查](../plugins/codex-council/lib/harness.mjs)按执行人、分支和返工轮次核对复核记录。独立验收前，[基线读取器](../plugins/codex-council/lib/acceptance-source.mjs)只处理目标中点名的少量根目录文件。它不会自行找到藏在子目录的端到端测试，也不知道一次模拟回放可以证明什么。

### 建议让项目维护交付标准

以修复悬浮窗吸附为例。项目里应能查到桌面端的测试入口、受支持的平台和曾经漏掉的场景。接到任务时，司南可以自动列出上沿吸附、拖离、缩放和多屏切换。几何单测能证明坐标计算正确，原生窗口测试才能证明拖动手势生效。如果需求还涉及 Windows，macOS 通过后仍要单列未验证的平台。

| 谁维护 | 保留什么 | 什么情况下更新 |
| --- | --- | --- |
| 司南与组织 | 可用工具、权限上限、独立复核要求和证据格式 | 用户改授权或组织按权限调整分工。项目文件不能授予执行权限 |
| 项目 | 可复用的启动与验证入口、环境差异、业务约束、回归样例 | 代码或交付约定变化时随项目版本更新 |
| 当前任务 | 本次目标、适用规则版本、独立验收条件、工作目录和证据 | 返工或切换 Agent 时保留要求。代码、依赖或环境改变时重新核验受影响的结果 |

[Symphony 规范](https://github.com/openai/symphony/blob/main/SPEC.md)把工作流程放进仓库，按事项保留工作区。司南当前对符合条件的分支使用[独立文件快照](parallel-work.md)。未来可以试验为每个分支分配 Git worktree，复工时找回原目录。数据库、端口、设备等资源仍需单独分配。

[OpenAI 的实践](https://openai.com/index/harness-engineering/)把仓库说明当作索引，[Claude Code 的大型仓库指南](https://code.claude.com/docs/en/large-codebases)说明了按路径加载规则的方式。司南可以先读取索引，按变更范围补充相关模块及其下游的检查。任务执行中若变更跨出原范围，要追加验收，保留原有必验项。只读咨询无需启动完整测试环境。

### 让复盘留下一个能复现的反例

[SWE-bench 的评分实现](https://github.com/SWE-bench/SWE-bench/blob/main/swebench/harness/grading.py)分别统计修复前失败、修复后通过的测试，以及前后都应通过的测试。[Anthropic 的长任务实践](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)将进度记录与端到端检查结合起来。司南可在每次有效退回后，先用问题版本验证新增用例能发现缺陷，再在修复版本上重跑，同时检查原有功能。两次运行都绑定具体版本、环境与输出。仅有模型结论、环境缺失或检查跳过，都不能替代测试结果。

在 starinfer 这样的项目里，模拟回放可以验证事件顺序。真实传输、资源释放和设备性能需要对应环境的实测。若用户只要求本地模拟，结果应写明范围。若要求真机交付，缺少机器时应保留已通过的模拟证据，等资源就绪后续验。

首先检验项目保留的用例能否在用户追问前拦住下一次回归。用同一批任务和独立检查比较首次委托完成率、漏检、误退和最终验收总用量，计入新增用例、复核和复盘成本。

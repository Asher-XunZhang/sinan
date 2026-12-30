# 司南怎样记录一次委托

> **版本范围**　本文说明[仓库中的分表存储与迁移](../plugins/codex-council/lib/persistence.mjs)。v0.9.3 发布包使用旧版 `board` 存储。v0.10.0 起启用分表存储。下文的实例来自发布前的隔离测试。

同一个对话里，用户可以先提出任务，再补充要求、中途调整或要求继续。司南保留最初的消息，把每次执行、分工、模型轮次和控制回执分别记录。这样就能查清“谁收到了消息”和“哪个实例真的停了”。

![从旧客户端到本地验收版的修改对比](media/conversation-architecture.svg)

## 从消息找到具体工作

![会话数据结构与 SQLite 存储](media/conversation-structure.svg)

| 要查什么 | 关联方式 | 能回答的问题 |
| --- | --- | --- |
| 原对话 | 组织的 `dialogue` 中，`conversation` 归组，消息 `id` 对应执行的 `originMessage` | 用户当时确认了什么 |
| 项目与执行 | `jobs` 中每个 `id` 代表一次执行，`conversationRoot` 关联原对话，`followUp` 等保留来源，`contextParent` 记录实际承接的执行 | 哪次执行继续了之前的工作 |
| 主管决策 | `assignment` 记录负责人和受邀岗位，`meetings` 与 `agreement` 记录讨论和约定 | 谁负责，哪些人真正参加了讨论 |
| 开工前的组织调整 | `prerequisite.decisionRun` 指向组织调整，生效后 `preparedBy` 和 `decisionId` 关联新执行与决议 | 岗位何时生效，原请求是否已经重新派工 |
| 实例、会话与步骤 | `branch` 是执行内的分工位置，`actor` 指岗位，`instanceId` 指执行个体。原生会话有 `threadId`，各轮有 `turnId`，执行步骤记录起止时间、结果、用量等 | 哪个副本执行、复核或返工，时间是否重叠 |
| 转交与控制 | `relay`、`parentMessage` 关联来源，`issuerTurn` 记录决定轮次，`targetTurn` 约束目标轮次，回执单独保存 | 迟到的控制是否仍适用，何时确认暂停 |

同一对话可关联多次执行。项目内承接上下文还要核对组织、项目、目录和父执行，遇到多条候选路径时不随意猜测。直接交谈可以没有项目。历史记录缺少轮次或回执时保留缺口，不能从“已送达”倒推“已暂停”。

## 哪些事由模型判断

收到补充要求后，模型根据完整需求重估负责人、参会方和分工。选题涉及几个部门、是否需要会商、同岗任务应否并行、调整指令应当影响哪些分支，都需要结合具体工作判断。三方会商没有被设成固定步骤。选择会商时，司南要求先取得会议确认或裁定，才开放实施。

如果用户明确要求在组织中新增岗位，模型可以将它列为开工前提。有权角色仍须按组织设置处理。自动流程只在决议生效、组织与项目权限仍匹配、没有更新的同组任务等条件下重新派工一次。仅有待审提案、权限变化或手动治理时，不会据此自动开工。重新分工会产生新的模型调用。原执行保留当时未开工的原因。

在原对话中，首次派工因缺少岗位而暂停时，司南会核对组织、申请人和双向关联的任务 ID。只有确属本次委托的组织调整，才会在这里显示进度。调整期间可以停止这次调整，不能重复续接或删除原委托。调整生效并重新派工后，对话跟随新执行。这些状态从现有记录读取，不额外调用模型。

开工前的讨论只有召集人、议题和参会岗位，也可以独立显示。各岗位收到的具体指令有记录才展示。如果一段对话显示失败，可以切换到其他对话，也可以点“重新显示”。重试只刷新当前对话视图，保留同一窗口中已暂存的文字草稿，不会重发指令。

调度器核对权限、容量、依赖、目录和具体目标，负责中断、恢复及记录回执。主管读到消息后仍需时间做决定。要求马上停止时可以直接操作实例。已发生的外部操作不会随中断自动撤销。重启后，被中断的工作要重新核对文件与外部状态，未确认的回执保持未知。

独立出题只接收分工、需求、公开约定及必验条件，不继承实施会话。岗位调整后，分支复核可核实调度时间、实例身份和本分支的合入路径。负责人在集成验收时核对真实业务入口和全队并行情况。未开始的下游工作不能成为上游分支的验收前提，项目规定的必验项仍然有效。

![隔离组织的一次真实派工与首轮时间线](media/conversation-run.svg)

图中的记录编号已经替换为示例编号。下图与本图均使用隔离组织。这里是一次实际测试的首轮工作区间。四条分支同时在跑，独立复核随后发现任务和便签模块会提前提交共享事务。时间重叠只能证明发生了并行，不能证明需求已经全部满足，也不能直接推算节约了多少时间。

校正分支验收范围后，用相同的原始请求和澄清答案重新运行。团队这次选了离线待办清单，新增测试工程师，分别派两个实例验证核心流程和异常情况。图中浅绿色区间分开表示前后端、两个测试实例各自的重叠时间。四个实例没有同时运行。

![重新实跑的原对话、决议和分支时间](media/conversation-verified.svg)

这次测试使用隔离的组织和项目目录，保留原有岗位定义、通用关系和组织规则，推理档位统一调低。两个测试分支都经一次返工后通过复核。核心用例一度遗漏删除中间项后其他项目的完成状态，复核提出反例，修改后在离线页面逐步刷新验证。两次任务自选的产品不同，不能据此推断平均交付时间或 token 节约比例。

## 数据写到哪里

仍使用本机 `council.sqlite`。SQLite 格式由 `PRAGMA user_version=2` 标识，原有状态接口和对象版本保留。实体表保存组织、项目、执行和事件。明细表按所有者、字段和位置保存列表项、决策、指令回执及会话轮次列表。位置用于还原顺序，不能充当长期身份。记录之间通过各自的 ID 关联。五个视图 `conversations`、`runs`、`branches`、`turns` 和 `commands` 供查询使用。

事务按需复制嵌套对象，比较变动，更新受影响的记录和状态元数据。一次写入失败时回滚，成功提交后再替换内存状态。列表前插或重排仍可能更新后续位置。服务依然独占数据库，启动时加载已保留的数据，常规状态接口仍返回完整快照。原保留期限与条数上限不变。拆分存储无法找回已经清理的记录，也没有将每条原生模型消息复制进司南。

运行中的服务可按任务 ID 查单次执行，查询不会调用模型。

```sh
node plugins/codex-council/council.mjs trace JOB_ID
```

本地接口为 `GET /api/trace/JOB_ID`。查询包含关联执行、分工理由、会议主题、实例、轮次、步骤及指令回执。查询不返回完整对话正文或附件，理由和主题仍可能含项目内容。

## 升级和回退

首次打开旧库时，司南先在数据目录的 `backups` 下建立 `before-conversations-*.sqlite`，校验副本及原始内容。在同一事务里建表、转换、回读核对并恢复中断状态。失败时回滚。旧程序直接打开新版库会遇到版本不兼容，避免两边维护不同历史。

如需回退，先退出客户端并停止服务，用**新版**命令导出当前内容到不存在的新文件。确认旧版能在独立数据目录读取导出副本，再切换。若直接恢复升级前备份，升级后的新对话不会跟着恢复。

```sh
node plugins/codex-council/council.mjs export-legacy /path/to/new-file.sqlite
```

## 依据与验证

- [OpenAI Agents SDK 的多智能体编排](https://openai.github.io/openai-agents-python/multi_agent/)区分由主管协调和移交主对话。司南让原对话保留入口，主管按授权派工。用补充要求后重选负责人、跨部门讨论失败不得开工验证。
- [Claude Code 的成员关闭请求](https://code.claude.com/docs/en/agent-teams#shut-down-teammates)区分请求和答复。[Codex App Server](https://developers.openai.com/codex/app-server/)区分轮次追加和中断。司南据此分别记录送达、中断确认和恢复请求，支持保留未受影响的工作。执行 `node tests/live-steering.mjs` 会调用真实模型，对三条分支定向暂停两条、恢复并检查文件。
- [LangGraph 的持久化](https://docs.langchain.com/oss/python/langgraph/persistence)区分线程内的执行状态与跨线程记忆。司南沿用岗位手册与会话分离的做法，按 ID 保留执行关系，未引入 LangGraph 运行时或任意步骤回放。
- [SQLite 事务](https://www.sqlite.org/lang_transaction.html)与 [VACUUM INTO](https://www.sqlite.org/lang_vacuum.html)用于原子变更和旧库备份。`node --test tests/persistence.test.mjs` 覆盖升级回读、损坏拒绝、事务失败、重启、跨项目隔离、回执、删除和旧版导出。
- 依据 [Apple 选择器指南](https://developer.apple.com/design/human-interface-guidelines/pickers)，组织筛选直接显示部门名。旧组织按主管名称推导，可在岗位设置中填写实际名称。底层仍按主管 ID 选取子树，同名部门可区分。界面验收在 `tests/ui.mjs`。
- 参考 [GitLab 的下游流水线状态同步](https://docs.gitlab.com/ci/pipelines/downstream_pipelines/#mirror-the-status-of-a-downstream-pipeline-in-the-trigger-job) 和 [Apple 的反馈指引](https://developer.apple.com/design/human-interface-guidelines/feedback)，把开工前的组织调整显示在原委托上。调整完成只说明可以重新核对分工，不能据此判定项目已交付。`tests/lineage.test.mjs` 覆盖关联校验，`tests/preparation.mjs` 覆盖等待、取消、调整失败、自动续接和重开对话。
- 参考 [React 的错误边界](https://react.dev/reference/react/Component#catching-rendering-errors-with-an-error-boundary)，将对话正文与会话列表分开。错误边界只处理子组件渲染失败，无法替代后台任务的失败处理，也不能恢复整个系统进程崩溃前未保存的内容。

### 自动复盘和用量显示

[GitLab 资源组](https://docs.gitlab.com/ci/resource_groups/#pipeline-level-concurrency-control-with-cross-projectparent-child-pipelines)只让争用同一资源的部署互斥。司南把周期复盘的读取与岗位调整的写入分开。复盘在独立只读会话中分析已经结束的项目，仍受岗位和全局并发额度限制。需要改变组织的方案与表决结果一起落盘。参考 [Kubernetes 的版本校验](https://kubernetes.io/docs/reference/using-api/api-concepts/#updates-to-existing-resources)，生效前再次核对组织版本和当前授权，失败时回滚这次写入，保留项目交付。手动审议、项目开工依赖的架构调整和中断占用仍受原约束。调度测试覆盖两种启动顺序、运行中表决、重启、撤权、版本变化和写入失败。

根据 [Apple 反馈](https://developer.apple.com/design/human-interface-guidelines/feedback)和[弹出视图](https://developer.apple.com/design/human-interface-guidelines/popovers)指南，用户可以在任务进度旁查看累计，需要时展开明细。按会话和轮次识别重复回传，只计本轮相对前一轮的增量，正式回执替代临时读数。测试覆盖连续回传、重复事件、并行实例、续接和范围隔离。界面验收检查键盘开关、任务执行中更新、窄窗口和缺少明细的旧记录。

### 交付和复核回执

主管签收时能核对本轮交付和对应的独立复核原文，避免长摘要遮住末尾的验收凭据。

实施和复核的公开结论随步骤存入现有 SQLite 数据库。常规进度仍使用简报，超长结论的后半段保存在同一步骤中。签收时，司南按任务、来源分支、实施实例和返工轮次匹配最终交付和复核记录。多位复核人各保留自己的结论。上一级收到主管的签收意见，原始材料不随每级汇报重复传递。

在原任务追问签收岗位时，模型可用 `sinan_read_decisions` 查询。用 `@receipts` 查该岗位收到的回执，`@receipt` 后接空格和完整的回执编号读取内容。起始偏移量为 0，返回的 `next` 非空时可以续读。编号校验记录是否改变，交付物版本仍要核对交付证据。每次读取都要检查当前项目授权。旧记录只在原派工、分支、岗位和签收时间能对应时回查。早已没有保存的内容无法补回。

这里借鉴了 [Airflow XCom](https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/xcoms.html) 的小型任务间引用和 [MCP 资源](https://modelcontextprotocol.io/specification/2025-06-18/server/resources) 的按标识读取方式。司南复用本地存储和只读工具，不需要单独迁移数据库。签收没有新增固定模型轮次，长回执会增加本轮输入，追问时分页读取也会消耗上下文。验收覆盖返工、同岗多实例、恢复、记录变化和撤权，见 `tests/delivery-records.test.mjs` 与 `tests/council.test.mjs`。

### 对话里的长指令

任务卡和每轮的要求各保留一份原文。长指令默认折叠，当前分支的进展仍然可见。展开后可以选文批注，打开已保存的批注会定位原文。采用浏览器的 [details 折叠控件](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/details)，直接保留原文字段与引用位置。测试见 `tests/chat-selection.mjs`。

### 项目维护周期与联网

在「项目设置」选择「定期维护 → 自定义周期」，输入整数和单位。可选分钟、小时或天，间隔从 15 分钟到 365 天，保存时统一换算成分钟。比如每 8 小时一次，在服务持续可用且前次已结束的情况下，每天运行 3 次。暂停期间不派工，恢复后按间隔重新计时。

项目联网默认跟随司南，选项同时显示当前实际的开启或关闭状态。已有项目单独设定的开关继续有效。参考 [Apple 的设置指南](https://developer.apple.com/design/human-interface-guidelines/settings)，项目独有选项集中在项目里，常用周期一键选择，需要时才显示数字和单位。用 `tests/ui.mjs` 在窄窗检查范围、单位转换、保存后重开和联网继承，再切回预设周期，核对单独关闭联网仍生效。

# 跨 Agent 交接、复盘与失败处理

司南把[原对话、执行、分工和轮次](conversation-storage.md)关联起来。同一个岗位可以先后用多个 Agent，原生会话分别留在对应的 Agent 中。交接时按授权传递工作摘要。下例说明同一岗位先后换工具的情况。

## 同一个岗位从 Codex 切到 dsh，再切回来

例如，后端工程师用 Codex 查明了问题，用 dsh 修改了代码、跑了部分测试，随后切回 Codex 继续验收。

1. 司南在这条派工记录上查找后端工程师的执行历史。第一次切到 dsh 时，把该岗位的目标、交付摘要、依据、已验证项和缺口交给 dsh。它使用自己的原生会话。
2. 切回 Codex 时，司南会沿同一分支越过已归档的 dsh 执行，找到此前的 Codex 记录。只有项目目录、组织、岗位、权限、授权来源和原生会话的末轮等条件都符合，才续接它。若其他客户端已推进该线程，不能把新增内容默认为这项工作的进度。
3. 续接时补上中间的工作，例如 dsh 核对的提交、测试结果、未验收项和用户补充的要求。程序从现有记录中提取这些信息，不为交接额外调用模型。摘要有长度限制，最多取最近三次相关执行的步骤和消息。关键结论仍需按证据复核。

| 情况 | 司南的处理 |
| --- | --- |
| 同一对话继续派工 | 按岗位找回各自的记录。同一目录中排队的后续工作按实际执行顺序衔接。遇到无法判定的旧分支，不猜测用户想接哪一条。 |
| 新开对话，项目和人员相同 | 新的会话树。岗位配置、已授权的组织资料可共用，旧树的任务消息不会自动带入。 |
| 同一岗位同时执行两项独立工作 | [各实例使用独立的原生会话](../plugins/codex-council/lib/sessions.mjs)。它们共享适用的岗位方法，不能凭相同岗位名互相续接线程。 |
| 多个岗位分别执行、交接和复核 | 按分工传递委派要求、交付和复核依据。复核人使用自己的上下文，不能通过岗位接续读取执行人的私聊。 |
| 执行中调整岗位配置 | 当前执行、审批、取消仍交给原 Agent。新配置在后续执行生效。已结束任务的追问可用新模型，沿用原任务权限。 |
| 普通续接找不到可验证的原会话 | 可在同一逻辑对话内开新的原生会话，带入该岗位的有限摘要。记录区分原生续接、摘要接续和全新开始。 |
| 要求严格复工、账号不可用、命令无法确认 | 严格复工缺少原会话时停止。适配器不自行改用另一个 Agent 重试写操作。无法识别的授权请求拒绝执行。 |
| 复盘、简报、提示词优化 | 按各自的输入和权限运行，临时维护不占用项目岗位的原生会话。 |

## 两种来源的会话怎样共享

在「组织决议 → 从对话复盘」勾选一条 Codex 会话和一条 dsh 会话。司南按原顺序读取已结束轮次中的用户消息、轮中补充、公开进度与答复，标出中断和失败，过滤敏感字段，附上来源、标题、会话与轮次编号及可用时间。即使两个 Agent 恰好使用了同一编号，两条记录也能分开。旧版没有来源前缀的授权按 Codex 处理。

每个学习岗位收到各会话的完整可见文字，按所选会话分组，组内按时间排列。每段最多 36,000 个 UTF-16 码元或 96 个片段，不拆开代理对。只有完整处理所有分段且引用了正文编号的岗位才能提交方法。扫描遇到缺页、重复轮次或未结束的轮次会中止。可另行授权全组织日后检索。可选的组织架构表决仍使用节选和按需检索。

## 本次材料的范围

参考 [Apple 的展开控件指引](https://developer.apple.com/design/human-interface-guidelines/disclosure-controls)，用「本次读取」展示当前范围，展开后才显示三个独立选项。参照 [ACP 内容块](https://agentclientprotocol.com/protocol/v1/content)对内嵌资源与链接的区分，以及 [Codex App Server](https://developers.openai.com/codex/app-server/) 的完整轮次接口，只解析存档返回的内容，不从路径或链接补读。工具结果与附件中的文字仅作为证据。因岗位的模型能力不同，图片只提供给能接收图片的岗位。复盘时使用原生图片输入，接手时通过临时文件向 Codex 传图，调用结束后清理。

测试覆盖默认只读文字、单独选择、附件凭据过滤、原图传递、材料缺失时暂停，以及不把补充材料带入普通检索和组织表决的节选。

## 从原会话接手项目

[GitHub Copilot 跨客户端续接](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/manage-and-track-agents#continue-a-session-from-another-client)让用户切换环境后接着工作。司南也从选择现有会话开始。由于多个岗位可能使用不同 Agent、目录及权限，司南保留原会话，由最高负责人分段提炼一份项目交接记录，再把记录带入本项目的新任务。原始会话不自动加入组织的检索范围。角色执行前要复核项目现场，不能把历史答复当成验收回执。

回归验证覆盖跨页、轮中追加、长轮次切分、尾段叫停、岗位中途失败、交接后再次派工和移除记录。交接记录是一次性快照，模型仍可能遗漏或误判细节。记录中的偏好仅用于该项目。

组织检索按本轮开始时的授权与查询当下仍有效的授权取交集。撤销后停止新的检索。已发给模型的内容、报告和引用不会被远程抹掉。切换 Agent 也会将本轮获准使用的材料发给相应提供方。不要把换 Agent 当成清除历史的操作。

## 实现与取舍

- [Google ADK 的会话服务](https://github.com/google/adk-python/blob/main/src/google/adk/sessions/base_session_service.py)把会话管理与模型执行分开。[LangGraph 持久化](https://docs.langchain.com/oss/python/langgraph/persistence)区分线程和每一步的状态。司南沿用现有任务记录和[派工关系](../plugins/codex-council/lib/lineage.mjs)，从中恢复岗位进度，避免维护第二份全量聊天库。
- 参考 [Zed 的 Agent 接口](https://github.com/zed-industries/zed/blob/main/crates/agent_servers/src/agent_servers.rs)和 [Agent Company 的执行适配器](https://github.com/ouqingliang/agent-company/blob/main/src/execution/adapters/index.mjs)，[调度层](../plugins/codex-council/lib/runner.mjs)管理分工和验收，[岗位会话](../plugins/codex-council/lib/sessions.mjs)管理本轮归属和取消，[注册表](../plugins/codex-council/lib/agent-runtime.mjs)提供执行、临时调用、列举、读取和账号操作。接入第三种 Agent 还需声明能力、实现适配器和命令发现，并验证权限与恢复语义。仅安装命令行不会自动获得执行权限。
- [OpenAI Agents SDK 的交接过滤](https://openai.github.io/openai-agents-python/handoffs/)允许限定下一位参与者的输入。司南按任务分支和岗位筛选摘要。检索由[统一历史服务](../plugins/codex-council/lib/history.mjs)处理，Codex 使用原生工具接口，dsh 通过本轮限定的本机 [MCP 连接](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)调用只读工具。
- [ACP 会话列表](https://agentclientprotocol.com/protocol/v1/session-list)提供会话目录，无法保证能读到历史全文。dsh 读取器只识别本机 v4 记录。未知格式不会通过启动会话来试读。Codex 则使用 [App Server](https://developers.openai.com/codex/app-server/) 的线程与轮次接口。

## 如何核对

[往返测试](../tests/lineage.test.mjs)用可控记录检查旧线程、补充证据、其他岗位私聊隔离与授权变化。[适配器测试](../tests/agents.test.mjs)检查混合派工、取消、账号和模板兼容。[dsh 集成测试](../desktop/test-dsh.mjs)让真实 dsh 连接本机模拟模型，配合模拟 Codex 数据核对同号会话、两个岗位的复盘输入、部分来源不可读、工具检索和写入限制。运行命令见[桌面版说明](desktop.md#在-macos-上构建与检查)。

---
name: council
description: 在司南 Sinan 中通过 CEO 安排长期项目、查询汇报、组织讨论和维护多角色团队。用户提到司南、司南组织图、岗位手册或要求使用此插件时使用。
---

# 司南

将本文件所在目录的上两级作为插件根目录，使用其中的 `council.mjs`。命令示例中的 `$SINAN` 代表该脚本的绝对路径。使用本机 Node.js 24 或更高版本。不要修改插件缓存里的源文件。

1. 用户想打开组织图时优先调用司南的 `open_council` 工具，参数为 `{}`。若不可用，运行 `node "$SINAN" start`，通过 Codex 内置浏览器打开返回的本机链接。查询或写入前确保服务已启动。
2. 通过 `node "$SINAN" brief` 读取组织、项目、版本与最近汇报。指定任务用 `node "$SINAN" brief <job-id>`。查询角色、岗位手册或决议时用 `node "$SINAN" status`，按需筛选，避免把内部记录全部发给用户。
3. 写操作使用 `node "$SINAN" act`，通过标准输入传一个 JSON 对象。除创建组织外附上当前组织的 `org` 和 `rev`。每次写入后重新读取版本。示例中的名称、ID 和路径请换成实际值。
4. 将项目目标交给组织最高负责人（CEO），由组织根据任务、权限和验收要求决定直接执行或协作分工。用户指定某个岗位时，可直接询问或下达任务指令。不要另外启动代理冒充插件角色。按任务 ID 跟进执行。若触发前置组织调整或自动续接，核对原委托的关联执行，再汇报结论和未完成项。定期计划注册后说明下一次执行时间。区分排队、建议、表决和实际生效情况。
5. 新项目默认只读和手动。根据用户授权选择目录、写权限、周期和自动执行，不替用户给已有项目开启写入或后台计划。macOS 用户要求登录自启时可运行 `node "$SINAN" login-on`，取消自启使用 `login-off`。

## 操作示例

```json
{"type":"createOrg","template":"company","name":"文档组"}
{"type":"project","org":"ORG","rev":1,"name":"手册","directory":"/absolute/path","goal":"检查文档中的失效链接","owner":"auto","review":"adaptive","interval":0,"write":false}
{"type":"run","org":"ORG","rev":2,"id":"PROJECT","goal":"核对安装文档，给出可复现的结论"}
{"type":"audit","org":"ORG","rev":2,"goal":"结合近期任务决定组织结构和同岗人数"}
{"type":"policy","org":"ORG","rev":2,"mode":"suggest","every":5}
{"type":"link","org":"ORG","rev":3,"kind":"manage","source":"PROJECT_MANAGER","target":"ENGINEER","project":null}
{"type":"move","org":"ORG","rev":3,"id":"ROLE","parent":"MANAGER"}
{"type":"pause","org":"ORG","rev":4,"id":"PROJECT"}
{"type":"cancel","org":"ORG","rev":5,"id":"JOB"}
{"type":"decide","org":"ORG","rev":5,"id":"EVENT","accept":true}
```

模板 `template` 支持 `company`、`government`、`dynasty`、`military`、`blank`。自定义角色和上下级可在空白组织导入 YAML。`interval` 单位为分钟，0 表示仅手动执行。`pause` 切换周期暂停或恢复，请先看 `paused`。`policy.mode` 支持 `off`、`suggest`、`auto`。保留岗位职责可延续手册，改职责会启用新手册。


## 协作与迁移

- 用户直接联系岗位时用 `roleMessage`，指定 `actor` 和原文 `text`，可带任务 ID `job`。仅当用户明确选择项目另派工作时带 `project`。已结束的项目对话可按原项目当前权限续办。普通追问不派工，用户明确要求继续工作时另建任务，缺少执行项目或必要信息时由用户在确认框补充。由收件人判断是答复、调整工作、新建任务还是按权限调整架构。只读提问仍可用 `askRole`，明确干预当前任务也可用 `directRole`。查看最终回执和转交记录，等待送达不能说成已执行。`blocked` 表示该次执行因阻塞结束。若有 `prerequisite`，另查 `decisionRun` 指向的组织调整和 `next` 指向的续接执行，区分原委托和单次执行的状态。待确认问题和额外权限由用户在控制台决定。
- 用户修改最高负责人的名称、模型或推理档位时用 `executiveModel`，带上组织、版本和岗位 `id`，按需提供 `title`、`model`、`effort`、`canManageRules`。保留原岗位，其他字段不能通过此操作改动。
- 用户希望调整当前团队安排时，用 `teamRequest` 并带上 `job` 和用户的 `text`，由最高负责人判断是答复、调整、追加还是整体替换。仅在用户明确要求直接终止整项任务时使用 `cancel`。停止不会自动回滚文件。
- 组织复盘用 `audit`，也可以只提议改进方法。仅在用户明确指定由获授权角色直接调整时使用 `reorganize`，指定 `actor` 和 `goal`。这类调整无需表决。最高负责人拥有 `canManageOrg` 和 `canImproveResponse`，可以分别授权或收回。其他岗位不能调整最高负责人。每个组织共读一份规则，`canManageRules` 为独立权限，默认授予最高负责人。缺少权限的角色可沿直属上级逐级申请。上级只能批准本人持有的权限，支持本次或长期授权。查看审批经过和实际结果。共同规则独立维护。组织、岗位、项目方法论分层适用，同岗实例共享适用的岗位方法和技能。
- 查看 `learning` 时分开报告新增候选、实际复用、返工、环境限制和版本回退。一次复用不能证明提速。`avoid` 说明方法不适用的情形。

- 保留唯一直属上级，跨部门管理使用 `link`。类型有 `manage`、`delegate`、`mentor`、`peer`、`review`、`audit`。方向为发起者到受益者，平级协作双向。可指定项目 ID 和毫秒时间戳 `until`。移除用 `unlink` 加关系 ID。
- 新项目默认 `owner: "auto"`，不指定 `manager` 或执行人。负责人沿直属线、项目管理线和授权委派线协调工作。新项目使用 `review: "adaptive"` 由组织按每项交付安排独立复核，保留原有必审与审计。用户指定的复核方式优先，旧项目沿用原设置。优先级 `priority` 取 0、1、2，手动任务可指定 `deadline` 和 `blocking`。
- 多位负责人同时向同一人派工时，先查看任务的 `conflicts`。各方可以合并交付、商定先后或在授权内改派。有分歧时由最近的共同上级裁决。区分原始派工意向、协商结果和实际执行记录。协商本身不会改动组织架构。
- 同岗并行实例各有会话，核对任务、分支、实例与当前轮次后再判断送达或暂停情况。切换 Agent 时按授权交接摘要，原生线程不能跨 Agent 续接。汇报后按岗位汇总证据，依据验收结果更新记录或复盘。新任务按需读取经验。查看 `learning.tokens` 时同时看返工、是否独立复核和 `learning.local` 省去的复盘调用。界面简报由 `humanizer-zh` 单独润色，核对结论以原始证据为准。
- 同一岗位各实例的工作按任务和阶段归集，查看岗位手册的 `methods` 和 `history` 判断修订、反馈和实际复用情况。避免把参与次数当成能力提升的证明。
- 「组织 YAML 与导出」支持在司南里查看、编辑模板和带手册的 YAML。导出时可以选择目录。通过「导入 YAML 或 JSON」载入。模板先预览再保存，组织包创建独立组织。
- 从「组织决议 → 从对话复盘」选择会话，或提交 `study`，`threads` 只带用户选定会话的 `id`、`title`，可以多选。各角色从证据中提炼或修订本人的方法，候选直接试用，无需表决。只在用户还要求审议组织调整时设置 `structure: true`，按当前组织的执行模式处理。可从「已复盘会话」重新选择。默认允许本组织各岗位日后检索，`share: false` 不新增检索授权。`project` 和 `goal` 可选。
- 复盘时机由组织的 `policy` 控制。`timing` 可选 `fixed`、`chief`、`rotation`、`named`，指定决策者时 `decider` 填有表决权的岗位 ID。固定间隔或自动判断失败时使用 `every`。组织调整执行方式仍由 `mode` 控制。

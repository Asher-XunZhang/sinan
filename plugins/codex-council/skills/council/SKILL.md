---
name: council
description: 在司南 Sinan 中通过 CEO 安排长期项目、查询汇报、组织讨论和维护多角色团队。用户提到司南、司南组织图、岗位手册或要求使用此插件时使用。
---

# 司南

将本文件所在目录的上两级作为插件根目录，使用其中的 `council.mjs`。命令示例中的 `$SINAN` 代表该脚本的绝对路径。使用本机 Node.js 24 或更高版本。不要修改插件缓存里的源文件。

1. 用户想打开组织图时优先调用司南的 `open_council` 工具，参数为 `{}`。若不可用，运行 `node "$SINAN" start`，通过 Codex 内置浏览器打开返回的本机链接。查询或写入前确保服务已启动。
2. 通过 `node "$SINAN" brief` 读取组织、项目、版本与最近汇报。指定任务用 `node "$SINAN" brief <job-id>`。查询角色、岗位手册或决议时用 `node "$SINAN" status`，按需筛选，避免把内部记录全部发给用户。
3. 写操作使用 `node "$SINAN" act`，通过标准输入传一个 JSON 对象。除创建组织外附上当前组织的 `org` 和 `rev`。每次写入后重新读取版本。示例中的名称、ID 和路径请换成实际值。
4. 由 CEO 对接用户。将工作目标交给 CEO，由各级负责人自行拆分并逐级下发，独立任务并行，逐级验收，组织调整交给决策成员表决。不要另外启动代理冒充插件角色。对单次任务等待完成，按任务 ID 观察运行状态，给用户 CEO 的最终汇报和必要的未完成项。定期计划注册后说明下一次执行时间。用户明确要求看内部过程时再展开。不要将已排队、失败、未通过或待采纳的事项说成已生效。
5. 新项目默认只读和手动。根据用户授权选择目录、写权限、周期和自动执行，不替用户给已有项目开启写入或后台计划。macOS 用户要求登录自启时可运行 `node "$SINAN" login-on`，取消自启使用 `login-off`。

## 操作示例

```json
{"type":"createOrg","template":"company","name":"文档组"}
{"type":"project","org":"ORG","rev":1,"name":"手册","directory":"/absolute/path","goal":"检查文档中的失效链接","owner":"auto","review":"parent","interval":0,"write":false}
{"type":"run","org":"ORG","rev":2,"id":"PROJECT","goal":"核对安装文档，给出可复现的结论"}
{"type":"audit","org":"ORG","rev":2,"goal":"结合近期任务决定组织结构和同岗人数"}
{"type":"policy","org":"ORG","rev":2,"mode":"suggest","every":5}
{"type":"link","org":"ORG","rev":3,"kind":"manage","source":"PROJECT_MANAGER","target":"ENGINEER","project":null}
{"type":"move","org":"ORG","rev":3,"id":"ROLE","parent":"MANAGER"}
{"type":"pause","org":"ORG","rev":4,"id":"PROJECT"}
{"type":"cancel","org":"ORG","rev":5,"id":"JOB"}
{"type":"decide","org":"ORG","rev":5,"id":"EVENT","accept":true}
```

`template` 支持 `company`、`government`、`dynasty`、`blank`。`interval` 单位为分钟，0 表示只手动执行。`pause` 切换周期暂停或恢复，请先看 `paused`。`policy.mode` 支持 `off`、`suggest`、`auto`。保留原岗位职责可延续其手册，改职责会启用新手册。


## 协作与迁移

- 保留唯一直属上级，跨部门管理使用 `link`。类型有 `manage`、`delegate`、`mentor`、`peer`、`review`、`audit`。方向为发起者到受益者，平级协作双向。可指定项目 ID 和毫秒时间戳 `until`。移除用 `unlink` 加关系 ID。
- 新项目默认 `owner: "auto"`，不指定 `manager` 或执行人。负责人沿直属线、项目管理线和授权委派线协调工作。技术复核另行进行。优先级 `priority` 取 0、1、2，手动任务可指定 `deadline` 和 `blocking`。
- 多位负责人同时向同一人派工时，先查看任务的 `conflicts`。各方可以合并交付、商定先后或在授权内改派。有分歧时由最近的共同上级裁决。区分原始派工意向、协商结果和实际执行记录。协商本身不会改动组织架构。
- 同一任务内每个角色复用自己的原生会话。汇报后，参与者各自回到原会话复盘，完成后归档。新任务重新开会话，按岗位、阶段和项目读取相关经验。复核要求可修正的内容时，原执行人最多返工一次。界面简报由 `humanizer-zh` 单独润色，核实结果时以任务步骤、表决和手册原文为准。
- 每位参与者在自己的岗位和阶段复盘，查看本人手册的 `methods` 和 `history` 判断修订、反馈和实际复用情况。避免把参与次数当成能力提升的证明。
- 左上角组织菜单可导入或导出 `.sinan.json`。导入创建独立组织。需要沿用专属方法时，在接入项目时选择原项目分工并重新选择目录。
- 从「组织决议 → 从对话复盘」选择要分析的会话。也可以提交 `study` 操作，`threads` 只带用户选定的 1 到 4 条对话的 `id`、`title`，无需接入项目。`project` 仅限制项目方法的适用范围，`goal` 可选。对话复盘只生成提案。将表决和候选方法交给用户，采纳后才会试用。

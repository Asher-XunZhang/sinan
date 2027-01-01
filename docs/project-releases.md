# 项目交付与发布

在「项目」中选中项目，打开「项目设置 → 发布设置」，指定交付文件、验收条件和发布目标。新项目要先保存基本设置。也可以从项目详情的「交付与发布」进入，两个入口共用一份配置。保存设置不会立即发布。发布默认关闭。配置只对新派发的任务生效。发布、自动推进、回退和接收其他项目的修复请求分别授权。组织决定由谁交付和复核，司南核对同一份交付物，目标系统负责真正的部署和检查。

| 项目 | 可交付的文件 | 目标系统应当核对的结果 |
| --- | --- | --- |
| 桌面应用 | 安装包或含指纹的构建清单 | 指定设备已启动目标版本，原有资料可读取 |
| 服务 | 镜像清单 | 目标实例运行指定镜像，流量和健康检查通过 |
| SDK 或依赖包 | 包或版本清单 | 从目标仓库安装该版本并调用公开接口成功 |
| 静态网站 | 页面或站点清单 | 从正式域名访问预期版本和关键页面成功 |

项目设置中的三个页面分别保存。切换页面时会保留正在编辑的内容，关闭窗口前请逐页保存。发布进度、查验和回退仍在项目详情中查看和操作。

## 设置版本递增

打开「项目设置 → 版本递增」，也可以从项目详情的「交付与发布 → 版本递增 → 修改规则」进入。普通项目默认仅用文件指纹。需要可读的编号时，填写三段式基准版本，选择修订号、次版本号或主版本号，再填写正整数步长。保存前会显示下一版。从 1.4.9 起，修订号加一得到 1.4.10，次版本号加二得到 1.6.0，主版本号加一得到 2.0.0。

司南在签收和归档后分配编号。查验、恢复和重试沿用同一编号。回退恢复原来生效的版本，下一份交付物跳过已分配的编号。项目执行中、待发布或发布中不能改规则。如果项目由支持此功能的本机维护程序接管，从已安装版本递增，默认修订号加一。

递增位置参考 [npm version](https://docs.npmjs.com/cli/v11/commands/npm-version/)，低位清零遵循[语义化版本](https://semver.org/lang/zh-CN/)。步长由用户指定。普通项目的编号只作交付标记，司南不会改写源文件、执行版本脚本或自动授予发布权限。外部服务需支持编号回执，再在项目中开启。回归覆盖丢失回执后的查询、失败回退和重新分配。

## 先在本机验证

选用允许写入、开启复核的项目。填写项目内相对路径，例如 `release/manifest.json`。只接受单个普通文件，最大 16 MiB。大文件用清单，清单中列出不可变的版本、来源、下载位置和指纹，目标系统负责验证清单内容和实际产物。仅指定文件及验收信息会发给目标，请排除密钥和私有资料。

选择 `local` 可以先验证交付流程。实际交付文件存放在司南数据目录的 `delivery/local/组织ID/项目ID/类型/` 下，`active.json` 指向当前版本。该目标只用于本机存档和指针切换，不能证明软件已经安装、服务上线或业务验收通过。真实发布请连接已授权的部署系统。

实施人须实际修改交付文件。独立复核人须核对同一版本，最终签收通过后，司南立即归档原件并核对 SHA-256。后续上传读归档，工作目录再变化不影响已签收版本。未启用自动发布时，需要在项目页点「发布此版本」。查看回执可查版本、阶段、结果和目标提供的依据。

## 接入 CI/CD

项目需允许联网。填入本机目标名，例如 `staging`，在「如何连接 CI/CD」中复制当前项目的配置样例。由机器管理员将配置放在司南数据目录下的 `delivery/targets/staging.json`。默认数据目录为 `~/.local/share/codex-council`，可由服务端的 `COUNCIL_HOME` 覆盖。文件应只允许本机账户读取。以下为示例，请将地址和标识替换为实际值。

```json
{
  "url": "https://ci.example.org/delivery",
  "org": "org-id",
  "project": "project-id",
  "directory": "/path/to/project",
  "kind": "service",
  "artifact": "release/manifest.json",
  "auto": true,
  "rollback": true
}
```

类型为 `desktop`、`service`、`package` 或 `website`。可在文件内设置 `token` 供 Bearer 认证。只允许 HTTPS 或本机 127.0.0.1 的 HTTP，不跟随重定向。目标文件的内容指纹在保存设置时绑定，每个阶段核对。变更凭据前应先结束在途发布，修改后重新保存设置。聊天不能指定部署命令或替换目标地址。

已有流水线需要提供以下 JSON POST 接口，可通过自建适配服务转换。司南不会替提供方创建流水线或推断健康条件。

| 字段 | 含义 |
| --- | --- |
| `operation` | 每个发布阶段的唯一操作号。按此去重并持久化回执 |
| `stage`、`action` | 阶段依次为 `verify`、`publish`、`activate`、`health`。回退走 `rollback`、`restored`。首次调用 action 与 stage 相同，查询为 `status` |
| `version`、`prior` | 本次交付文件的 SHA-256、上一个已确认版本或 null |
| `releaseNumber`、`priorNumber` | 可选的本次与先前编号。请求含 `releaseNumber` 时，每次响应须原样带回本次编号，包括查询和回退。生效检查仍须核对指纹。 |
| `kind`、`artifact`、`condition` | 类型、文件相对路径、公开验收条件。条件按数据处理，禁止拼接到命令 |
| `content` | 首次验收和发布时携带相同的 Base64 文件。其他请求不携带 |

返回 2xx 和 JSON，原样带回 `operation`、`version`。进行中返回 `status: "pending"`。结束时返回 `status: "ok"` 或 `"failed"`，并提供非空、可公开的 `evidence`，最多 2000 个字符。响应最多 32 KiB。生效检查通过要有 `observed` 等于实际运行版本且与 version 相符，回退检查则须与 prior 相符。适配服务应先查目标上的实际状态。只回传请求参数无法证明生效。

发布中断后向目标查询原操作号。若超时或证据不符，状态为待核对，点击「核对结果」只查询。停止本地推进不会撤销已发出的请求。通过验收后才会发布和部署。启用回退且存在已确认旧版本时，部署或生效检查明确失败会尝试回退并复验。无法回退的目标应关闭回退授权。自动模式在验收明确失败或已核实恢复旧版时，可将失败依据退回新执行，再独立复核。相同失败文件、已有新任务或结果不明时避免重复执行。

## 关联修复与续接

上游项目在配置中指定一个同组织的来源项目，目标文件内的 `source` 也须是该来源项目 ID。需要真实部署目标和自动发布权限。来源任务开始时绑定授权版本。只有最终仍受阻、确认属于关联上游问题时，才能创建独立修复会话。上游只收到问题分类，在自己的项目范围内复现和处理。不会自动传递原始会话、文件或敏感依据。缺少足够复现信息时保留受阻状态。

目标报告通过且生效版本匹配后，原任务从可用断点续接。任务已被停止、被替换、已另行续接或项目暂停时不会自动唤醒。修复会话不再递归开窗。涉及司南自身更新，另需具备安装权限的本机维护服务核对签收、版本、提交和新进程，普通项目不会因此取得更新客户端的权限。

## 设计依据

- 参考 [GitHub Pages 的仓库发布设置](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)，司南把长期配置集中在项目设置中，也保留从交付记录就近修改配置的入口。回归测试从设置中保存，再从项目详情核对同一份配置，并检查只读项目的限制。
- 选择项目和导出目录时，沿用 [Windows 文件资源管理器](https://support.microsoft.com/en-us/windows/experience/fileexplorer/file-explorer-in-windows)的习惯，分开显示常用文件夹和「此电脑」。司南通过 [GetLogicalDrives](https://learn.microsoft.com/en-us/dotnet/api/system.environment.getlogicaldrives) 获取盘符，选中后才读取目录。Windows 验收对照了系统盘符清单，覆盖跨盘选择、无效路径修正和导出文件回读。
- [GitHub 部署环境](https://docs.github.com/en/actions/concepts/workflows-and-actions/deployment-environments)提供按目标限制发布的参考。司南按组织、项目、目录和文件限制本机目标。
- [SLSA 产物来源](https://slsa.dev/spec/v1.1/provenance)说明如何将交付物与构建来源关联。司南记录执行、复核和文件指纹，未实施完整的 SLSA 认证。
- [Argo Rollouts 分析与渐进发布](https://argo-rollouts.readthedocs.io/en/stable/features/analysis/)区分部署和健康判断。分批切流与业务观测由目标完成。
- [Step Functions 子执行](https://docs.aws.amazon.com/step-functions/latest/dg/connect-stepfunctions.html)与[失败续跑](https://docs.aws.amazon.com/step-functions/latest/dg/redrive-executions.html)提供父子关联和复用有效步骤的参考。

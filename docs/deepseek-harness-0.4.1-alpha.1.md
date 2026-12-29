# DeepSeek Harness 0.4.1-alpha.1 适配

本次将源码插件升级到 `0.2.2`，兼容声明扩展为 `>=0.2.1-rc.2 <=0.4.1-alpha.1`。核对范围为官方 tag `dsh-v0.4.1-alpha.1` 中的全部 17 项[升级指南](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.4.1-alpha.1/docs/upgrade-guide/v0.4.1-alpha.1)。

## 接入边界

Deskfolk 使用 Host 端 Cordis 插件观察会话与工具执行。提问和审批由 Harness 处理，Deskfolk 发送结构化活动信息到本机通知桥。此次保留现有 profile、preset、权限与账户设置，安装验证使用隔离目录。

Deskfolk `v1.3.1` 安装程序随附插件 `0.2.2`，较早的 `v1.3.0` 安装程序附带插件 `0.2.1`。升级 Harness 后，从新安装目录的 `resources/plugins/deskfolk-deepseek-harness` 或本仓库的 `plugins/deskfolk-deepseek-harness` 目录，为实际使用的每个 profile 重新安装 `0.2.2`，具体命令见[插件指南](../plugins/deskfolk-deepseek-harness/README.md)。

## 升级指南核对

| 官方指南目录 | Deskfolk 涉及范围与处理 |
| --- | --- |
| `cordis-bail-result` | 被动事件监听器显式返回 `undefined`，内部观察结果不会中止后续 bail/serial 监听器。新增回归测试注入 `false`，并用真实 Cordis 验证分发行为。插件没有使用已移除的 `isBailed`。 |
| `cordis-fiber-error` | 插件没有导入 `CordisError` 或匹配旧错误码。运行时测试使用 `FiberError.is` 检查永久卸载后的 `DISPOSED`。 |
| `cordis-fiber-liveness` | 插件没有依赖 `fiber.uid`、`assertActive` 或 `runtime.fibers` 的旧结构。运行时测试检查重启后 fiber ID 保持、状态恢复，以及旧调用的完成结果不进入新桥接流。 |
| `cordis-fiber-signal` | 插件清理函数只移除计时器和关闭发送器，不在 abort 监听器中重启或销毁 fiber。运行时测试保留 signal，检查重启与卸载入口的同步中止，以及重启后的新 signal。 |
| `session-modes` | 保持 `tools/execute` waterfall 观察入口，覆盖默认 Agent Mode 的外层 `run_code` 和内层 `edit`。每个工具使用自己的调用 ID。组合包不改写内置 preset。 |
| `inbox-admitting-projection` | 插件读取 Host 的 `userQuestions` 与 `workingDirectory`，没有构造浏览器 `SessionSnapshot`。提问投影继续负责可答问题，新增提交队列投影不生成待答提醒。 |
| `auto-review-response-review` | 插件在工具进入执行管线后观察，不解析自动审查结果文本或专用错误码，不调整权限 preset。原生返回值与异常保持原样。 |
| `cua-preset-tools` | 组合包不声明工具或 Agent preset，不需添加 `tool-cua`。已有电脑操作权限仍由原生提问请求中的 approval intent 识别。 |
| `agent-preset-select` | 没有调用 `agentPresets.recompose`，也不负责切换 preset。 |
| `deepseek-credential-sources` | 没有调用账户服务或凭据授权接口。余额继续由桌面端读取本机 cost-meter 账本，插件不接触账户凭据。 |
| `local-shell-providers` | 没有挂载 Bash/PowerShell provider 或调用 shell 服务。仅观察 `tools/execute` 中的工具名和调用 ID。 |
| `pi-ai-1-12-model-catalog` | 没有选择模型、读取 pi-ai 模型目录或管理 `modelOverrides`。模型配置继续由 Harness 管理，无需修改插件。 |
| `file-creation-mode` | 没有调用 Harness 的 `writeText` 或 `writeBytes`，也没有实现远程文件系统 provider。 |
| `schedule-cleanup` | 没有导入 Schedule 错误类型或处理 `SOURCE_DISPOSAL_FAILED`。 |
| `browser-binary-results` | 没有浏览器 Remote 客户端或文档预览 renderer，也不消费二进制工具结果。 |
| `sidebar-text-preview` | 没有自定义 Harness 侧栏或客户端插件列表。 |
| `workspace-installation-directory` | 没有实现 `IWorkspaces`、创建 Workspace 或修改 Workspace 环境。工作目录只通过原生投影读取。 |

## 原生运行时回归

`runtime-smoke.mjs` 在下列官方精确版本组合中通过。测试 Agent 注册表、工作目录投影与回答器使用隔离夹具。SessionStore、SessionProjectionRegistry、Cordis 分发与 waterfall 使用官方实现。

| Harness | Cordis |
| --- | --- |
| `0.2.1-rc.2` | `4.0.5` |
| `0.3.0-rc.4` | `4.2.1` |
| `0.3.0-rc.5` | `4.2.1` |
| `0.4.0-alpha.1` | `4.2.2-alpha.3` |
| `0.4.1-alpha.1` | `4.3.1-alpha.1` |

各版本覆盖生命周期、目录切换、权限、提问、嵌套工具、原生返回值与错误，以及在调用未完成时重启插件。旧调用结束后仍返回原生对象，新桥接流只接收新执行的数据，永久卸载后不再发送事件。

新版本额外挂载官方 UserQuestionService，验证 `tool/ptc-dispatch` 形成的 continued 提问在 `turn/end` 后保留待答，并由带 surface intent 的迟到 `user/message` 解除。桥接中断言不存在提示词、提问、答案、工具参数、结果或错误正文的私密测试标记。

运行时矩阵已加入 Windows 检查工作流。复现依赖安装和测试的 PowerShell 命令见[插件指南](../plugins/deskfolk-deepseek-harness/README.md#验证与上游契约)。

## 验证入口

在 Windows 仓库根目录执行基础验证。

```powershell
npm test
npm run typecheck
npm run build
npm run test:compat
```

本机复核通过 417 项单元测试、类型检查、构建和上述五组原生运行时测试。构建因系统临时目录的访问限制，将当前进程的 `TEMP` 与 `TMP` 指向 `.cache/build-tmp` 后完成。Electron 集成测试在恢复系统临时目录后执行 `npm run test:compat -- --isolated-runtime`，普通配置和损坏配置两种场景均通过，保留默认沙箱。

安装验证使用 `setup-smoke.mjs`，以打包清单中的文件生成含中文和空格的临时插件目录，调用指定官方 CLI 进行安装、重装、导入和卸载，并检查用户补丁与自定义配置保留。网页版与桌面版 profile 需顺序测试。该流程不启动模型任务，不改动用户真实 profile。

本机已用 npm 发布的 `@deepseek-ai/dsh@0.4.1-alpha.1` 完成上述两种 profile 的验证。`web` 直接调用 npm 安装生成的 `dsh.cmd`。`desktop` 使用测试启动器调用该版本官方导出的 `runCli({ manageDesktopProfile: true })`，在隔离目录中行使安装载体的桌面 profile 管理能力。两个 profile 的安装、重装、导入、卸载及用户设置保留检查均通过。测试未启动最新版 Harness Desktop 图形界面，也未修改本机已安装的 Harness 或真实 profile。

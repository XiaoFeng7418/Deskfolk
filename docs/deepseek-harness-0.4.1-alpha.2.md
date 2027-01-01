# DeepSeek Harness 0.4.1-alpha.2 适配

核对日期为 2027 年 1 月 2 日。Deskfolk `v1.3.2` 随附插件 `0.2.3`，兼容声明扩展为 `>=0.2.1-rc.2 <=0.4.1-alpha.2`。本次核对了官方 `dsh-v0.4.1-alpha.2` 标签、相关升级指南、会话追加与 Agent 释放实现，并执行七组精确版本的原生运行时回归。

## 官方发布线

官方 [GitHub 发布](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.1-alpha.2)于 2027 年 1 月 1 日 09:59 UTC 发布，npm 包 `@deepseek-ai/dsh@0.4.1-alpha.2` 于同日 10:23 UTC 发布。核对时 npm 的 `alpha` 标签指向 `0.4.1-alpha.2`，`latest` 与 `next` 标签仍指向 2026 年 12 月 29 日发布的 `0.4.0-rc.2`。两者均已加入本次运行时矩阵。

这两个版本的 npm CLI 要求 Node.js `^24.22.3 || >=26.13.1`。插件自身的 Node.js 最低版本声明保持为 22，实际启动 Harness 时还须满足对应 Harness 发行版的要求。本机运行时回归使用 Node.js `26.15.1`。

对应源码固定为提交 [`361c7c02f1cdfd9afb63042cbbdf7f909d127754`](https://github.com/deepseek-ai/deepseek-harness/tree/361c7c02f1cdfd9afb63042cbbdf7f909d127754)。变更范围见[官方版本比较](https://github.com/deepseek-ai/deepseek-harness/compare/dsh-v0.4.1-alpha.1...dsh-v0.4.1-alpha.2)。

## 插件升级与行为边界

升级到 Harness `0.4.1-alpha.2` 时，请从 Deskfolk `v1.3.2` 安装目录的 `resources/plugins/deskfolk-deepseek-harness`，或仓库的 `plugins/deskfolk-deepseek-harness` 目录，为每个实际使用的 profile 重新安装插件 `0.2.3`。这会更新官方插件管理器读取的兼容声明，安装命令见[插件指南](../plugins/deskfolk-deepseek-harness/README.md)。使用其他受支持 Harness 版本且接入正常时，可继续保留现有插件。

此次生产插件继续使用已有的会话、提问、审批、工具和 Agent 生命周期观察入口，修改集中在兼容声明与验证。组合包不更换用户 preset，不调整权限、账户或模型配置。测试使用隔离目录与本机临时接收端，不修改用户真实 profile，不调用模型。

### Fiber 与静态依赖

Cordis `4.3.1-alpha.3` 的 Fiber 可以被 `await`，其结果为插件返回值。插件返回 `undefined` 时，`await ctx.plugin(...)` 也会得到 `undefined`。运行时测试现在先保存 `ctx.plugin(deskfolk)` 返回的 Fiber，再等待该 Fiber 就绪，以保留后续重启与卸载所需的句柄。

新版 `fiber.inject` 改为 getter，动态变更依赖时使用 `fiber.setInject()`。Deskfolk 使用模块级静态 `export const inject`，没有读取或修改 `fiber.inject`，生产插件无需调整该处。

### 日志追加拒绝

新增的 `session/before-append` 可以返回拒绝值或抛出异常，阻止候选事件进入会话日志。Deskfolk 监听成功提交后的 `session/event`。原生运行时回归分别拒绝了审批事件、回合开始事件，以及包含目录切换和审批的原子批次，并检查日志长度和桌宠接收端均未变化。撤销校验器后，正常事件仍能追加和传递。

### 会话删除与 Agent 释放

官方会话控制器删除会话时会释放持有的 Agent。测试挂载官方 `AgentRegistry`，在工具与提问尚未完成时调用原生 detach，验证注册表移除 Agent，桌宠收到 `agent/disposed` 后恢复 idle、清空工具动作与待答提醒。之后完成的原生工具结果和用户答案仍按原对象返回，已释放会话不会再向桌宠发送事件。

该回归覆盖删除流程所用的 Agent 释放边界。测试没有启动完整 Harness Desktop 图形界面，也没有驱动完整 Workspace 删除控制器。客户端的 `api-session/removed` 表示会话历史已从存储移除，Deskfolk 使用 Host 生命周期，无需额外监听该客户端事件。

## 升级指南核对

官方 alpha.2 标签中的 [alpha.1 指南目录](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.4.1-alpha.2/docs/upgrade-guide/v0.4.1-alpha.1)有 28 项。此前已核对的 17 项保留在 [alpha.1 适配记录](deepseek-harness-0.4.1-alpha.1.md)。下表覆盖该目录后续补充的 11 项，以及 [alpha.2 指南](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.4.1-alpha.2/docs/upgrade-guide/v0.4.1-alpha.2)新增的 1 项。

| 官方指南目录 | Deskfolk 涉及范围与处理 |
| --- | --- |
| `cordis-fiber-inject` | 保持静态依赖声明，没有动态修改 `fiber.inject`。 |
| `cordis-fiber-settle` | 运行时测试保留 Fiber 句柄，再等待其就绪，覆盖重启和卸载。 |
| `cordis-class-dispatch` | 生产入口为普通 `apply(ctx)` 函数，不依赖 `this` 或 `new.target`。 |
| `cordis-component-type` | 没有导入旧版 Plugin 类型，也不构造 Cordis 组件类型。 |
| `cordis-fiber-failure` | 生产插件不等待其他插件的 Fiber，也不假定该等待的拒绝值一定为 Error。现有运行时回归继续检查 `FiberError` 和永久卸载后拒绝重启。 |
| `cordis-get-visibility` | 没有依赖 `ctx.get()` 的旧 strict 参数，也不读取服务内部可见性。 |
| `cordis-listener-disposer` | 清理由 `ctx.effect()` 注册，不依赖监听器 disposer 返回布尔值，也没有旧 TypeScript 返回类型声明。 |
| `cordis-symbol-hosts` | 没有访问 reflect、registry、accessor、mixin 等内部宿主符号。 |
| `api-session-removed-event` | 使用 Host 端 `agent/disposed`，保持客户端删除协议独立。新增原生注册表释放回归。 |
| `workspace-session-delete-client` | 插件不实现 Workspace 客户端或删除界面，删除所需的 Host 清理边界已验证。 |
| `mcp-oversized-instructions` | 没有实现 MCP server 或读取 MCP 指令文本。桥接继续排除提示词与工具内容。 |
| `web-search-default-search-api` | 没有直接调用 `web.search` 或解析搜索事件。余额继续依据本机 cost-meter 账本估算，不能据此推断覆盖每项搜索费用。 |

官方变更新增 `session/before-append`、会话删除与关联资源清理，虽然没有各自独立的 alpha.2 迁移指南，仍按上文补做实现核对与运行时回归。

## 原生运行时矩阵

以下七组均已在本机运行 `runtime-smoke.mjs` 并通过。Cordis 版本固定为对应官方源码标签中的版本。`0.4.0-rc.2` 的官方锁文件将 Cordis 指向 `vendor/cordis`，该标签内包版本为 `4.3.0`。

| Harness | Cordis |
| --- | --- |
| `0.2.1-rc.2` | `4.0.5` |
| `0.3.0-rc.4` | `4.2.1` |
| `0.3.0-rc.5` | `4.2.1` |
| `0.4.0-alpha.1` | `4.2.2-alpha.3` |
| `0.4.0-rc.2` | `4.3.0` |
| `0.4.1-alpha.1` | `4.3.1-alpha.1` |
| `0.4.1-alpha.2` | `4.3.1-alpha.3` |

各版本覆盖会话生命周期、工作目录切换、权限、提问、嵌套工具、原生返回值与异常、调用未完成时重启插件，以及卸载后不再发送事件。`0.4.1-alpha` 两个版本还使用官方 UserQuestionService，覆盖 continued PTC 提问的保留及迟到答案解除。`0.4.1-alpha.2` 额外验证追加拒绝和原生 AgentRegistry 释放。

Cordis、SessionStore 和 SessionProjectionRegistry 均使用官方实现。工作目录投影、Agent 对象与回答器由测试提供。`0.4.1-alpha.2` 使用官方 AgentRegistry，其余版本使用最小注册表。桥接内容检查包含私密标记断言，提示词、问题、答案、工具参数、结果和异常正文均未传给桌宠。

七组运行时也已加入 `.github/workflows/windows-check.yml`。可复现的精确依赖安装与测试命令见[插件验证指南](../plugins/deskfolk-deepseek-harness/README.md#验证与上游契约)。运行时测试覆盖 Host 插件契约，完整桌面应用、安装器和界面验收另见本次 Deskfolk 发布验证记录。

## 官方 CLI 安装验证

精确 npm CLI `@deepseek-ai/dsh@0.4.1-alpha.2` 已顺序通过 `setup-smoke.mjs` 的 `web` 和 `desktop` 两种隔离 profile。测试按安装包清单复制插件到含中文和空格的目录，完成安装、重装、ESM 导入与卸载，并验证原有自定义字段、基础 bundle 和用户 `cordis.patch.yml` 保留，安装文件与随包源文件字节一致。

`web` 使用精确 npm CLI 的 `dsh.cmd`。`desktop` 使用测试启动器调用同一官方包导出的 `runCli({ manageDesktopProfile: true })`，额外限制 `DSH_HOME` 只能指向本轮临时测试目录。测试没有启动完整 Harness Desktop，也未修改本机真实 profile。

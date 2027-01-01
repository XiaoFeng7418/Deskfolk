# Deskfolk × DeepSeek Harness

这是 Harness 的原生 Cordis 插件组合包。插件监听会话、提问、审批和工具事件，通过带认证的本机桥接把状态交给 Deskfolk。桌宠把这些活动归在 `DeepSeek Harness` 下。

源码插件 `0.2.3` 声明的 Harness 兼容范围为 `>=0.2.1-rc.2 <=0.4.1-alpha.2`。已分别用 `0.2.1-rc.2`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-alpha.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 和 `0.4.1-alpha.2` 的官方运行时验证。插件需要 Node.js 22 或更高版本。npm 版 `dsh` 另有 Node.js 版本要求，`0.4.0-rc.2` 和 `0.4.1-alpha.2` 均要求 `^24.22.3 || >=26.13.1`。

Deskfolk `v1.3.2` 安装程序随附插件 `0.2.3`，可直接使用安装目录中的脚本接入 Harness `0.4.1-alpha.2`。较早的 Deskfolk `v1.3.1` 和 `v1.3.0` 安装程序分别附带插件 `0.2.2` 和 `0.2.1`。需要更新已安装的插件时，请为实际使用的每个 Harness profile 运行安装脚本。

截至 2027 年 1 月 2 日，官方 npm 的 `latest`、`next` 标签均为 `0.4.0-rc.2`，`alpha` 标签为 `0.4.1-alpha.2`。插件对这两条发布线都做了精确运行时验证，选择 Harness 发布线时请结合其官方发布说明。

## 是否需要重装

- 升级到 Harness `0.4.1-alpha.2` 时，请从 Deskfolk `v1.3.2` 安装目录或本仓库源码目录，为每个使用中的 profile 重新安装插件 `0.2.3`，更新兼容声明。本版保留现有观察逻辑，核对了 Cordis Fiber 契约，并补上日志追加拒绝、原生 Agent 释放及 npm `latest` 发布线的运行时回归。
- 使用较早 Harness 且原插件工作正常时，可以继续使用。`0.2.1` 已补上 Windows 默认安装路径，`0.2.2` 已显式丢弃被动事件监听器的返回值，适配 Cordis 4.3 的 bail/serial 契约。`0.2.3` 包含这些修复。
- 首次接入、使用更早版本或移动插件目录时，请在每个实际使用的 profile 里运行一次安装命令。桌面版和网页版都在用时，分别为 `desktop` 和 `web` 安装同一个组合包。SDK 和 ACP 使用启动时选定的 profile。
- **请勿同时启用独立的桌宠自启动插件。** 本组合包已包含自启动功能。若已另装同类插件，请先停用或移除，避免重复启动或绕过桌宠的启动偏好。

## 安装到实际使用的 profile

在 Deskfolk 安装目录下的 `resources/plugins/deskfolk-deepseek-harness/` 打开 PowerShell。使用源码时，进入仓库的 `plugins/deskfolk-deepseek-harness/` 目录。下面的安装和移除命令都在该插件目录运行。可在安装命令末尾加 `--dry-run` 预览目标和参数。

### 桌面版

1. 打开 Harness Desktop 初始化 profile，在应用菜单 **Manage dsh Command…** 中注册随附的 `dsh` 命令。直接指定启动器路径时可跳过注册。
2. 完全退出 Harness Desktop。打开新的 PowerShell 窗口，进入插件目录。若 PATH 中还有 npm 版 `dsh`，请使用第二条命令并替换安装路径。两条命令任选其一。

```powershell
node setup.mjs --profile desktop
node setup.mjs --profile desktop --dsh-command "<Harness 安装目录>/resources/runtime/cli/bin/dsh.cmd"
```

安装后重新启动 Harness Desktop。更多信息见[官方 Desktop 文档](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/apps/desktop/README.md#bundled-command-runtime)。

### 网页版

在运行 Harness Web 服务的电脑上执行 `dsh --version`，确认用于启动服务的 CLI 满足兼容范围。`0.1.x` 需要先升级。首次使用时启动一次 `dsh web` 初始化 profile，随后停止服务。进入插件目录执行以下命令，完成后重新启动 `dsh web`。

```powershell
node setup.mjs --profile web
```

网页服务和 Deskfolk 必须在同一台电脑上运行。仅在本机浏览器里打开远程 Harness 网页无法连接本机桌宠。桌宠的“打开 DeepSeek Harness”按钮只会尝试唤起桌面版，网页版用户请在原网页处理提问和审批。

### 检查接入及自定义目录

打开 Deskfolk，选择跟随“全部”或“DeepSeek”。在 Harness 中打开一个会话，查看桌宠设置中最近收到的事件。没有已加载的会话时，插件可能暂时没有事件可发送。历史事件只能说明此前收到过数据。

脚本读取所选 profile 的 `package.json` 来确认目标，然后调用官方的 `dsh plugin --profile <name> add file:<插件目录>`。Harness 管理依赖、写锁、兼容检查和组合包列表，保留用户现有的 `cordis.patch.yml`。

可通过 `--dsh-home` 指定 Harness home，通过 `--profile-dir` 直接指定已有的 `<DSH_HOME>/profiles/<name>`，或通过 `--dsh-command` 指定 `dsh` 启动器。未指定 home 时优先使用环境变量 `DSH_HOME`，默认值为 `~/.dsh`。

```powershell
node setup.mjs --profile-dir "D:/HarnessHome/profiles/web" --dry-run
node setup.mjs --profile web --dsh-home "D:/HarnessHome" --dsh-command "D:/Harness/dsh.cmd"
```

Windows 的 `.cmd` 和 `.bat` 启动器支持空格、中文及常见路径符号。包含 `%`、双引号或控制字符的参数会被拒绝，以免被命令解释器展开。可换用不含这些字符的插件目录或可执行启动器。

## 桌宠表现

| Harness 原生信息 | Deskfolk 行为 |
| --- | --- |
| `turn/start`、`agent/status` | 开始或更新工作状态 |
| 主会话 `turn/end` 且 `reason.kind = completed` | 完成庆祝 |
| `approval/asked`、`approval/decided` | 权限提醒与解除 |
| `user-questions/request` 中的 `intent.kind = approval` | 显示电脑操作等权限请求，收到取消或超时信号后解除提醒 |
| `user-questions/request` 与 `userQuestions` 原生投影 | 提问提醒，已继续执行、仍可回答的问题保持待答 |
| `working-directory/change`、`workspace-root/change` | 跟随当前本机工作目录切换项目，不重复播报工作开始 |
| `tools/execute` 中的命令与文件写入工具 | 敲键盘或写字；工具真正进入执行阶段后开始 |
| `turn/end` 的中止、错误或其他结束原因 | 按真实原因结束工作状态 |
| `turn/end` 错误代码 `QUOTA` / `ACCOUNT_QUOTA` | 额度耗尽反馈；`RATE_LIMIT` 作为请求失败处理 |
| `agent/disposed`、插件卸载或连接失效 | 清理工作与工具动作 |
| 每 5 秒一次的当前状态快照 | Deskfolk 重启后恢复正在工作的会话和待答提醒 |

子 Agent 使用 Harness 的 `origin: subagent` 标记，完成时不会替主会话报完成。普通 fork 的 `parentSession` 表示历史继承，不会被误判成运行中的子 Agent。多项目工作可与 Codex、Claude Code 一起聚合。

插件优先调用 `getProjections`，旧版回退到 `snapshot`，从 `userQuestions` 和 `workingDirectory` 读取可恢复的提问及当前本机目录。投影出错时会忽略该项的旧值。插件把工具结果、用户回答和错误原样交还 Harness。桥接异步发送，Deskfolk 关闭或暂时无法连接时不会阻塞模型和工具执行。连续 20 秒失联后，Deskfolk 清理该会话的工作和提醒。连接恢复后，新快照会同步当前状态。

Harness `0.4.1-alpha` 系列默认的 Agent Mode 使用 `run_code`。插件继续在 `tools/execute` 执行管线观察外层和内层工具，并分别保留调用 ID。继续执行中的 PTC 提问仍由原生 `userQuestions` 投影恢复。`inbox` 和 `admitting` 投影描述提交与接纳流程，插件只从原生提问与审批事件生成待答提醒。

`0.4.1-alpha.2` 新增的 `session/before-append` 可以拒绝日志追加。插件只观察成功提交的 `session/event`，被拒绝的候选审批和回合不会触发桌宠状态。会话删除释放原生 Agent 时，插件收到 `agent/disposed` 后清理待答与工具动作，迟到的原生调用结果仍正常返回。新增回归验证了这两条运行时边界，未启动完整 Desktop 会话删除界面。契约与覆盖范围见[alpha.2 适配说明](../../docs/deepseek-harness-0.4.1-alpha.2.md)，此前的指南核对记录保留在[alpha.1 适配说明](../../docs/deepseek-harness-0.4.1-alpha.1.md)。

余额由 Deskfolk 桌面端读取。默认账本位于 `~/.dsh/storages/cost-meter/ledger.json`。如果 Harness 使用自定义目录，启动 Deskfolk 时也要设置相同的 `DSH_HOME`。桌宠根据最近一次账户余额和此后的官方渠道支出估算余额，有分渠道明细时会排除第三方网关与套餐。若 `external_usage.json` 中的同账户外部用量无法可靠计价，桌宠保留账本最近一次余额。桌宠不会把事件中的 token 数量换算成剩余额度。

## 随 Harness 启动桌宠

插件启动 1.5 秒后检查一次 Deskfolk 是否已在运行。

- 用户关掉「随 DeepSeek Harness 启动」（`preferences.json` 的 `startWithDeepSeekHarness: false`），或指定只跟随 Codex 或 Claude Code 时，插件不会启动桌宠。
- 插件通过 `%APPDATA%\liquid-glass-pet\bridge.json` 中的端口判断桌宠是否在运行。如果端口已开放，插件跳过启动。
- 安装版 Deskfolk 运行时会把可执行文件路径写入 `launch.json`。路径缺失或已失效时，插件依次检查环境变量 `DESKFOLK_EXE`、`%LOCALAPPDATA%\Programs\Deskfolk\Deskfolk.exe`、旧版 `Liquid Glass Pet` 目录和 `C:\Program Files\Deskfolk\Deskfolk.exe`。自定义安装位置的用户可以先手动启动一次桌宠来记录新路径。
- 插件通过 `explorer.exe` 启动桌宠。Harness 退出后桌宠仍可继续运行。Windows 无法启动 Explorer 时，插件会处理启动错误。`dsh-launch.lock` 记录最近的启动尝试，30 秒内减少重复请求。要确认桌宠已就绪，请查看设置中的「本地通知桥」。

这段逻辑在 `launch-pet.mjs`，用注入的 `run`/`exists`/`probe` 做了单元测试（`launch-pet.test.mjs`），测试不会启动真实桌宠。

## 移除

完全退出对应的 Harness 应用后，在插件目录运行以下命令。

```powershell
node setup.mjs --profile web --uninstall
```

桌面版把 `web` 换成 `desktop`。如安装时指定了 `--dsh-command` 或 `--dsh-home`，卸载时也请指定相同参数。脚本通过官方 `dsh plugin ... remove deskfolk-deepseek-harness` 卸载所选 profile 中的组合包，之后重新启动对应应用。

## 本机数据范围

- 只发送来源、进程内流标识、会话 ID、工作目录、turn 编号、顺序号、时间、状态、工具名/调用 ID、待答类型及结束/错误代码。
- 不发送提示词、模型回复、提问内容、用户答案、工具参数、工具结果或 API 凭据。
- 桥接只请求 `127.0.0.1`，拒绝重定向，使用 Deskfolk 的 `%APPDATA%/liquid-glass-pet/bridge.json` 中的临时端口和令牌。自定义 Deskfolk 数据目录时设置 `PET_USER_DATA`。
- 插件不读取 Harness 凭据，也不扫描用户的持久对话日志文件；恢复来自 Harness 提供的内存会话和原生投影。
- 权限和提问仍在 Harness 界面中处理，Deskfolk 只呈现提醒。

## 验证与上游契约

在项目根目录运行插件和桌面适配器测试。

```powershell
node --test plugins/deskfolk-deepseek-harness/*.test.mjs electron/deepseek*.test.ts
```

测试使用独立临时 profile，覆盖配置保留、明确选择目标、官方安装/卸载参数和 Windows 启动器参数转义，不安装到用户实际使用的 Harness。

要验证 Windows 安装包内的文件，可以用下面的命令分别测试 npm 版和桌面版。脚本按项目打包清单复制文件到临时目录，调用指定的官方 CLI 安装、重装、导入、卸载，并检查用户补丁和自定义设置是否保留。请逐个运行，避免竞争同一个锁。npm 版需要在 PATH 中提供 pnpm，本轮验证使用 pnpm `11.28.5`。

```powershell
node plugins/deskfolk-deepseek-harness/setup-smoke.mjs dsh web
node plugins/deskfolk-deepseek-harness/setup-smoke.mjs "<Harness 安装目录>/resources/runtime/cli/bin/dsh.cmd" desktop
```

还可用七个版本的官方运行时逐个验证。以下 PowerShell 脚本将精确版本依赖和 npm 缓存放在 Git 忽略的 `.cache` 目录中。它只安装测试会用到的运行时包，使用 `--legacy-peer-deps` 避免引入完整应用的 peer 依赖。

```powershell
$versions = [ordered]@{
  '0.2.1-rc.2' = '4.0.5'
  '0.3.0-rc.4' = '4.2.1'
  '0.3.0-rc.5' = '4.2.1'
  '0.4.0-alpha.1' = '4.2.2-alpha.3'
  '0.4.0-rc.2' = '4.3.0'
  '0.4.1-alpha.1' = '4.3.1-alpha.1'
  '0.4.1-alpha.2' = '4.3.1-alpha.3'
}
foreach ($v in $versions.Keys) {
  $dir = ".cache/harness-runtime-smoke/$v"
  $modules = 'scope', 'session', 'session-projection'
  if ($v -ne '0.2.1-rc.2') {
    $modules += 'error', 'llm', 'session-data', 'session-data-persisted', 'session-persistence', 'session-store'
  }
  if ($v -in @('0.4.1-alpha.1', '0.4.1-alpha.2')) {
    $modules += 'agent', 'tools', 'typert-protocol', 'user-questions'
  }
  $packages = $modules | ForEach-Object { "@deepseek-ai/dsh-$_@$v" }
  npm --cache .cache/npm-harness-runtime install --prefix $dir --ignore-scripts --no-audit --no-fund --package-lock=false --save-exact --legacy-peer-deps "@deepseek-ai/cordis@$($versions[$v])" @packages
  if ($LASTEXITCODE) { throw "安装运行时 $v 失败" }
  node plugins/deskfolk-deepseek-harness/runtime-smoke.mjs --runtime-dir $dir
  if ($LASTEXITCODE) { throw "验证运行时 $v 失败" }
}
```

该验证把插件挂入真正的 Cordis、SessionStore 和 SessionProjectionRegistry，用工作目录投影和测试回答器触发生命周期、目录切换、权限、提问、嵌套工具及完成事件。它检查返回值和错误保持原样、被动监听允许后续监听器执行、重启前未完成的调用正常返回、旧执行不向新流发送事件，以及卸载后监听器已移除。`0.4.1-alpha.1` 和 `0.4.1-alpha.2` 还挂载官方 UserQuestionService，验证 PTC 提问在回合完成后继续待答及迟到回复解除，并检查 Cordis 同步中止信号与 FiberError 契约。`0.4.1-alpha.2` 额外挂载官方 AgentRegistry，检查原生 Agent 释放及追加拒绝后的行为。其余版本使用最小 Agent 注册表。测试只创建临时本机接收端，结束后关闭连接与定时器并删除测试桥接文件，不启动真实 Harness 应用、不修改用户 profile、不调用模型。

以下链接固定在历史版本 `0.2.1-rc.2` 的[源码提交](https://github.com/deepseek-ai/deepseek-harness/tree/687f282e8625c6b8d11ff58211a90524be2e4317)。新版会话存储已拆分为多个包，具体组合见上面的运行时验证。

上游依据：[组合包安装](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/docs/user/develop/basic/publish.md)、[Agent 生命周期](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/packages/core/agent/src/runtime-types.ts)、[会话事件](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/packages/core/session/src/types.ts)、[权限事件](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/packages/interaction/user-approval/src/types.ts)、[提问事件](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/packages/interaction/user-questions/src/types.ts)、[工具执行管线](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/packages/core/tools/src/index.ts)。

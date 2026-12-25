<p align="center"><img src="docs/images/promo/deskfolk-hero.png" alt="Deskfolk：住在桌面上的若叶睦"></p>

# Deskfolk

住在 Windows 桌面上的若叶睦。她会陪你等 AI 编程助手干活：开始工作、需要你回答、任务完成，她都会告诉你。

> 本分支基于 v1.1.1，包含新版 Codex、DeepSeek Harness 和桌面交互改动。[上游 v1.1.1 安装包](https://github.com/DeriitoMe/Deskfolk/releases/tag/v1.1.1) 不含这些改动。请使用本分支的构建，或按[开发说明](#开发)从源码运行。

[接入 Agent](#支持的-agent) · [怎么互动](#怎么互动) · [English](#english)

## 她能做什么

<p align="center"><img src="docs/images/promo/deskfolk-features.png" alt="开始工作、跑命令、改文件、等你回复、任务完成、多项目同时进行"></p>

<img src="docs/images/promo/deskfolk-typing.gif" alt="跑命令时敲键盘" width="220" align="right">

- **知道 Agent 在做什么**：开始工作、跑命令、改文件、等你回复、任务完成，都会变成她的动作和气泡。两个以上项目同时进行时，她会进入全力工作。
- **可以摸，也可以拖**：鼠标经过时她会看过来；点一下是摸头，连点十下会委屈；拖起来会晃，绕着她转三圈会头晕。
- **安静地陪着**：没事的时候会打盹、给黄瓜浇水、抱着吉他发呆；设置的“通知与陪伴”里可关闭彩蛋动作和音乐。任务完成时会跳起来拉响礼花筒。右键她会举起额度木牌，显示 Codex 额度、Claude Code 会话用量或 DeepSeek 余额。
- **换装和语言**：设置里可以换上红色贝雷帽装，也可以把界面切换成 English。

<br clear="right">

<p align="center"><img src="docs/images/promo/deskfolk-beret-outfit.png" alt="新服装：红色贝雷帽装"></p>

## 支持的 Agent

| Agent | 接入方式 |
| --- | --- |
| Codex | 自动读取本机工作记录和项目归属。会话跳转和草稿需要支持深链接的 Windows 桌面版。 |
| DeepSeek Harness | 使用随本分支打包的 [dsh 插件 0.2.0](plugins/deskfolk-deepseek-harness/README.md)，按所用的 profile 安装。 |
| Claude Code | 使用随包附带的 [Claude Code 插件](plugins/deskfolk-claude-code/README.md)，需要 Node.js。 |

**Codex** 的适配依据包括 Windows 桌面版 `26.1218.6710.0` 和本机 CLI `0.180.0-alpha.5.1` 的记录。另用 CLI `0.180.0` 和 `0.181.0-alpha.22` 离线核对了接口定义。项目归属优先读取本地 SQLite，兼容旧版 JSON。工作、异步提问、思考、工具调用、上下文压缩和子代理活动依赖本机日志中的实际事件。日志中缺少可靠的 Codex 审批信号，权限操作请在 Codex 内处理。

**DeepSeek Harness** 已分别用 `0.2.1-rc.2`、`0.3.0-rc.4`、`0.3.0-rc.5` 和 `0.4.0-alpha.1` 的运行时验证。桌面版先启动一次，安装随附的 `dsh` 命令，再完全退出 Harness。升级旧插件时也要重新安装。下面以桌面版为例，网页版将 `desktop` 换成 `web`。按安装方式任选一条命令。

```powershell
# 从本分支源码根目录运行
node plugins/deskfolk-deepseek-harness/setup.mjs --profile desktop
# 使用本分支的安装包时，按实际安装位置调整路径
node "$env:LOCALAPPDATA\Programs\Deskfolk\resources\plugins\deskfolk-deepseek-harness\setup.mjs" --profile desktop
```

重新启动 Harness。使用 npm 版 `dsh@0.4.0-alpha.1` 时，Node.js 版本需满足 `^24.22.3 || >=26.13.1`。多个 CLI 共存时可用 `--dsh-command` 指定桌面版启动器。安装预览、卸载、运行时验证和自定义目录见[插件指南](plugins/deskfolk-deepseek-harness/README.md)。

接入 Claude Code：安装 Deskfolk 后在 PowerShell 运行下面的命令，然后重新打开 Claude Code。装在其他目录时把路径换成实际安装目录下的 `resources\plugins\deskfolk-claude-code\setup.mjs`；使用源码时在项目根目录运行 `node plugins/deskfolk-claude-code/setup.mjs`。

```powershell
node "$env:LOCALAPPDATA\Programs\Deskfolk\resources\plugins\deskfolk-claude-code\setup.mjs"
```

在设置的“跟随”里可以选择 **全部 / DeepSeek / Codex / Claude Code**，只看你关心的那一个。

## 下载安装

1. 按下方步骤构建本分支，在 `release/` 找到生成的 Windows x64 安装程序。
2. 先退出正在运行的 Deskfolk，再运行安装程序。更新安装沿用原有设置、通知记录和桌面位置。
3. 本地默认构建没有数字签名。请核实文件来源，收到校验值时可用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 核对。

## 怎么互动

| 操作 | 反应 |
| --- | --- |
| 移动鼠标 | 眼睛、头和身体跟着看 |
| 左键点击 | 摸头；连点十下会委屈 |
| 按住拖动 | 把她拎起来晃一晃 |
| Shift + 左键点击 | 打开“当前项目”，查看待答、授权、子代理和今日小结，可跳转到对应 Codex 会话 |
| 右键点击她 | 查看当前跟随助手的额度或余额 |
| 拖入本地文件 | 确认路径后打开 Codex 新对话草稿 |
| 右键托盘图标 | 设置、当前项目、看晨报、勿扰模式、退出 |

**今日小结** 默认开启，显示当天的项目数、成功完成轮数和观察到的工作时间。并行工作只计一次，待答和系统休眠期间暂停计时。可在“通知与陪伴”里关闭并清除汇总。重新开启后从当前状态开始，跨日按本机时间重置。

**待机漫步和贴边探头** 默认关闭。可选左右 80、160 或 240 px 的活动范围，工作时回到原位。打开贴边后，拖到屏幕的左右或底部边缘即可触发，拖回即可取消。“减少动态效果”会暂停移动。

**额度与余额** 随“跟随”设置切换。Codex 优先使用官方 CLI 的只读额度查询，也可从日志读取。DeepSeek 余额基于 `~/.dsh/storages/cost-meter/ledger.json` 中的最近读数和可核对的官方渠道支出估算。自定义目录请为 Deskfolk 设置相同的 `DSH_HOME`。若外部用量无法可靠计价，会保留账本最近读数。可在 `%APPDATA%\liquid-glass-pet\deepseek-quota.json` 写入 `{"total":25.5,"currency":"CNY"}` 临时指定余额，移除该文件后恢复账本读取。

## 隐私

- 设置和最近通知保存在本机。插件通过仅监听 `127.0.0.1` 的本机接口传递会话标识、工作目录、状态等信息，不传输提示词、回答、代码或密钥。
- 今日小结的 `recap.json` 只保存当天的统计值和用于去重的有限数量散列，不含原始对话和项目路径。关闭小结不影响通知历史。
- 拖放一次最多接收 8 个本地项目，路径文字总长最多 900 个字符。请先在系统对话框检查路径。确认后仅将路径交给 Codex 草稿，桌宠不会上传文件、添加附件或发送消息。请在 Codex 里选择项目并决定是否发送。

## 开发

需要 Windows 和 Node.js 24。

```powershell
npm ci
npm run dev        # 开发模式
npm run typecheck  # TypeScript 检查
npm test           # 单元测试
npm run build      # 生产构建
npm run test:compat # 构建后运行，使用独立临时目录和模拟会话
npm run dist:win   # 生成安装包到 release/
```

架构、状态规则和验证方法见[维护交接文档](docs/AGENT_HANDOFF.md)。

## 说明

若叶睦是《BanG Dream!》系列的角色，角色版权归原作方所有。本项目是非官方的粉丝作品。

---

## English

Deskfolk is a small Windows desktop companion featuring a chibi Wakaba Mutsumi. She keeps you company while AI coding agents work, and lets you know when a task starts, when the agent needs your answer, and when the task is done.

- **Agent status at a glance**: working, running commands, editing files, waiting for you and celebrating completed tasks. She switches to full-power work when two or more projects run at once.

**Build and install.** This branch adds compatibility and desktop features to v1.1.1. The [upstream installer](https://github.com/DeriitoMe/Deskfolk/releases/tag/v1.1.1) predates these changes. On Windows with Node.js 24, run `npm ci` followed by `npm run dev` to work from source. Run `npm run dist:win` for an unsigned x64 installer in `release/`. Exit Deskfolk before installing.

### Connect your agents

- **Codex** reads local session events and project assignments from SQLite or legacy JSON. The reference versions were Windows Desktop `26.1218.6710.0` and CLI `0.180.0-alpha.5.1`. We also checked the CLI schemas for `0.180.0` and `0.181.0-alpha.22` offline. Session links and drafts require the Windows Codex app. Handle approvals in Codex, as its logs do not reliably expose them.
- **DeepSeek Harness** uses the [bundled plugin](plugins/deskfolk-deepseek-harness/README.md) version `0.2.0`. We tested runtimes `0.2.1-rc.2`, `0.3.0-rc.4`, `0.3.0-rc.5` and `0.4.0-alpha.1`. The npm CLI for the last version requires Node.js `^24.22.3 || >=26.13.1`. Initialize your profile, then exit Harness. Run `node plugins/deskfolk-deepseek-harness/setup.mjs --profile desktop` from the source root or `node setup.mjs --profile desktop` from the installed `resources/plugins/deskfolk-deepseek-harness` directory. Use `web` for the browser profile. Repeat after upgrading the plugin and restart Harness.
- **Claude Code** uses the [bundled plugin](plugins/deskfolk-claude-code/README.md). Run `node "$env:LOCALAPPDATA\Programs\Deskfolk\resources\plugins\deskfolk-claude-code\setup.mjs"` in PowerShell and restart Claude Code.

### Use Deskfolk

- **Shift-click** the pet for projects, pending questions, Harness approvals, subagent counts and Codex session links. Set **Follow** to All, DeepSeek, Codex or Claude Code to filter the dashboard and quota board.
- **Click** to pat, drag to reposition or right-click to see quota or balance. The settings include an English interface, the crimson beret outfit, optional idle wandering and edge peeking. Both movement features start off.
- **Drop files** onto the pet to review up to 8 local paths totaling 900 characters. Confirming opens a new Codex draft containing the paths. Choose a project and send manually. Deskfolk never uploads or attaches files.
- **Daily recap** starts enabled. It keeps today's totals and a bounded set of hashes locally. Parallel work counts once, waiting and sleep pause the clock, and turning it off clears the recap. The loopback bridge exchanges status and identifiers without prompts, replies, code or credentials.
- **DeepSeek balance** is an estimate from the local cost meter under `DSH_HOME` (default `~/.dsh`). To override it, save `{"total":25.5,"currency":"CNY"}` in `%APPDATA%\liquid-glass-pet\deepseek-quota.json`. Delete the override to resume ledger readings.

Run `npm run typecheck` and `npm test` to check the source. Run `npm run build` before `npm run test:compat` for the isolated Electron integration test.

Wakaba Mutsumi is a character from the BanG Dream! franchise; all character rights belong to their owners. This is an unofficial fan project.

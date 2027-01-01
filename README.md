<p align="center"><img src="docs/images/promo/community.png" alt="Deskfolk 社区版 · 小睦在桌面，帮你看进度。支持 Windows x64 上的 Codex、DeepSeek Harness 和 Claude Code。"></p>

<p align="center">
  <strong><a href="https://github.com/XiaoFeng7418/Deskfolk/releases/download/v1.3.2/Deskfolk-Setup-1.3.2-x64.exe">下载 v1.3.2 · Windows x64</a></strong>　·　<a href="https://github.com/XiaoFeng7418/Deskfolk/releases/tag/v1.3.2">发行说明</a>　·　<a href="https://github.com/XiaoFeng7418/Deskfolk/releases/download/v1.3.2/SHA256SUMS.txt">SHA256</a>　·　<a href="#english">English</a>
</p>

# Deskfolk 社区版

同时开着几个项目，哪个还在跑，哪个在等你回答？若叶睦会在 Windows 桌面上用动作和气泡提醒你。**按住 Shift 单击小睦**，就能把 Codex、DeepSeek Harness 和 Claude Code 的进度放在一起看。

此社区版基于 [DeriitoMe/Deskfolk](https://github.com/DeriitoMe/Deskfolk) v1.1.1，由本仓库的 `stable` 分支持续维护。感谢原作者和贡献者。

[安装与升级](#安装与升级) · [接入助手](#接入助手) · [桌面互动](#桌面互动) · [本地数据](#本地数据) · [开发与验证](#开发与验证)

**v1.3.2 更新**　验证 DeepSeek Harness `0.4.1-alpha.2` 与 npm 主线 `0.4.0-rc.2`，修复 Claude Code 旧轮次事件误解除新提问的问题。项目页的操作提示、实时刷新的键盘焦点和启动按钮状态也更加稳定。

## 哪些项目在等我？

打开「当前项目」，点 **待处理**，就能看到等回答或等授权的项目。图中的 4 个演示项目有 2 个需要处理。处理完最后一条提醒，对应的卡片就会从这个列表里移出。

<p align="center"><img src="docs/images/promo/community-projects.png" width="800" alt="当前项目演示。顶部仍统计 4 个项目，选择待处理后只显示等待授权的 Notes API 和等待回答的 Deskfolk。"></p>

- **找项目**　按 <kbd>Ctrl</kbd> + <kbd>F</kbd> 搜项目名或路径。输入 `work\pet` 也能匹配 `D:/Work/Pet`。没有匹配结果时可一键清除筛选。
- **看进度**　「工作中」列出仍有会话在运行的项目，「异常」列出状态为失败或额度耗尽的项目。同一项目可以同时有会话在工作、在等你回答。
- **回到会话**　有「打开 Codex 会话」链接时，点一下即可跳转。回答问题和确认权限都在对应助手中完成。

筛选只改变项目卡片。顶部统计、子代理活动和今日小结仍然保留，刷新也会保留当前的搜索词和筛选条件。

## 安装与升级

1. 从[本仓库的发行页](https://github.com/XiaoFeng7418/Deskfolk/releases/latest)下载 Windows x64 安装程序和 `SHA256SUMS.txt`。**安装程序未签名**，请在下载目录用 PowerShell 核对 SHA256。
2. 退出正在运行的 Deskfolk，再运行安装程序。升级沿用原来的设置、通知记录和桌面位置。
3. 启动 Deskfolk，右键托盘图标打开「设置」。在「跟随」里选择全部助手或只看其中一个。开始一次任务后，查看「本地通知桥」下对应助手的状态。

```powershell
Get-FileHash .\Deskfolk-Setup-1.3.2-x64.exe -Algorithm SHA256
```

> **Deskfolk v1.3.2 随附 Harness 插件 0.2.3。** 已验证 Harness `0.4.1-alpha.2` 和 `0.4.0-rc.2`。安装包更新不会自动改动 Harness profile，需要同步兼容声明时，请用新安装目录中的脚本为每个使用中的 profile 重装插件。`v1.3.1` 随附插件 `0.2.2`，本轮未改动插件的生产事件逻辑。继续使用较早受支持 Harness 且接入正常时可保留现有插件，升级到 `0.4.1-alpha.2` 请重装 `0.2.3` 更新兼容声明。

## 接入助手

| 助手 | 第一次使用 | 右键小睦查看 |
| --- | --- | --- |
| Codex | 自动读取本机工作记录。会话跳转和草稿需要支持深链接的 Windows 桌面版。 | 可用额度 |
| DeepSeek Harness（dsh） | 按 `desktop` 或 `web` 安装[对应版本插件](plugins/deskfolk-deepseek-harness/README.md)。 | 根据本机账本估算的余额 |
| Claude Code | 安装[随包插件](plugins/deskfolk-claude-code/README.md)并重新打开 Claude Code。 | 当前会话的已用比例，需有可用的状态栏数据 |

<p align="center"><img src="docs/images/promo/community-follow.png" width="504" alt="设置示例。跟随全部助手时，可以分别查看 Codex、Claude Code 和 DeepSeek Harness 的接入状态。"></p>

<details>
<summary><strong>Codex</strong> · 项目归属、版本和审批提醒</summary>

项目归属优先从本地 SQLite 读取，兼容旧版 JSON。思考、工具调用、异步提问、上下文压缩和子代理活动取决于本机日志中的事件。**Codex 日志无法可靠反映权限审批**，请在 Codex 窗口中留意并处理授权。

适配参考了 Windows 桌面版 `26.1218.6710.0` 和本机 CLI `0.180.0-alpha.5.1` 的记录，也用 CLI `0.180.0`、`0.181.0-alpha.22` 离线核对过接口定义。额度优先使用官方 CLI 的只读查询，也可从日志读取。

</details>

<details>
<summary><strong>DeepSeek Harness</strong> · 安装插件与 0.4.1-alpha.2 兼容</summary>

随包插件负责状态提醒和自启动。**请勿同时启用[独立自启动插件](https://github.com/XiaoFeng7418/deskfolk-dsh-autolaunch)**，以免重复启动。

Deskfolk `v1.3.2` 随附插件 `0.2.3`，兼容声明扩展到 Harness `0.4.1-alpha.2`。需要更新已安装的插件时，请为使用中的 Harness profile 分别运行安装脚本。

1. **桌面版**先启动一次，在 **Manage dsh Command…** 注册随附的 `dsh` 命令，再完全退出 Harness。**网页版**先运行一次 `dsh web` 初始化配置，然后停止服务。Web 服务须与桌宠运行在同一台电脑上。
2. 打开新的 PowerShell 窗口，运行下面的命令。自定义安装时请调整 Deskfolk 路径。网页版把 `desktop` 换成 `web`。
3. 重新启动 Harness 和 Deskfolk，打开一个会话查看接入状态。「打开 DeepSeek Harness」按钮只尝试启动桌面版，网页用户请回到原网页处理提醒。

```powershell
node "$env:LOCALAPPDATA\Programs\Deskfolk\resources\plugins\deskfolk-deepseek-harness\setup.mjs" --profile desktop
```

使用源码时，在仓库根目录运行 `node plugins/deskfolk-deepseek-harness/setup.mjs --profile desktop`。插件需要 Node.js 22 或更高版本。插件 `0.2.3` 已验证的 Harness 运行时包括 `0.2.1-rc.2`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-alpha.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 和 `0.4.1-alpha.2`。近期 npm 版 dsh 要求 Node.js `^24.22.3 || >=26.13.1`，安装前请核对所用版本的要求。适配保留 Agent Mode 的嵌套工具动作、PTC 待答与迟到回复提醒，也验证了新版追加拒绝和[删除流程中的原生 Agent 释放清理](docs/deepseek-harness-0.4.1-alpha.2.md)。多个 CLI 共存时可用 `--dsh-command` 指定启动器。安装预览、自定义目录和卸载见[插件指南](plugins/deskfolk-deepseek-harness/README.md)。

</details>

<details>
<summary><strong>Claude Code</strong> · 安装钩子和状态栏</summary>

需要 Node.js。在 PowerShell 运行下面的命令，再重新打开 Claude Code。自定义安装时请调整路径。使用源码时在仓库根目录运行 `node plugins/deskfolk-claude-code/setup.mjs`。

```powershell
node "$env:LOCALAPPDATA\Programs\Deskfolk\resources\plugins\deskfolk-claude-code\setup.mjs"
```

安装脚本会备份原设置并保留已有的其他钩子，默认保留已有状态栏。迁移目录后请重新安装。卸载桌宠前，请先按照[插件指南](plugins/deskfolk-claude-code/README.md)移除钩子。

</details>

## 桌面互动

<img src="docs/images/promo/deskfolk-typing.gif" alt="小睦在助手运行命令时敲键盘" width="190" align="right">

小睦会在跑命令时敲键盘、改文件时记笔记，任务完成时拉响礼花筒。空闲时，她偶尔也会打个盹，或者给黄瓜浇水。

- **单击**摸摸头，连点十次她会委屈。拖动可以重新摆放，绕着她转三圈会头晕。
- **Shift + 单击**查看当前项目，**右键**查看额度、用量或余额。
- **拖入文件**可以先检查路径，再打开一份未发送的 Codex 草稿。
- **右键托盘图标**可打开设置、当前项目、晨报，切换勿扰模式或退出。

<br clear="right">

设置里可以切换中英文、校服和红色贝雷帽装，也可以关掉彩蛋动作和音乐。待机漫步与贴边探头默认关闭。打开漫步后可选 80、160 或 240 px 的活动范围，开始工作时小睦会回到原位。打开贴边后，拖到屏幕左右或底部边缘即可触发，拖回即可取消。「减少动态效果」会暂停移动。

## 本地数据

- **状态提醒**　设置和最近 20 条通知保存在本机。插件通过只监听 `127.0.0.1` 的本地通知桥传递会话标识、工作目录、工具名和状态等信息，不传输提示词、回答、代码或密钥。
- **今日小结**　默认开启，统计本机当天的项目数、成功完成轮数和观察到的工作时间。并行时只计一次，等待回答和系统休眠期间暂停计时。`recap.json` 只保留统计值和有限数量的去重散列。可在「通知与陪伴」里关闭并清除汇总，重新开启后从当前状态开始。
- **文件拖放**　一次最多 8 个本地项目，路径合计最多 900 个字符。确认后只把路径填进 Codex 草稿。桌宠不会上传文件、添加附件或发送消息，请在 Codex 中自行选择项目并确认发送。

<details>
<summary>DeepSeek 余额的来源和手动设置</summary>

桌宠使用 `~/.dsh/storages/cost-meter/ledger.json` 的最近读数和可核对的官方渠道支出估算余额。外部用量无法可靠计价时，保留账本最近读数。使用自定义目录时，请为 Deskfolk 设置相同的 `DSH_HOME`。

可在 `%APPDATA%\liquid-glass-pet\deepseek-quota.json` 写入 `{"total":25.5,"currency":"CNY"}` 手动指定余额。移除该文件后恢复读取账本。

</details>

## 开发与验证

在 Windows 上使用 Node.js 24。架构和历史记录见[维护交接文档](docs/AGENT_HANDOFF.md)。

```powershell
npm ci
npm run dev         # 开发模式
npm run typecheck   # 类型检查
npm test            # 单元测试
npm run build       # 生产构建
npm run test:compat # 使用模拟会话验证 Electron 界面和通知桥
npm run dist:win    # 在 release/ 生成 Windows 安装包
node scripts/qa-packaged.mjs
```

如果 Electron 从工作目录启动受限，可将测试运行时复制到系统临时目录。以下命令使用独立配置并保留默认沙箱。

```powershell
npm run test:compat -- --isolated-runtime
node scripts/qa-packaged.mjs --isolated-runtime
```

若叶睦是《BanG Dream!》系列的角色，角色版权归原作方所有。本项目是非官方粉丝作品。

---

## English

**[Download v1.3.2 for Windows x64](https://github.com/XiaoFeng7418/Deskfolk/releases/download/v1.3.2/Deskfolk-Setup-1.3.2-x64.exe)** · [Release notes](https://github.com/XiaoFeng7418/Deskfolk/releases/tag/v1.3.2) · [SHA256 checksums](https://github.com/XiaoFeng7418/Deskfolk/releases/download/v1.3.2/SHA256SUMS.txt)

Deskfolk brings Wakaba Mutsumi to your Windows desktop. She types when your coding assistant runs a command and celebrates when a task finishes. **Shift-click** her to see which projects need your attention. This community fork builds on [DeriitoMe/Deskfolk](https://github.com/DeriitoMe/Deskfolk) v1.1.1.

**New in v1.3.2**　Verified DeepSeek Harness `0.4.1-alpha.2` and the npm mainline `0.4.0-rc.2`. Delayed Claude Code events from an identified older prompt no longer clear a newer question. Project updates preserve keyboard focus and in-progress launch buttons, and earlier operations no longer overwrite newer feedback.

In **Projects**, choose **Pending** to see questions and approvals, **Working** for active sessions or **Issues** for failures and exhausted quotas. Press <kbd>Ctrl</kbd> + <kbd>F</kbd> to search by name or path. Filters update as work progresses and leave the totals and daily recap intact.

<details>
<summary>View the English dashboard with four sample projects</summary>

<img src="docs/images/promo/community-projects-en.png" width="800" alt="The English Projects window shows pending, working and completed projects alongside today's recap and agent activity.">

</details>

### Install and connect

Check the unsigned installer against `SHA256SUMS.txt` with `Get-FileHash .\Deskfolk-Setup-1.3.2-x64.exe -Algorithm SHA256`. Quit Deskfolk before upgrading. Open Settings from the system tray to switch to English and choose which assistants to follow.

- **Codex** uses local session events and project assignments from SQLite or legacy JSON. Session links and drafts require a Windows desktop app that supports deep links. Check Codex for approvals as its logs do not reliably report them.
- **DeepSeek Harness** uses the [plugin](plugins/deskfolk-deepseek-harness/README.md). Deskfolk `v1.3.2` bundles plugin `0.2.3`, verified with Harness `0.4.1-alpha.2` and `0.4.0-rc.2`. To update an installed profile, run the bundled setup script again for each profile in use. Deskfolk `v1.3.1` bundles plugin `0.2.2`. This update preserves its production event logic. A working installation on an earlier supported Harness can stay in use. When upgrading to `0.4.1-alpha.2`, reinstall plugin `0.2.3` to update its compatibility declaration. Avoid running the [standalone launcher](https://github.com/XiaoFeng7418/deskfolk-dsh-autolaunch) alongside it.
- **Claude Code** uses the [bundled hooks](plugins/deskfolk-claude-code/README.md). With Node.js installed, run `node "$env:LOCALAPPDATA\Programs\Deskfolk\resources\plugins\deskfolk-claude-code\setup.mjs"` in PowerShell and reopen Claude Code. Adjust the installation path if needed.

<details>
<summary>DeepSeek Harness setup and tested versions</summary>

Initialize Harness Desktop and register its bundled CLI via **Manage dsh Command…**. Quit Harness completely and open a new PowerShell window. After installing Deskfolk `v1.3.2`, run the following. Adjust the path for a custom installation.

```powershell
node "$env:LOCALAPPDATA\Programs\Deskfolk\resources\plugins\deskfolk-deepseek-harness\setup.mjs" --profile desktop
```

For the web profile, initialize and stop `dsh web`, then replace `desktop` with `web`. The web service must run on the same machine as Deskfolk. Repeat for each profile in use and restart Harness and Deskfolk. From a source checkout, run `node plugins/deskfolk-deepseek-harness/setup.mjs --profile desktop` from the repository root.

The plugin requires Node.js 22 or later. Plugin `0.2.3` has been tested with Harness `0.2.1-rc.2`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`, `0.4.0-rc.2`, `0.4.1-alpha.1` and `0.4.1-alpha.2`. Recent npm CLI releases require Node.js `^24.22.3 || >=26.13.1`. Check the exact CLI version before installing. Tests cover nested tool activity in Agent Mode, PTC questions through late replies, rejected appends and the [native Agent cleanup used by session deletion](docs/deepseek-harness-0.4.1-alpha.2.md).

</details>

### Desktop controls and privacy

- **Click** to pat Mutsumi, drag to reposition her or right-click to see Codex quota, Claude Code session usage or an estimated DeepSeek balance. Idle wandering and edge peeking are optional and start off.
- **Drop files** to review up to 8 paths totaling 900 characters. Confirming opens an unsent Codex draft with the paths. Deskfolk never uploads or attaches files.
- **Daily recap** starts enabled. It counts parallel work once, pauses during waiting and sleep, and stores only daily totals and a limited set of hashes locally. Turning it off clears the recap. The loopback bridge shares activity metadata without prompts, replies, code or credentials.
- **DeepSeek balance** comes from the local cost meter under `DSH_HOME` (default `~/.dsh`). To override it, save `{"total":25.5,"currency":"CNY"}` in `%APPDATA%\liquid-glass-pet\deepseek-quota.json`. Delete the override to resume ledger readings.

For development on Windows with Node.js 24, run `npm ci` followed by `npm run dev` or `npm run dist:win`. Run `npm run typecheck` and `npm test` to check the source. Build with `npm run build` before `npm run test:compat`.

Wakaba Mutsumi is a character from the BanG Dream! franchise. All character rights belong to their owners. This is an unofficial fan project.

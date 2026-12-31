# AgentRelay

**在一台电脑上，让不同的 AI 工具交接任务。** 通过本地 MCP 接入千问办公、Codex、OpenCode 和 DeepSeek Harness，用 Windows 桌面应用或网页看板查看分工、跟踪文件冲突、回放交付与验收过程。

**Windows x64 · v1.6.7**　[下载与校验值](https://github.com/panmianbao/agentrelay/releases/tag/v1.6.7) · [本版说明](docs/release-1.6.7.md) · [桌面版指南](docs/desktop.md) · [参赛时的源码](https://github.com/panmianbao/agentrelay/tree/05292025cf924bd518cef4a8ae3e16d6e24240e4)

安装后打开 **AgentRelay → 首页 → 免登录体验一次**。免安装版请先完整解压，再运行文件夹里的 `AgentRelay.exe`。两种版本都自带运行环境，内置演示无需 AI 账号。真实协作使用各客户端自己的账号和权限。安装包未签名，请核对校验值。

**v1.6.7 人数、席位、费用和源码交接更可靠。** 改要求时不会再把“某个小组的人数”当成全场人数，也不再把“含 3 席预留共 26 席”读成 3 席。费用逐项核对数量、单价与金额，总额相同也不能抵消错账。后项会收到原始要求、自身范围内的变更和补充回答；Node.js 24 不再被列成交付文件，普通脚本有新语法和本地引用检查。[本版修复与复现步骤](docs/release-1.6.7.md)

**v1.6.6 按改完的要求逐份核对。** 例如，小鹿组从 3 人减为 1 人，印刷费上限从 300 元降到 200 元，同时删除汇报 PPT。核对时会重新合计人数，分别检查分项与总额，并检查取消的文件是否还在。通知要 Word 和网页两份时，两种格式都会列入清单。[六类修复与复现步骤](docs/release-1.6.6.md)

**v1.6.5 临时减少要求。** 在「修改要求」里写“返程改到 7 日，PPT 不要了”。新版本会保留出发日，重算天数，并检查最终交付里是否还夹着已取消的文件。开始前仍可「调整交付项」。[查看示例和限制](docs/release-1.6.5.md)

**v1.6.3 先看交付清单和预算。** 一份网页和报名表会分开核对，提到网页用途和 HTML 格式会合并计数。项目总额与小项限额各自核算。只有占位文字的文件会要求补交。旧项目误报可先在本机复查。[查看示例和限制](docs/release-1.6.3.md)

**v1.6.2 补齐交付与费用检查。** 识别写在括号里的文件格式，区分参考资料、只要文字和实际要交的文件。单个 HTML、预算变更、每天的小计和改价后关联的演示页都可复查。[查看使用示例和限制](docs/release-1.6.2.md)

**v1.6.1 在开始前列出成品。** 勾选需要的格式，确认文件份数、复核方式和用量提示。旅行中途加人后可以核对日期、人均和余额，改过预算表还能定位到对应单元格和演示页。[查看新版操作说明](docs/release-1.6.1.md)

**v1.6.0 支持可编辑的 PPT。** 旅行攻略可以一次交付 Word、PPT 和 Excel。先补充人数、天数和预算，或明确只做估算。完成后可以逐份预览并用办公软件打开。[试用说明](docs/release-1.6.0.md)

**v1.5.3 按清单收齐成品。** “文档和可改价的预算表”会列出 Word 和 Excel。先看份数、文件名和参考资料，少交一份会指出缺项。支持手动调整，也会保留旧项目验收时的要求。[交付清单示例](docs/release-1.5.3.md)

**v1.5.2 调整预算和运行中的模型设置。** “追加”和“改为”分别处理，分开列出计划、预备金和已付金额。项目顶部可以调节模型和思考强度，完成后能查看记录或另做一版。[使用示例](docs/release-1.5.2.md)

**v1.5.1 预算与分工检查。** 分开检查活动经费、AI 费用和 AI 轮数，按最新要求核对合计上限、男女分布和有效游戏。未设金额上限且可能扣费时，先征得本项目确认。详见[修复说明](docs/release-1.5.1.md)。

**v1.5.0 换版与复核。** 逐条选回历史条件，指定某一份文件要核对什么。对照人数、游戏轮数和多张预算，手改 Excel 后可查公式和待同步内容。[试用说明](docs/release-1.5.0.md)。

**v1.4.0 一句话开工。** 输入需求后在本机推荐工作方式，点名安排起草和复核。可先看分工，暂停时能看到原因、已完成内容和下一步。[试用说明](docs/release-1.4.0.md)。

**v1.3.1 发送前先核对，交付后能追查。** 文字中的 AI 费用限制会与设置核对，重复行和自动推测的交付项可以修正。总预算、分项上限、同稿和外部改动会分别检查。[查看七项修复](docs/release-1.3.1.md)。

**v1.3.0 从一份名单到可编辑的成果。** 用「任务模板」起草活动要求，只把 Excel 里勾选的行列交给指定工具。查看费用限制后开始。收到 Word、Excel 和 PDF 可直接预览，手动改过的文件可对照原稿。归档保留记录，也可单独清除项目。[按团建示例试一次](docs/release-1.3.md)。

**v1.2.0 先写需求，再按需调整。** 按 Ctrl + N 写需求，短通知优先推荐一轮完成，预算和独立复核优先推荐协作。可在追问中直接补文件，重做一版要先逐份确认资料。按 Ctrl + F 在「我的项目」本机查找。需要暂停或结束时，可以保留工作记录。[看七项变化和费用核对示例](docs/release-1.2.md)。

**v1.1.1 在交付前检查明细和总数。** 收到预算表时，能对照简单的人民币明细、表尾与正文。开始前能看清要交付的文件、选了几行资料、还差几轮。搜索时进度照常刷新，模型提示跟随实际分工。[看六项修复和适用范围](docs/release-1.1.1.md)。

**v1.1.0 可以按阶段选择模型。** 默认自动。也可在「更多设置」打开「AI 设置」，或在运行中点「模型与思考强度」，单独调整拆分、执行、检查、整合和总验收，保存为可复用的本机方案。原生 Harness 默认 Flash，使用 V4 Pro 需要主动选择。参见[配置示例](docs/team-projects.md#ai-设置)。

**v1.0.0 可以一键复现两种协作。** 进入「协作演示 → 真实模型记录」查看两款工具如何从 21 席改到 24 席。选择「体验自动分工」则在临时目录跑一遍预设回复的演示。需要指定工具全部参加时，断线会保留原选择，恢复后才能继续。核对总座数时能重算常见两列座位表的明细。

**AI 使用限制**　桌面版按每一步的难度与篇幅调整思考和输出空间。新建项目可设置总轮数和人民币费用上限，费用不足会在发送前暂停。查看[各工具的支持范围与估算方法](docs/team-projects.md#ai-使用限制)。

**v0.9.0 支持选资料、存草稿和排队。** 简短改写选「直接做」，需要核算和复核时选「多人协作」。可以只分享 CSV 的几列、文字中的几行，明确接收人，选择要复用的项目约定。每个项目可单设轮数上限。单击托盘看进度，悬浮球和提醒默认关闭。[查看操作与边界](docs/team-projects.md#选资料和引用约定)。

**v0.8.0 可以直接在首页提需求。** 开始前看负责人、参与工具和预计轮数。打开「调整成员与复核」可选择另一位复核。项目缺资料时，一张卡可回答多个问题。保存后可以核对文件，从验收记录另存副本。离线体验会实际运行一轮模拟协作，并提供可保存的网页和表格。[从第一次打开到拿到文件](docs/desktop.md#第一次打开)。

**v0.7.1 让变更跟着任务走。** 中途调整要求，系统会重做受影响的分工和依赖项。可指定文件、表头、核对算式和复核人，分段检查长文，保存后读回文件。新版也改进了文件占用提醒，支持[备份整个工作区和恢复项目](docs/desktop.md#备份和恢复)。[用读书会示例试试](docs/team-projects.md#中途改要求)。

**v0.7.0 新增千问办公和 DeepSeek Harness 自动分工。** 在首页写下想要的成果，选择负责人和允许参与的成员。负责人拆分需求、安排任务、检查交付，退回不合格的部分，再整合出正文和文件。负责人可选 Codex、OpenCode、千问办公、DeepSeek Harness、Ollama 或 LM Studio。千问办公和 Harness 需要先[授权连接或用聊天接班](docs/qwenwork-dsh.md)。详见[自动分工指南](docs/team-projects.md)。公开下载版本以 Releases 为准。

若只想单独指派一项工作，在「派发任务」中选择支持自动接单的成员，填好任务文字后点「派发并自动开始」。详见[自动接单指南](docs/automatic-pickup.md)和[共享记录指南](docs/shared-memory.md)。

桌面版保留了[五种接入配置、定向派单入口与查收指令](docs/desktop.md#接入编程工具)。托盘服务和看板窗口分开，避免工具在后台启动时弹出看板。

![独立演示中的第 9 步，Builder 申请 math.js 时收到 Planner 已占用文件的提醒](docs/desktop-demo.png)

> 千问办公 × 传智杯 · AI 生产力挑战赛
>
> 方案、首版代码和联调记录由作者借助千问办公完成。使用 Codex 复核和修正了依赖、任务权限、事件回放及复现文档。可查阅[分阶段提交记录](https://github.com/panmianbao/agentrelay/commits/main/)。

**评审入口**　[技术文档](docs/tech-doc.md) · [Prompt 历史与提交映射](docs/prompt-snapshots.md) · [环境变量模板](.env.example)

**复现先前提交的版本**　[提交时的源码与文档快照 `0529202`](https://github.com/panmianbao/agentrelay/tree/05292025cf924bd518cef4a8ae3e16d6e24240e4) 包括 Hub、MCP 适配层、网页看板和演示脚本。Windows 桌面版是提交后使用 Codex 辅助完成的后续迭代。下方命令行复现流程仍可单独运行。

## 它解决什么问题

同时使用多个 AI 编程工具时：

1. 协作靠人肉复制粘贴——人成了「消息总线」；
2. 两个 agent 同改一个仓库，互相覆盖没有任何提示；
3. 谁在给谁派活、任务卡在哪、结果交付没有，全程黑盒。

AgentRelay 由一个本机 Hub、12 个通用 MCP 工具和一块看板组成。客户端需要能用本地 stdio 启动服务，并能传入参数和环境变量。

## 核心特性

- **任务级协作协议**：`assigned → accepted → in_progress → delivered → verified`，支持打回重做（rework）、拒绝（rejected）、超时重派（expired）；不是「发一段文字等回复」
- **advisory 文件占用**：改文件前先声明，冲突时返回明确警告与占用方（警告而非强制锁，避免 Windows 跨进程死锁）
- **同一文件识别**　在同一个工程里，`src/example.js` 与 `./src/example.js` 指向相同文件时会提示冲突。多个工程共用工作区时，请在 `claim_files` 与 `release_files` 都提供对应的绝对目录 `project_root`。占用只提供协作提醒，其他程序仍可写文件。
- **共享记录**　不同客户端可以按任务查阅、追加说明、进度、困难和补充结果。长期约定仍可写入全局决策日志。不会自动读取聊天记录。
- **事件溯源**：全部协作事件 append-only 落 SQLite，看板可完整回放
- **实时看板**：Agent 状态墙 / 任务看板 / 文件占用表 / 协作时间线，WebSocket 推送
- **Windows-first**：全程 127.0.0.1 TCP，不依赖 Unix domain socket / chmod
- **零原生依赖**：存储用 Node 24 内置 `node:sqlite`，`npm install` 无需任何编译工具链

## 10 分钟极速复现指南

### 先在一个终端跑完两轮演示

请使用同版本源码包，完整解压到新目录。在含有根目录 `package.json` 的位置打开终端。根目录依赖足以运行下列命令。

```bash
node --version
npm ci --ignore-scripts --no-audit --no-fund
npm run demo
```

使用 Node.js 24 或更高版本。两轮演示使用预设回复，各自分配临时端口、临时数据目录，结束会清理。第一轮复核发现 19 席漏计 2 个预留位，修正为 21 席，生成通知和 CSV 并核对。第二轮用真实 MCP 通信，在第 9 条记录看到占用提醒，最后输出 `E2E OK: 16 events, task verified, conflict warning demonstrated.`。无需登录，无需停用已安装的桌面应用。

若要保留记录并自己操作网页看板，再按下文分终端运行。文件占用只提醒，工具仍能改动文件。服务限本机使用，切勿转发到公网。

**版本对照**　本文命令和测试数对应解压后的 v1.6.7 公开源码。早期参赛网页的 9 项测试对应 [0529202](https://github.com/panmianbao/agentrelay/tree/05292025cf924bd518cef4a8ae3e16d6e24240e4)。GitHub 默认分支和历史下载页有各自的版本，复测前可在源码根目录运行 `node -p "require('./package.json').version"`。

### 环境要求

| 项 | 要求 |
|---|---|
| 操作系统 | Windows 10/11（macOS/Linux 亦可运行） |
| Node.js | **≥ 24**（必须，内置 `node:sqlite`） |
| 依赖安装 | 初次下载通常需要联网。根目录和桌面目录各有一份锁文件，运行桌面测试前须安装第二份依赖。 |
| AI 工具 | **不需要**。内置双模拟 agent，走真实 MCP stdio 链路复现全部协作流程 |

### 第 1 步：安装（约 1 分钟）

```bash
# 请先进入解压后的 v1.6.7 源码根目录
node --version
npm ci --ignore-scripts --no-audit --no-fund
```

已按上方步骤安装过根目录依赖时，可直接进行第 2 步。默认配置无需复制令牌。请勿让两个 Hub 共用数据库，独立演示的设置见第 3 步。

### 第 2 步　按需测试服务端和桌面端

```bash
npm test
# 服务端应有 17 项通过

# 桌面测试还需安装这个目录的运行依赖，仍在根目录运行
npm ci --prefix desktop --omit=dev --ignore-scripts --no-audit --no-fund
node --test --test-concurrency=1 "test/*.test.cjs"
# 桌面端应有 367 项通过
```

为降低内存占用，这里逐个运行全部 23 个桌面测试文件。内存充足时，也可以用 `npm run test:desktop` 并行跑同一批测试。如果看到 `heap out of memory` 或 `VirtualAlloc failed`，请用上面的顺序命令完整复测，核对通过数和跳过数。

只复现命令行演示时可以跳过桌面测试。这个精简安装不含 Electron 开发工具，若要打开开发窗口或打包，请按[桌面版指南](docs/desktop.md#从源码开发与构建)完整安装。

### 第 3 步：启动 Hub（常驻，开一个终端）

在**两个新的 PowerShell 终端**中，进入同一份源码根目录，分别粘贴下方相同的设置。示例使用 18790，默认端口 8790 留给日常桌面版。请选空闲端口和新的空目录，两边设置必须一致。

```powershell
$env:RELAY_PORT = "18790"
$env:RELAY_URL = "http://127.0.0.1:$env:RELAY_PORT"
$env:RELAY_DATA_DIR = Join-Path $env:TEMP "AgentRelay-demo-167"
$env:RELAY_TOKEN = $null
```

**终端一** 运行下面的命令，等到出现 `board` 一行，保持终端打开。

```powershell
npm run hub
# [AgentRelay] hub    http://127.0.0.1:18790
# [AgentRelay] board  http://127.0.0.1:18790/  (token auto-injected)
# 数据库 relay.db 和本机凭据 token.txt 在上方设置的临时目录里，请勿分享
```

### 第 4 步　端到端演示

**终端二** 确认已运行第 3 步的四行环境设置，再执行下面的命令。

```powershell
npm run sim
```

脚本会启动 **两个真实 MCP stdio 客户端**（Planner / Builder），完整走一遍：

1. 互相发现（`list_agents`）
2. Planner 占用文件并派单（`claim_files` + `assign_task`）
3. Builder 收件箱领单、认领、开工（`poll_inbox` + `update_task`）
4. **冲突演示**：Builder 尝试占用 Planner 持有的文件 → 收到明确冲突警告；Planner 释放后 Builder 成功占用
5. Builder 交付结构化结果（`deliver_result`，自动释放占用）
6. Planner 验收关闭（`update_task verify`）
7. 记录长期决策（`log_decision`）
8. 从事件日志回放全部协作时间线

预期结尾输出：`E2E OK: 16 events, task verified, conflict warning demonstrated.`（新数据目录，只有两个模拟客户端）。重复运行会累加，第二轮通常显示 32。检查 `CONFLICT`、`after release, claimed: src/utils/math.js` 和 `verified`，不需要匹配固定任务 ID。

模拟脚本使用真实 MCP 通信和 SQLite，文件名及交付说明为示例，不写入源文件、不调用外部模型。真实工具联调是下文的另一项验证。

### 第 5 步：打开看板

打开**终端一启动日志中 `board` 那一行的地址**。按本例是 http://127.0.0.1:18790/ ，令牌会在本机自动注入。
点击「回放」重看协作事件，终端二再跑一次 `npm run sim` 可观察实时推送。结束时回到终端一按 Ctrl+C，关闭这两个临时终端即可。

**常见问题**　遇到 `EADDRINUSE` 时请在两边换同一个空闲端口，重新执行四行设置。看不到新任务时核对两个终端的端口和目录。首次运行前若提示找不到 `token.txt`，先确认终端一已成功启动。若桌面测试提示缺模块，请先执行第 2 步的 `npm ci --prefix desktop` 对应命令。

## 接入真实 AI 工具

使用桌面版时，请到[接入工具](docs/desktop.md#接入编程工具)选择对应客户端。如果直接运行仓库源码，先启动 Hub，再把 `mcp/server.js` 配成 stdio 服务。

下面的通用 JSON 示例适用于接受 `mcpServers` 的客户端。Codex 使用 TOML，DSH 使用 mcp-manager 的 YAML 配置。

```json
{
  "mcpServers": {
    "agentrelay": {
      "command": "node",
      "args": ["<仓库绝对路径>/mcp/server.js"],
      "env": {
        "AGENT_NAME": "千问办公",
        "AGENT_HARNESS": "qwenwork"
      }
    }
  }
}
```

OpenCode（项目根 `opencode.json`）：

```json
{
  "mcp": {
    "agentrelay": {
      "type": "local",
      "command": ["node", "<仓库绝对路径>/mcp/server.js"],
      "environment": { "AGENT_NAME": "我的OpenCode", "AGENT_HARNESS": "opencode" }
    }
  }
}
```

接入后在任一工具里说「列出总线上的 agent」「把 X 任务派给 Y」即可驱动协作；看板实时可见。
请给各客户端配置不同的 `AGENT_NAME`，同名注册会复用身份。只运行 Hub 或选择「只放收件箱」时，接单方需主动调用 `poll_inbox`。Windows 桌面版可以对指定的文字任务开启自动接单。登记过的成员可能处于离线状态。

### 已验证的真实组合

**2026-12-27 · Codex 和千问办公桌面端**

Codex 通过本机 app-server 的 MCP 客户端派发了一项收件箱规则验算。千问办公 2.9.2 在收到查收提示后，通过自己的连接器查收、认领、开始处理并交付。8 条样例中，接单方收到 2 条，派单方收到 3 条。Codex 在临时数据库复核了这 5 条记录后验收，双方再次查询均无该任务。可运行 `node --test --test-name-pattern "one member" test/hub.test.js` 复核同一组规则。该测试使用临时数据库，不会调用模型。

**2026-12-25 · OpenCode 和 DeepSeek Harness**

- **OpenCode 1.18.15**（Kimi K2.6）：全局 `opencode.jsonc` 加上面的 `mcp` 块，`opencode run` 无头模式即可派单/验收
- **DSH 0.2.2-rc.5 桌面端**（DeepSeek 账号登录）：`cordis.patch.yml` 追加 `integrations/dsh-agentrelay.patch.yml` 中的 `mcp-manager` 条目，重启桌面端开新会话即可领单干活
- 实测闭环：OpenCode 派单 → DSH 真实重构代码并自测 → `deliver_result` 交付 → OpenCode 复核后 `verify` + `log_decision`
- DSH 桌面端实测登录状态未共享给 headless 模式。使用 [DSH 示例](integrations/dsh-agentrelay.patch.yml) 前先把 `D:/projects/agentrelay` 替换为本机仓库目录，已有配置只合并 `servers.agentrelay`。在仓库根目录运行 PowerShell 命令 `(Resolve-Path .\mcp\server.js).Path.Replace('\','/')` 可取得完整路径。
- 两个工具在同一工程工作时，申请和释放占用都填同一个完整项目目录 `project_root`。例如，`src/example.js` 和 `./src/example.js` 会被识别为同一文件。不同项目各填自己的目录，同名文件就能分开处理。并发任务请传 `task_id`，交付时释放本任务和未绑定任务的占用，保留明确绑定其他任务的占用。

## MCP 工具一览（标准连接共 12 个）

未绑定具体任务的千问办公和 DSH 连接额外提供 `relay_shift`，仅用于本机短时[聊天接班](docs/qwenwork-dsh.md)。需要桌面端发出邀请。

| 工具 | 说明 |
|---|---|
| `register_agent` | 注册或刷新身份。桌面版新配置默认在首次操作时登记 |
| `list_agents` | 发现本机 agent 与状态（idle / pending / busy） |
| `assign_task` | 派结构化任务单：目标、描述、涉及文件、期望交付格式 |
| `poll_inbox` | 拉取待办任务与交付通知 |
| `update_task` | accept / reject / start（worker）；verify / rework（dispatcher） |
| `deliver_result` | 交付摘要 + 变更文件清单 + 验证方式，自动通知并释放占用 |
| `claim_files` | 声明文件占用，返回冲突警告（advisory） |
| `release_files` | 释放占用（全部或指定路径） |
| `log_decision` | 写入长期决策，可在看板或通过本机 API 查看 |
| `find_tasks` | 按任务标题或编号查找，包括已接手、未交付和已完成的任务 |
| `read_task_memory` | 读取任务要求、当前阶段、最近汇报、正式交付和分批返回的历史记录 |
| `append_task_memory` | 以当前成员身份追加说明、进度、困难或补充结果，无权借此代为交付或验收 |

## 环境变量

[.env.example](.env.example) 提供可复制的模板。默认 npm 脚本读取进程环境，**不会自动加载 .env**。可按上面的 PowerShell 方法设置，或复制模板为 `.env` 后在两个终端分别运行 `node --env-file=.env hub/server.js` 与 `node --env-file=.env scripts/simulate.js`。客户端也要使用相同端口和数据目录。

| 变量 | 默认 | 作用 |
|---|---|---|
| `RELAY_PORT` | `8790` | Hub 端口（仅绑定 127.0.0.1） |
| `RELAY_DATA_DIR` | `<仓库>/data` | SQLite 与 token 存放目录 |
| `RELAY_TASK_TTL_MS` | `600000` | 任务未认领超时（到期自动 expired） |
| `RELAY_URL` | `http://127.0.0.1:8790` | MCP 与模拟脚本访问的本机 Hub 地址，显式设置优先于 RELAY_PORT |
| `RELAY_TOKEN` | 读 `data/token.txt` | 仅用于客户端覆盖，需与 Hub 首次启动生成的本地令牌一致 |
| `RELAY_LAZY` | 关闭 | 设为 `1` 时，MCP 在首次工具调用时才连接工作区，适用于先打开客户端再打开 Hub 的场景 |
| `RELAY_TASK_ID` | 不设置 | 仅为专用连接填写一个已有任务编号。该连接只列出五个相关工具并限制任务范围。范围说明见[共享记录指南](docs/shared-memory.md) |
| `AGENT_NAME` / `AGENT_HARNESS` / `AGENT_WORKDIR` | 自动 | 接入方身份标识 |

## 架构

```
MCP 客户端(任意) ──stdio──> mcp/server.js(薄适配) ──HTTP──> hub/server.js(厚Hub)
                                                          │ 状态机/占用表/决策/事件溯源
                                                          │ node:sqlite + WebSocket
                                                          └──> public/(实时看板)
```

- **薄适配、厚 Hub**：MCP 层只做协议翻译，业务规则全部在 Hub，模块边界清晰
- **状态机先行**：非法转换与越权操作（worker/dispatcher 角色）在 Hub 强制拒绝
- **事件溯源**：`events` 表 append-only，看板回放与可复现性论证共用同一数据源

```
hub/state.js      任务状态机 + 角色校验（纯函数，可单测）
hub/db.js         事件溯源存储（事务内投影更新）
hub/server.js     REST + WS + 静态看板 + token 鉴权 + 超时清扫
hub/journal.js    按任务查询历史，记录多人进展与结果
mcp/server.js     stdio MCP 适配层（标准连接 12 个工具）
scripts/simulate.js  双模拟 agent 端到端（真实 MCP 链路）
public/           零构建实时看板
desktop/          Windows 客户端、受限 IPC、演示与打包脚本
test/             状态机、Hub 和桌面服务的测试
```

## 安全边界

- Hub 只绑定 `127.0.0.1`。REST 使用 `x-relay-token` 请求头，WebSocket 在本机握手时校验令牌。请勿将服务转发到公网。
- 仅适合单机可信环境。看板自动取得共享令牌，角色检查依赖客户端报告的身份，不提供多用户安全隔离。请勿共享 data 目录、令牌、完整请求日志或含私人路径的录屏。
- 看板仅使用成员主动上报的内容，不读取客户端对话。桌面版在用户确认后可以向本机 Codex 配置添加服务，其他预设由用户导入。文件占用仅用于提示。
- Hub 自身不调用大模型，费用由各 agent 自理

## 已知边界（设计取舍）

- 异步收件箱：Hub 每 30 秒清扫一次超过 TTL 仍未认领的任务，标记 expired 后由派单方另建任务——这是「不打断闭源客户端」的代价
- 单机范围：跨机器协作留作后续版本
- advisory 占用非强制锁：恶意/异常 agent 仍可绕过，靠看板仲裁

## License

MIT

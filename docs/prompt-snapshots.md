# AgentRelay · Prompt 历史快照

> 本文保留早期方案阶段的四组对话摘录，计划内容以当时语境为准。后续功能的需求、工具分工和验收依据见 [桌面版开发记录](release-1.0.md#开发分工与需求来源)。

## AI 协同开发对话链整理（提交材料）

| 项 | 内容 |
|---|---|
| 作品 | AgentRelay（千问办公 × 传智杯 · AI 生产力挑战赛） |
| 作者 | panmianbao |
| 开发日期 | 2026-12-25 |
| 主力开发工具 | 千问办公（QwenWork）桌面端负责方案和首版开发。12 月 27 日使用 Codex 辅助复核和修复 |
| 联调工具 | OpenCode 1.18.15（Kimi K2.6）、DSH 0.2.2-rc.5 桌面端（DeepSeek 账号） |
| 导出方式 | 按开发会话整理，保留原稿中的用户引文，AI 产出为关键代码与结论摘录。已将本机绝对路径替换为占位符 |
| 对应仓库 | [panmianbao/agentrelay](https://github.com/panmianbao/agentrelay) · 历史按提交号核对 |

> 本文整理首版开发的四组对话。原对话提到的「AI 创新应用挑战赛」是另一个赛项，本次备赛以[千问办公活动规则](https://www.kdocs.cn/l/cjPOafKxzRjY)为准。原文中的日期是开发计划。当前版本的复现说明见附录 B。

---

## 链一：MVP 核心模块生成（架构约束 → 分模块产出 → 验收）

### 1.1 意图注入（用户原文）

> 「本会话用于参赛传智杯，现在在方案初版阶段」

> 「读取以下对话内容，这是我在和 deep seek harness 对话时遇到的一个问题。我有这个需求，又发现这方面好像很新，也刚好碰上这个比赛。所以想试试」
> （附件：与 DSH 关于 Agent HUD 及跨 agent 协作生态的完整调研对话，含 6 个竞品分析）

**当时的 AI 响应摘要**　AI 参照「AI 创新应用挑战赛」准备了 GitHub、Prompt 快照、视频计划和技术文档。结合附件调研，方案初版确定优先支持 Windows，使用标准 MCP、任务协议和可视化看板。

### 1.2 范围与节奏决策（用户原文）

> 「1.以防万一，按照12-27做准备吧 2.不知道」

**AI 响应**：压缩为三日冲刺计划；实测本机环境（Node 24.19 / git 2.55 / OpenCode CLI / DSH CLI），定型演示组合；做出两项冲刺取舍并写入方案——看板改零构建单页、存储改 Node 内置 node:sqlite（零原生依赖）。

### 1.3 架构约束注入（AI 提出、用户确认的设计契约）

- 薄适配、厚 Hub：MCP 层只翻译协议，业务规则全在 Hub；
- 状态机先行：纯函数模块 + 立即配单测；
- 异步收件箱：不打断闭源客户端；
- advisory 文件占用：冲突可见而非强制锁；
- 事件溯源：append-only，看板回放与可复现论证同源；
- 负面清单：不做审批/额度/远程/跨机/进程管理。

### 1.4 执行授权与分模块产出（用户原文）

> 「可以」（授权 npm install 与 git 细粒度提交）

**AI 产出顺序与关键代码**（每模块独立提交）：

1. `hub/state.js` —— 状态机 + 角色校验：

```js
export const TRANSITIONS = {
  assigned: ['accepted', 'rejected', 'expired'],
  accepted: ['in_progress'],
  in_progress: ['delivered'],
  delivered: ['verified', 'rework'],
  rework: ['in_progress'],
  rejected: [], expired: [], verified: [],
};
export function assertActor(task, to, agentId) {
  const role = ACTOR[to];
  if (role === 'system') return;
  const expected = role === 'owner' ? task.to_agent : task.from_agent;
  if (agentId !== expected) throw new Error(`Agent ${agentId} is not the ${role} ...`);
}
```

2. `hub/db.js` —— 事件溯源存储：投影与事件记录在同一事务内更新；
3. `hub/server.js` —— 127.0.0.1 REST + WS + token 鉴权 + 30s 超时清扫；
4. `mcp/server.js` —— 9 个工具，做参数校验与 HTTP 转换，部分工具需要多次请求；
5. `scripts/simulate.js` —— 双模拟 agent 走真实 MCP stdio 链路；
6. `public/` —— 零构建实时看板。

### 1.5 当时的验收输出（修复前后请对照链二）

- 状态机单测：**5 pass / 0 fail**；
- 端到端：`E2E OK: 15 events, task verified, conflict warning demonstrated.`；
- 看板：HTTP 200。

**对应提交**：aa4c7d1 → 4bcf273 → 9523b25 → 8d13e79 → 7c92f15 → e5c984b → 5d555ab。

---

## 链二：SQL 参数漏绑 Bug —— 发现 → 定位 → 修复 → 回归（完整修 Bug 链）

### 2.1 发现：验收输出中的异常

端到端脚本第 4 步「释放后重认领」输出为空：

```
[Builder] CONFLICT: src/utils/math.js held by agent-35045e05
[Builder] after release, claimed:          ← 期望: src/utils/math.js，实际: 空
```

任务主链路仍 verified，属「静默失败」。人类验收标准要求不得忽略该异常，AI 展开排查。

### 2.2 定位：AI 的诊断结论（原文摘录）

> 「端到端链路已跑通……但我在输出里发现一个真 Bug：第 4 步『释放后再认领』返回空——`releaseFiles` 按路径释放时 SQL 少绑了一个参数，导致静默释放失败。」

缺陷代码：

```js
// prepared 语句有两个占位符，.get 只传了一个参数
this.db.prepare('SELECT * FROM claims WHERE path = ? AND agent_id = ?').get(p)
```

机理：SQLite 将未绑定参数视为 NULL，`agent_id = NULL` 永不匹配 → 静默返回空集 → 不报错、不释放。

### 2.3 修复：AI 提交的 diff（commit f9137f6）

```diff
- ... WHERE path = ? AND agent_id = ?').get(p)).filter(Boolean)
+ ... WHERE path = ? AND agent_id = ?').get(p, agentId)).filter(Boolean)
```

### 2.4 引导加固：把验收标准永久化

AI 同步在 `simulate.js` 增加回归断言（人类要求「修完必须能证明修好了」）：

```js
if (!claim3.claimed.includes('src/utils/math.js'))
  throw new Error('release-then-claim must succeed');
```

### 2.5 回归中的二次问题与排除

首次重跑仍失败 → AI 诊断：**常驻 Hub 进程加载的是旧代码**，修复后必须重启进程。重启后：

```
[Builder] after release, claimed: src/utils/math.js
E2E OK: 42 events, task verified, conflict warning demonstrated.
```

**人类决策点**：确认修复与断言后授权提交；该 Bug 链被选为演示视频「AI 协同过程复现」的核心素材。

**对应提交**：f9137f6（fix(hub): bind agentId in path-scoped claim release; sim asserts release-then-claim）。

---

## 链三：真实工具联调 —— 环境障碍排除与策略调整

### 3.1 意图（用户原文）

> 「可以继续 D2 开发了。」（附 GitHub 推送成功确认与本机代理地址）

目标：两个不同厂商的真实工具跑通闭环，而非仅模拟。

### 3.2 障碍一：DSH headless 鉴权

- 现象：`MISSING_CREDENTIAL: llm-deepseek ... DEEPSEEK_API_KEY`；
- AI 建议：改用账号路由覆盖层（provider: deepseek-account）；
- 结果：`ACCOUNT_SIGN_IN_REQUIRED`（headless 不共享桌面端登录）；
- **策略调整**：OpenCode 无头模式派单 + DSH 已登录桌面端接单。限制如实写入 README，不伪造能力。

### 3.3 障碍二：OpenCode 配置被截断

- 现象：磁盘 I/O 错误后，配置文件被截断为 50 字节，provider 配置丢失；
- AI 处置：用修改前备份恢复原始配置，合并 MCP 接入块，验证 JSON 可解析后重试；
- 结果：OpenCode 成功上线总线（`list_agents` 返回 4 个 agent）。

### 3.4 障碍三：沙箱误拦截

- 现象：git/OpenCode 的内部临时文件清理被沙箱误判为删除操作；
- **人类决策**（用户原文）：「可以」（授权完整权限执行）；
- 结果：联调继续，未绕过任何安全策略。

### 3.5 闭环验收（用户原文）

> 「DSH 交付了」

AI 核验：任务 task-e690c98e 状态 delivered，交付含 5 项行为测试结论；读取实际代码确认重构正确（纯函数、导出兼容、getCallCount 已删）；随后驱动 OpenCode 复核 → verify → log_decision。

**对应提交**：711dfbe（feat(integrations): verified OpenCode+DSH desktop setup...）。

---

## 链四（附）：真实工具间 Prompt 链 —— 派单与接单原文

### 4.1 人类 → OpenCode 的派单 Prompt（逐字）

> 「用 agentrelay 工具完成派单：1) claim_files 声明占用 src/utils/math.js；2) assign_task 派给 DSH，标题'重构 utils 为纯函数'，描述'消除 math.js 中的模块级状态与 console.log 副作用，保持 add/formatDate 的 ESM 命名导出与返回值兼容，删除 getCallCount'，files 填 ['src/utils/math.js']，deliverable 填 '变更文件清单+测试结论'；3) release_files 释放占用把文件交给 DSH。报告任务 ID 后结束。」

OpenCode（Kimi K2.6）执行：三个 MCP 工具调用，返回 `task-e690c98e`。

### 4.2 人类 → DSH 桌面端的接单 Prompt（路径已脱敏）

> 「用 agentrelay 工具处理协作任务：先 poll_inbox 查看待办，对任务 accept 并 start；然后在 [本机演示项目目录] 里按任务描述重构 src/utils/math.js（消除模块级状态和 console.log 副作用，保持 add/formatDate 的 ESM 命名导出与返回值兼容，删除 getCallCount）。改文件前先 claim_files 声明占用，完成后用 deliver_result 交付，附上变更文件清单和测试结论。」

DSH（DeepSeek）执行：领单 → 占用 → 真实重构 → 自测 → 交付。交付摘要（原文摘录）：

> 「重构 src/utils/math.js 为纯函数模块：删除模块级状态 callCount 及其自增副作用；删除 add / formatDate 中的 console.log 副作用；删除 getCallCount 导出；保留 add(a, b) 返回 a + b、formatDate(d) 返回 d.toISOString().slice(0, 10) 的 ESM 命名导出与返回值兼容。」

验证结论（原文摘录）：

> 「Node 24 ESM 行为测试全部通过（EXIT=0）：PASS - 导出仅 [add, formatDate]；PASS - add(2,3)===5 且 add('a','b')==='ab'；PASS - formatDate(...)==='2026-12-25'；PASS - 调用期间 console.log 无任何输出。」

### 4.3 人类 → OpenCode 的验收 Prompt（逐字）

> 「用 agentrelay 工具完成验收：1) poll_inbox 查看交付通知；2) 检查 demo-project 的 src/utils/math.js 确认重构符合任务要求（无副作用、导出兼容、getCallCount 已删）；3) 对 task-e690c98e 执行 update_task verify 验收；4) log_decision 记录'utils 模块对外接口固定为 ESM 命名导出 add/formatDate，禁止引入模块级状态'。简短报告后结束。」

结果：任务 verified，决策入库，看板时间线完整可回放。

---

## 附录 A：提交 ↔ 对话链映射

| Commit | 内容 | 链 |
|---|---|---|
| aa4c7d1 | 包脚手架 | 一 |
| 4bcf273 | 状态机 + 单测 | 一 |
| 9523b25 | 事件溯源存储 | 一 |
| 8d13e79 | REST/WS/鉴权/清扫 | 一 |
| 7c92f15 | MCP 适配层 | 一 |
| e5c984b | 端到端脚本 | 一 |
| 5d555ab | 实时看板 | 一 |
| f9137f6 | SQL 漏绑修复 + 回归断言 | 二 |
| de4cdc9 | README + MIT | 一/三 |
| 711dfbe | 真实工具集成 | 三/四 |
| 00d3337 | 技术文档源稿 | 三 |
| 4ae7a60 | 首版 Prompt 整理 | 一至四 |
| 9a6372d | 升级 Zod 至 4.6.7，复测 MCP | 赛前复核 |
| d34a0db | 系统超时权限、事务内交付释放、集成测试 | 赛前复核 |
| b70ce07 | 全量回放、异常任务、非默认数据目录 | 赛前复核 |
| 3844288 | 环境变量模板、接入示例与复现步骤 | 赛前复核 |
| ce728dd | 文档核实与路径脱敏 | 赛前复核 |
| 863aeba | Windows 模拟程序退出修复 | 赛前复核 |

## 附录 B：复现对照

1. 使用 Node.js 24，在新克隆的仓库运行 `npm ci` 和 `npm test`。原始版本有 5 项单测，目前合计 9 项测试。原代码片段中跳过 system 角色校验的逻辑已在 `d34a0db` 修正。
2. 两个终端分别运行 `npm run hub` 与 `npm run sim`。无其他客户端的新库第一轮产生 16 条事件，第二轮累计 32 条。链二所示 42 是当时多次运行后的累计值，不能作为单轮验收标准。
3. 观察冲突警告、释放后重新认领成功和最终 `verified`。演示脚本运行真实 MCP 协议，交付内容是样例。链四属于另一次真实联调，数据库和本机工作目录不随仓库发布。

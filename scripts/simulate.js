// End-to-end demo: two simulated agents drive REAL MCP stdio adapters.
// No external AI tool required — judges can reproduce the full collaboration
// loop with `npm run sim` (hub must be running).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const RELAY_URL = process.env.RELAY_URL ?? 'http://127.0.0.1:' + (process.env.RELAY_PORT ?? '8790');
const RELAY_TOKEN = process.env.RELAY_TOKEN ?? readFileSync(
  path.join(process.env.RELAY_DATA_DIR ?? path.join(ROOT, 'data'), 'token.txt'), 'utf8'
).trim();

const log = (who, msg) => console.log(`  [${who}] ${msg}`);
const step = (n, title) => console.log(`\n=== ${n}. ${title} ===`);

async function connectAgent(name, harness) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'mcp', 'server.js')],
    env: { ...process.env, AGENT_NAME: name, AGENT_HARNESS: harness, RELAY_URL },
    stderr: 'pipe',
  });
  const client = new Client({ name, version: '1.1.0' });
  await client.connect(transport);
  return client;
}

async function call(client, tool, args = {}) {
  const res = await client.callTool({ name: tool, arguments: args });
  const text = res.content?.[0]?.text ?? '';
  if (res.isError) throw new Error(`${tool} failed: ${text}`);
  try { return JSON.parse(text); } catch { return text; }
}

async function demo(planner, builder) {
  console.log('Two MCP agents connected via stdio adapters.');

  step(1, 'Planner discovers peers');
  const agents = await call(planner, 'list_agents');
  log('Planner', `online: ${agents.map((a) => `${a.name}(${a.status})`).join(', ')}`);

  step(2, 'Planner claims files and assigns a task to Builder');
  const claim1 = await call(planner, 'claim_files', { paths: ['src/utils/math.js', 'src/utils/date.js'] });
  log('Planner', `claimed: ${claim1.claimed.join(', ')}`);
  const task = await call(planner, 'assign_task', {
    to: 'Builder',
    title: '重构 utils 模块为纯函数',
    description: '消除副作用，保持对外 ESM 命名导出不变',
    files: ['src/utils/math.js', 'src/utils/date.js'],
    deliverable: '变更文件清单 + 测试结论',
  });
  log('Planner', `assigned ${task.id} -> Builder (status=${task.status})`);
  await call(planner, 'release_files', { paths: claim1.claimed }); // dispatcher hands files over to worker

  step(3, 'Builder polls inbox, accepts and starts');
  const inbox = await call(builder, 'poll_inbox');
  log('Builder', `inbox: ${inbox.map((t) => `${t.id}:${t.status}`).join(', ')}`);
  await call(builder, 'update_task', { task_id: task.id, action: 'accept' });
  await call(builder, 'update_task', { task_id: task.id, action: 'start' });
  log('Builder', 'task in_progress');

  step(4, 'Builder tries to claim files still held elsewhere -> conflict warning');
  await call(planner, 'claim_files', { paths: ['src/utils/math.js'] }); // planner re-grabs one file to provoke conflict
  const claim2 = await call(builder, 'claim_files', {
    paths: ['src/utils/math.js', 'src/utils/index.js'], task_id: task.id,
  });
  log('Builder', `claimed: ${claim2.claimed.join(', ') || '(none)'}`);
  for (const c of claim2.conflicts) log('Builder', `CONFLICT: ${c.path} held by ${c.held_by}`);
  if (!claim2.conflicts.length) throw new Error('expected a conflict warning');
  await call(planner, 'release_files', { paths: ['src/utils/math.js'] });
  const claim3 = await call(builder, 'claim_files', { paths: ['src/utils/math.js'], task_id: task.id });
  log('Builder', `after release, claimed: ${claim3.claimed.join(', ')}`);
  if (!claim3.claimed.includes('src/utils/math.js')) throw new Error('release-then-claim must succeed');

  step(5, 'Builder delivers a structured result');
  const delivered = await call(builder, 'deliver_result', {
    task_id: task.id,
    summary: 'utils 重构完成：消除 2 处副作用，接口保持兼容',
    changed_files: ['src/utils/math.js', 'src/utils/date.js', 'src/utils/index.js'],
    verification: '模拟交付样例；本脚本验证 MCP 协作流程，不执行文件重构',
  });
  log('Builder', `delivered (status=${delivered.status}); claims auto-released`);

  step(6, 'Planner sees the delivery, verifies and closes');
  const notices = await call(planner, 'poll_inbox');
  log('Planner', `inbox: ${notices.map((t) => `${t.id}:${t.status}`).join(', ')}`);
  const verified = await call(planner, 'update_task', { task_id: task.id, action: 'verify' });
  log('Planner', `task ${verified.id} -> ${verified.status}`);

  step(7, 'Long-lived decision recorded for future agents');
  const decision = await call(planner, 'log_decision', { text: 'utils 对外接口固定为 ESM 命名导出，禁止 default export' });
  log('Planner', `decision #${decision.id} logged`);

  step(8, 'Replay the collaboration timeline from the event log');
  const events = [];
  for (;;) {
    const res = await fetch(RELAY_URL + '/api/events?since=' + (events.at(-1)?.id ?? 0), {
      headers: { 'x-relay-token': RELAY_TOKEN },
    });
    if (!res.ok) throw new Error('Event replay failed: HTTP ' + res.status);
    const page = await res.json();
    events.push(...page);
    if (page.length < 500) break;
  }
  for (const e of events) console.log(`  #${e.id} ${e.ts} ${e.type}`);

  if (!inbox.some(t => t.id === task.id && t.status === 'assigned')) throw new Error('missing assignment');
  if (!notices.some(t => t.id === task.id && t.status === 'delivered')) throw new Error('missing delivery');
  if (!events.some(e => e.type === 'task.verified' && e.payload.id === task.id)) throw new Error('missing replay');
  if (verified.status !== 'verified') throw new Error('final status must be verified');
  console.log(`\nE2E OK: ${events.length} events, task verified, conflict warning demonstrated.`);
}

const planner = await connectAgent('Planner', 'sim-codex');
let builder;
try {
  builder = await connectAgent('Builder', 'sim-dsh');
  await demo(planner, builder);
} finally {
  // Let stdout and MCP transports finish naturally, including on Windows.
  await Promise.all([planner.close(), builder?.close()]);
}

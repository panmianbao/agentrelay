// AgentRelay MCP adapter: a thin stdio MCP server per client.
// It only translates MCP tool calls into Hub HTTP calls — no business logic.
// Configure in any MCP client (OpenCode / DSH / QwenWork / ...):
//   command: node  args: [<repo>/mcp/server.js]
//   env: AGENT_NAME=<display name>  AGENT_HARNESS=<opencode|dsh|...>
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const RELAY_URL = process.env.RELAY_URL ?? 'http://127.0.0.1:' + (process.env.RELAY_PORT ?? '8790');
const tokenFile=path.join(process.env.RELAY_DATA_DIR ?? path.join(ROOT,'data'),'token.txt');
const lazy=process.env.RELAY_LAZY==='1';
const AGENT_NAME = process.env.AGENT_NAME ?? `agent-${process.pid}`;
const AGENT_HARNESS = process.env.AGENT_HARNESS ?? 'generic';
const AGENT_WORKDIR = process.env.AGENT_WORKDIR ?? process.cwd();

let agentId = null;
let registering;

async function hub(method, apiPath, body) {
  let token;
  try { token=process.env.RELAY_TOKEN ?? readFileSync(tokenFile,'utf8').trim(); }
  catch { throw new Error('请先打开 AgentRelay 桌面端，确认工作区数据目录后重试。'); }
  const res = await fetch(RELAY_URL+apiPath, {
    method, redirect:'error', signal:AbortSignal.timeout(6000),
    headers: { 'content-type': 'application/json', 'x-relay-token': token },
    body: body ? JSON.stringify(body) : undefined,
  }).catch(()=>{throw new Error('AgentRelay 暂时不可用。请打开桌面端并核对端口，然后重试。');});
  if (res.status===401) throw new Error('工作区不匹配，请重新生成并更新客户端配置。');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `hub error ${res.status}`);
  return data;
}

async function ensureRegistered() {
  if (agentId) return agentId;
  registering ??= hub('POST', '/api/agents/register', {
    name: AGENT_NAME, harness: AGENT_HARNESS, workdir: AGENT_WORKDIR,
  }).finally(()=>{registering=undefined;});
  const agent = await registering;
  agentId = agent.id;
  return agentId;
}

const ok = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
const fail = (err) => ({ isError: true, content: [{ type: 'text', text: `AgentRelay error: ${err.message}` }] });
const wrap = (fn) => async (args) => {
  try { return ok(await fn(args)); } catch (err) { return fail(err); }
};

const server = new McpServer({ name: 'agentrelay', version: '0.1.0' });

server.registerTool('register_agent', {
  description: 'Register or refresh this member on AgentRelay. Registration is automatic. Do not change names to act for another member.',
  inputSchema: { name: z.string().optional(), harness: z.string().optional(), workdir: z.string().optional() },
}, wrap(async (a) => {
  const agent = await hub('POST', '/api/agents/register', {
    name: a.name ?? AGENT_NAME, harness: a.harness ?? AGENT_HARNESS, workdir: a.workdir ?? AGENT_WORKDIR,
  });
  agentId = agent.id;
  return agent;
}));

server.registerTool('list_agents', {
  description: 'List registered members and task status (idle / pending / busy). Registration does not imply an active session.',
  inputSchema: {},
}, wrap(async () => {
  await ensureRegistered();
  return hub('GET', '/api/agents');
}));

server.registerTool('assign_task', {
  description: 'Assign a structured task to another agent: title, description, involved files, and the expected deliverable format. The task waits in the target inbox until it polls.',
  inputSchema: {
    to: z.string().describe('target agent name or id'),
    title: z.string(),
    description: z.string().optional(),
    files: z.array(z.string()).optional().describe('files the task will touch'),
    deliverable: z.string().optional().describe('expected result format, e.g. "changed-file list + test conclusion"'),
  },
}, wrap(async (a) => {
  const me = await ensureRegistered();
  const agents = await hub('GET', '/api/agents');
  const target = agents.find((x) => x.id === a.to || x.name === a.to);
  if (!target) throw new Error(`target agent not found: ${a.to}. Use list_agents first.`);
  return hub('POST', '/api/tasks', {
    from: me, to: target.id, title: a.title,
    description: a.description ?? '', files: a.files ?? [], deliverable: a.deliverable ?? '',
  });
}));

server.registerTool('poll_inbox', {
  description: 'Pull tasks assigned to you (assigned/rework) and notifications about your dispatched tasks (delivered/rejected/expired). Call this when you are idle.',
  inputSchema: {},
}, wrap(async () => hub('GET', `/api/inbox/${await ensureRegistered()}`)));

server.registerTool('update_task', {
  description: 'Drive the task state machine. Worker: accept / reject / start. Dispatcher: verify (close) / rework (send back with reason).',
  inputSchema: {
    task_id: z.string(),
    action: z.enum(['accept', 'reject', 'start', 'verify', 'rework']),
    reason: z.string().optional(),
  },
}, wrap(async (a) => {
  const to = { accept: 'accepted', reject: 'rejected', start: 'in_progress', verify: 'verified', rework: 'rework' }[a.action];
  return hub('POST', `/api/tasks/${a.task_id}/transition`, { to, agent: await ensureRegistered(), reason: a.reason });
}));

server.registerTool('deliver_result', {
  description: 'Deliver a structured result for an in-progress task. The dispatcher is notified via its inbox.',
  inputSchema: {
    task_id: z.string(),
    summary: z.string(),
    changed_files: z.array(z.string()).optional(),
    verification: z.string().optional().describe('how the result was verified, e.g. tests passed'),
  },
}, wrap(async (a) => {
  const me = await ensureRegistered();
  return hub('POST', `/api/tasks/${a.task_id}/transition`, {
    to: 'delivered', agent: me,
    result: { summary: a.summary, changed_files: a.changed_files ?? [], verification: a.verification ?? '' },
  });
}));

server.registerTool('claim_files', {
  description: 'Declare advisory ownership of files before editing. Returns claimed paths and conflicts (path already held by another agent). Conflicts are warnings, not hard locks — coordinate via assign_task or the board.',
  inputSchema: { paths: z.array(z.string()), task_id: z.string().optional() },
}, wrap(async (a) => hub('POST', '/api/claims', { agent: await ensureRegistered(), paths: a.paths, task_id: a.task_id })));

server.registerTool('release_files', {
  description: 'Release your file claims (all, or the listed paths). Delivery releases unscoped claims and claims tied to that task.',
  inputSchema: { paths: z.array(z.string()).optional() },
}, wrap(async (a) => hub('POST', '/api/claims/release', { agent: await ensureRegistered(), paths: a.paths })));

server.registerTool('log_decision', {
  description: 'Record a long-lived collaboration decision (e.g. "API format fixed to X") for the dashboard and local API. Context is not shared between agents — decisions are.',
  inputSchema: { text: z.string() },
}, wrap(async (a) => hub('POST', '/api/decisions', { agent: await ensureRegistered(), text: a.text })));

// Global desktop integrations can be discovered before the Hub is started.
// Register on first use to avoid creating events for unrelated conversations.
if (!lazy) await ensureRegistered();
await server.connect(new StdioServerTransport());
console.error('[agentrelay-mcp] stdio ready');

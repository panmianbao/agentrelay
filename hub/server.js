// AgentRelay Hub: localhost-only REST + WebSocket + static dashboard.
// Design: thin MCP adapters, thick hub. All business rules live here.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Store } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.RELAY_PORT ?? 8790);
const HOST = '127.0.0.1'; // never bind elsewhere: local-only by design
const TASK_TTL_MS = Number(process.env.RELAY_TASK_TTL_MS ?? 10 * 60 * 1000);
const DATA_DIR = process.env.RELAY_DATA_DIR ?? path.join(ROOT, 'data');

const wss = new WebSocketServer({ noServer: true });
const store = new Store(DATA_DIR, (event) => {
  const msg = JSON.stringify({ kind: 'event', event });
  for (const client of wss.clients) if (client.readyState === 1) client.send(msg);
});

const send = (res, code, body) => {
  const json = JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(json);
};

const readBody = async (req) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
};

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

async function serveStatic(res, url) {
  const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const file = path.join(ROOT, 'public', rel);
  if (!file.startsWith(path.join(ROOT, 'public'))) return send(res, 403, { error: 'forbidden' });
  try {
    let content = await readFile(file, 'utf8');
    if (rel === 'index.html') content = content.replace('{{TOKEN}}', store.token);
    res.writeHead(200, { 'content-type': `${MIME[path.extname(file)] ?? 'application/octet-stream'}; charset=utf-8` });
    res.end(content);
  } catch {
    send(res, 404, { error: 'not found' });
  }
}

// --- API routes -------------------------------------------------------------
const routes = [
  ['POST', /^\/api\/agents\/register$/, async (req, res) => {
    const b = await readBody(req);
    if (!b.name) return send(res, 400, { error: 'name is required' });
    send(res, 200, store.registerAgent(b));
  }],
  ['GET', /^\/api\/agents$/, async (req, res) => send(res, 200, store.listAgents())],
  ['POST', /^\/api\/tasks$/, async (req, res) => {
    const b = await readBody(req);
    if (!b.from || !b.to || !b.title) return send(res, 400, { error: 'from, to, title are required' });
    send(res, 200, store.createTask(b));
  }],
  ['GET', /^\/api\/tasks$/, async (req, res, url) => {
    send(res, 200, store.listTasks({
      agent: url.searchParams.get('agent') ?? undefined,
      status: url.searchParams.get('status') ?? undefined,
    }));
  }],
  ['POST', /^\/api\/tasks\/([\w-]+)\/transition$/, async (req, res, url, m) => {
    const b = await readBody(req);
    if (!b.to || !b.agent) return send(res, 400, { error: 'to and agent are required' });
    send(res, 200, store.transitionTask(m[1], b.to, b.agent, b));
  }],
  ['GET', /^\/api\/inbox\/([\w-]+)$/, async (req, res, url, m) => send(res, 200, store.inbox(m[1]))],
  ['POST', /^\/api\/claims$/, async (req, res) => {
    const b = await readBody(req);
    if (!b.agent || !Array.isArray(b.paths)) return send(res, 400, { error: 'agent and paths[] are required' });
    send(res, 200, store.claimFiles(b.agent, b.paths, b.task_id ?? null));
  }],
  ['POST', /^\/api\/claims\/release$/, async (req, res) => {
    const b = await readBody(req);
    if (!b.agent) return send(res, 400, { error: 'agent is required' });
    send(res, 200, store.releaseFiles(b.agent, b.paths ?? null));
  }],
  ['GET', /^\/api\/claims$/, async (req, res) => send(res, 200, store.listClaims())],
  ['POST', /^\/api\/decisions$/, async (req, res) => {
    const b = await readBody(req);
    if (!b.agent || !b.text) return send(res, 400, { error: 'agent and text are required' });
    send(res, 200, store.addDecision(b.agent, b.text));
  }],
  ['GET', /^\/api\/decisions$/, async (req, res) => send(res, 200, store.listDecisions())],
  ['GET', /^\/api\/events$/, async (req, res, url) => {
    send(res, 200, store.eventsSince(Number(url.searchParams.get('since') ?? 0)));
  }],
  ['GET', /^\/api\/state$/, async (req, res) => send(res, 200, store.snapshot())],
];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const token = req.headers['x-relay-token'] ?? url.searchParams.get('token');
      if (token !== store.token) return send(res, 401, { error: 'invalid token' });
      for (const [method, pattern, handler] of routes) {
        const m = url.pathname.match(pattern);
        if (req.method === method && m) return await handler(req, res, url, m);
      }
      return send(res, 404, { error: 'no such API route' });
    }
    await serveStatic(res, url);
  } catch (err) {
    send(res, 400, { error: err.message });
  }
});

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  if (url.pathname !== '/ws' || url.searchParams.get('token') !== store.token) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
});

const sweeper = setInterval(() => {
  try { store.expireStaleTasks(TASK_TTL_MS); } catch { /* keep sweeping */ }
}, 30_000);
sweeper.unref();

server.listen(PORT, HOST, () => {
  console.log(`[AgentRelay] hub    http://${HOST}:${PORT}`);
  console.log(`[AgentRelay] board  http://${HOST}:${PORT}/  (token auto-injected)`);
  console.log(`[AgentRelay] token  ${path.join(DATA_DIR, 'token.txt')}`);
});
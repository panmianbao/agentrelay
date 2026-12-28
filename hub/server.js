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
// Bind the port before opening SQLite. A second launcher must not touch
// another workspace (or run a second expiry sweep) when the port is busy.
let store;
let sweeper;
function broadcast(event) {
  const msg = JSON.stringify({ kind: 'event', event });
  for (const client of wss.clients) if (client.readyState === 1) client.send(msg);
}

const send = (res, code, body) => {
  const json = JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(json);
};

const readBody = async (req) => {
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > 1024 * 1024) throw new Error('Request body exceeds 1 MiB');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected a JSON object');
  return data;
};

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

async function serveStatic(res, url) {
  const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (!['index.html', 'style.css', 'app.js','story.js'].includes(rel)) return send(res, 404, { error: 'not found' });
  const file = rel==='story.js' ? path.join(ROOT,'desktop','ui','story.js') : path.join(ROOT,'public',rel);
  try {
    let content = await readFile(file, 'utf8');
    if (rel === 'index.html') {
      content = content.replace('{{TOKEN}}', () => encodeURIComponent(store.token));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Security-Policy',
        "default-src 'self'; connect-src 'self' ws://" + url.host + "; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
    }
    res.writeHead(200, { 'content-type': `${MIME[path.extname(file)] ?? 'application/octet-stream'}; charset=utf-8` });
    res.end(content);
  } catch {
    send(res, 404, { error: 'not found' });
  }
}

// --- API routes -------------------------------------------------------------
const routes = [
  ['GET', /^\/api\/feed$/, async (req,res,url)=>{
    const q=url.searchParams;
    send(res,200,store.feed({key:q.get('key'),after:Number(q.get('after')||0),full:q.get('full')==='1',
      until:q.has('until')?Number(q.get('until')):undefined}));
  }],
  ['POST', /^\/api\/agents\/register$/, async (req, res) => {
    const b = await readBody(req);
    if (!b.name) return send(res, 400, { error: 'name is required' });
    send(res, 200, store.registerAgent(b));
  }],
  ['GET', /^\/api\/agents$/, async (req, res) => send(res, 200, store.listAgents())],
  ['GET', /^\/api\/teams\/(team-[a-f0-9]{32})\/changes$/, async (req,res,url,m)=>{
    send(res,200,store.journal.changes(m[1]));
  }],
  ['POST', /^\/api\/tasks$/, async (req, res) => {
    const b = await readBody(req);
    if (!b.from || !b.to || !b.title) return send(res, 400, { error: 'from, to, title are required' });
    send(res, 200, store.createTask(b));
  }],
  ['GET', /^\/api\/tasks$/, async (req, res, url) => {
    send(res, 200, store.listTasks({
      agent: url.searchParams.get('agent') ?? undefined,
      status: url.searchParams.get('status') ?? undefined,
      memory: url.searchParams.get('memory') === '1',
    }));
  }],
  ['POST', /^\/api\/tasks\/([\w-]+)\/reroute$/, async (req,res,url,m)=>{
    send(res,200,store.reroute(m[1],await readBody(req)));
  }],
  ['GET', /^\/api\/tasks\/([\w-]+)\/memory$/, async (req,res,url,m) => {
    const options={};
    for (const k of ['before','after','limit']) {
      if (!url.searchParams.has(k)) continue;
      const value=url.searchParams.get(k);
      if (!/^\d+$/.test(value) || url.searchParams.getAll(k).length!==1) return send(res,400,{error:'无效的分页参数。'});
      options[k]=Number(value);
    }
    send(res,200,store.taskMemory(m[1],options));
  }],
  ['POST', /^\/api\/tasks\/([\w-]+)\/memory$/, async (req,res,url,m) => {
    send(res,200,store.appendMemory(m[1],await readBody(req)));
  }],
  ['POST', /^\/api\/tasks\/([\w-]+)\/transition$/, async (req, res, url, m) => {
    const b = await readBody(req);
    if (!b.to || !b.agent) return send(res, 400, { error: 'to and agent are required' });
    if (b.to === 'expired') return send(res, 403, { error: 'Only the Hub may expire tasks' });
    send(res, 200, store.transitionTask(m[1], b.to, b.agent, b));
  }],
  ['GET', /^\/api\/inbox\/([\w-]+)$/, async (req, res, url, m) => send(res, 200, store.inbox(m[1]))],
  ['POST', /^\/api\/claims$/, async (req, res) => {
    const b = await readBody(req);
    if (!b.agent || !Array.isArray(b.paths) || !b.paths.every(p => typeof p === 'string' && p.trim())) return send(res, 400, { error: 'agent and paths[] are required' });
    send(res, 200, store.claimFiles(b.agent, b.paths, b.task_id ?? null,b.project_root));
  }],
  ['POST', /^\/api\/claims\/release$/, async (req, res) => {
    const b = await readBody(req);
    if (!b.agent) return send(res, 400, { error: 'agent is required' });
    if (b.paths != null && !Array.isArray(b.paths)) return send(res, 400, { error: 'Expected paths[]' });
    send(res, 200, store.releaseFiles(b.agent, b.paths ?? null,b.project_root));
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

// The board receives a local token. Accept only the intended loopback host
// and, for browser requests, the same origin as the board.
function localURL(req) {
  const host = req.headers.host;
  const port = req.socket.localPort;
  const suffix = port === 80 ? '' : ':' + port;
  if (host !== HOST + suffix && host !== 'localhost' + suffix) return null;
  const origin = 'http://' + host;
  if (req.headers.origin && req.headers.origin !== origin) return null;
  const url = new URL(req.url, origin);
  return url.origin === origin ? url : null;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = localURL(req);
    if (!url) return send(res, 403, { error: 'Use the local board address' });
    if (url.pathname.startsWith('/api/')) {
      const token = req.headers['x-relay-token'];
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
  let url;
  try { url = localURL(req); } catch { socket.destroy(); return; }
  if (!url || url.pathname !== '/ws' || url.searchParams.get('token') !== store.token) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
});

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  clearInterval(sweeper);
  for (const ws of wss.clients) ws.terminate();
  wss.close();
  server.close(() => {
    store?.db.close();
    if (process.connected) process.disconnect();
  });
  server.closeAllConnections();
}
function failed(err) {
  if (process.connected) process.send({ kind: 'error', code: err.code ?? 'DATA_ERROR' });
  console.error('[AgentRelay]', err.message);
  process.exitCode = 1;
  shutdown();
}
server.once('error', failed);
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
if (process.send) {
  process.on('message', msg => { if (msg?.kind === 'stop') shutdown(); });
  process.once('disconnect', shutdown);
}

server.listen(PORT, HOST, () => {
  if (closing) return;
  try {
    store = new Store(DATA_DIR, broadcast);
  } catch (err) {
    return failed(err);
  }
  sweeper = setInterval(() => {
    try { store.expireStaleTasks(TASK_TTL_MS); } catch { /* keep sweeping */ }
  }, 30_000);
  sweeper.unref();
  if (process.connected) process.send({ kind: 'ready', port: server.address().port });
  console.log(`[AgentRelay] hub    http://${HOST}:${server.address().port}`);
  console.log(`[AgentRelay] board  http://${HOST}:${server.address().port}/  (token auto-injected)`);
  console.log(`[AgentRelay] token  ${path.join(DATA_DIR, 'token.txt')}`);
});

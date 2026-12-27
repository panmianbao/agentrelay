import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Store } from '../hub/db.js';

function tempData() {
  return mkdtempSync(join(tmpdir(), 'agentrelay-test-'));
}

function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}

function setup(t) {
  const dir = tempData();
  const events = [];
  const store = new Store(dir, e => events.push(e));
  t.after(() => { store.db.close(); cleanup(dir); });
  const from = store.registerAgent({ name: 'Planner' }).id;
  const to = store.registerAgent({ name: 'Builder' }).id;
  const assign = title => store.createTask({ from, to, title }).id;
  return { store, from, to, assign, events, dir };
}

test('delivery preserves claims for other tasks and notifies only after commit', t => {
  const { store, from, to, assign, events } = setup(t);
  const a = assign('A'), b = assign('B');
  store.transitionTask(a, 'accepted', to);
  store.transitionTask(a, 'in_progress', to);
  store.claimFiles(to, ['a.js'], a);
  store.claimFiles(to, ['b.js'], b);
  assert.equal(store.claimFiles(from, ['a.js']).conflicts[0].held_by, to);
  assert.deepEqual(store.releaseFiles(from, ['a.js']).released, []);
  const prior = events.length;
  assert.throws(() => store.transitionTask(a, 'delivered', from), /not the owner/);
  assert.equal(events.length, prior);
  store.onEvent = e => {
    assert.deepEqual(store.listClaims().map(c => c.path), ['b.js']);
    events.push(e);
  };
  store.transitionTask(a, 'delivered', to, {result: {summary: 'ready'}});
  assert.deepEqual(events.slice(prior).map(e => e.type), ['task.delivered', 'claim.released']);
  assert.equal(store.inbox(from)[0].result.summary, 'ready');
});

test('rework and rejection reach the right inbox, and verification is final', t => {
  const { store, from, to, assign } = setup(t);
  const id = assign('Rework');
  store.transitionTask(id, 'accepted', to);
  store.transitionTask(id, 'in_progress', to);
  store.transitionTask(id, 'delivered', to);
  store.transitionTask(id, 'rework', from, {reason:'check date'});
  assert.equal(store.inbox(to)[0].reason, 'check date');
  store.transitionTask(id, 'in_progress', to);
  store.transitionTask(id, 'delivered', to);
  store.transitionTask(id, 'verified', from);
  assert.deepEqual(store.inbox(from), []);
  assert.throws(() => store.transitionTask(id, 'rework', from), /Illegal/);
  store.transitionTask(assign('Reject'), 'rejected', to);
  assert.equal(store.inbox(from)[0].status, 'rejected');
});

test('one member can receive both worker and dispatcher notifications without duplicate deliveries', t => {
  // Same eight records used in the QwenWork / Codex desktop handoff.
  const { store, from:other, to:me, assign } = setup(t);
  const send = title => store.createTask({from:me, to:other, title}).id;
  function delivered(id, owner) {
    for (const step of ['accepted', 'in_progress', 'delivered']) store.transitionTask(id, step, owner);
    return id;
  }
  assign('R1');
  store.transitionTask(assign('R2'), 'accepted', me);
  store.transitionTask(delivered(assign('R3'), me), 'rework', other, { reason: 'check' });
  delivered(assign('R4'), me);
  delivered(send('R5'), other);
  store.transitionTask(delivered(send('R6'), other), 'verified', me);
  store.transitionTask(send('R7'), 'expired', 'system');
  store.transitionTask(send('R8'), 'rejected', other);
  const inbox = store.inbox(me);
  assert.deepEqual(inbox.map(t=>t.title).sort(), ['R1','R3','R5','R7','R8']);
  assert.equal(inbox.filter(t=>t.to_agent===me).length,2);
  assert.equal(inbox.filter(t=>t.from_agent===me).length,3);
});

test('only unaccepted tasks expire, exactly once, and the event log survives a restart', t => {
  const { store, from, to, assign, dir } = setup(t);
  const a = assign('A'), b = assign('B');
  store.transitionTask(b, 'accepted', to);
  assert.throws(() => store.transitionTask(a, 'expired', from), /not the system/);
  store.db.prepare("UPDATE tasks SET created_at = ?").run('2020-01-01T00:00:00Z');
  assert.deepEqual(store.expireStaleTasks(60000).map(t => t.id), [a]);
  assert.deepEqual(store.expireStaleTasks(60000), []);
  assert.equal(store.inbox(from)[0].status, 'expired');
  const copy = new Store(dir);
  try {
    assert.deepEqual(copy.snapshot(), store.snapshot());
    assert.deepEqual(copy.eventsSince(), store.eventsSince());
  } finally { copy.db.close(); }
});

test('REST rejects missing token and client expiry while serving the local board', {timeout:15000}, async t => {
  const dir = tempData();
  const child = spawn(process.execPath, [fileURLToPath(new URL('../hub/server.js', import.meta.url))], {
    env: { ...process.env, RELAY_PORT: '0', RELAY_DATA_DIR: dir }, windowsHide: true
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'exit');
      child.kill();
      await closed;
    }
    cleanup(dir);
  });
  const base = await new Promise((resolve, reject) => {
    let logs = '';
    child.once('error', reject);
    child.once('exit', () => reject(new Error('Hub stopped before listening')));
    child.stdout.on('data', chunk => {
      logs += chunk;
      const url = logs.match(/http:\/\/127\.0\.0\.1:\d+(?=\s)/)?.[0];
      if (url) resolve(url);
    });
  });
  const headers = { 'x-relay-token':readFileSync(join(dir, 'token.txt'),'utf8').trim() };
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(base + '/api/tasks')).status, 401);
  const post = async (path, body) => fetch(base + path, {method: 'POST', headers, body:JSON.stringify(body)});
  const reg = async name => (await (await post('/api/agents/register', {name})).json()).id;
  const from = await reg('Sender'), to = await reg('Worker');
  const task = await (await post('/api/tasks', {from, to, title:'review'})).json();
  assert.ok(task.id);
  const transition = '/api/tasks/' + task.id + '/transition';
  assert.equal((await post(transition, {agent:'system', to:'expired'})).status, 403);
  assert.equal((await post(transition, {agent:to, to:'accepted'})).status, 200);
});

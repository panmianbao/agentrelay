import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canTransition, assertTransition, assertActor, STATES } from '../hub/state.js';

test('happy path transitions are legal', () => {
  const path = ['assigned', 'accepted', 'in_progress', 'delivered', 'verified'];
  for (let i = 0; i < path.length - 1; i++) {
    assert.ok(canTransition(path[i], path[i + 1]), `${path[i]} -> ${path[i + 1]}`);
  }
});

test('rework loop is legal', () => {
  assert.ok(canTransition('delivered', 'rework'));
  assert.ok(canTransition('rework', 'in_progress'));
});

test('skipping states is illegal', () => {
  assert.ok(!canTransition('assigned', 'delivered'));
  assert.ok(!canTransition('assigned', 'verified'));
  assert.ok(!canTransition('in_progress', 'verified'));
  assert.throws(() => assertTransition('assigned', 'delivered'), /Illegal task transition/);
});

test('terminal states accept nothing', () => {
  for (const to of STATES) {
    assert.ok(!canTransition('verified', to));
    assert.ok(!canTransition('rejected', to));
    assert.ok(!canTransition('expired', to));
  }
});

test('actor enforcement: worker vs requester', () => {
  const task = { id: 't1', from_agent: 'planner', to_agent: 'builder' };
  assert.doesNotThrow(() => assertActor(task, 'accepted', 'builder'));
  assert.throws(() => assertActor(task, 'accepted', 'planner'), /not the owner/);
  assert.doesNotThrow(() => assertActor(task, 'verified', 'planner'));
  assert.throws(() => assertActor(task, 'verified', 'builder'), /not the requester/);
  assert.throws(() => assertActor(task, 'expired', 'anyone'), /not the system/);
  assert.doesNotThrow(() => assertActor(task, 'expired', 'system'));
});

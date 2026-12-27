// Task lifecycle state machine for AgentRelay.
// Every transition is explicit; anything not listed is rejected.
export const TRANSITIONS = {
  assigned: ['accepted', 'rejected', 'expired'],
  accepted: ['in_progress'],
  in_progress: ['delivered'],
  delivered: ['verified', 'rework'],
  rework: ['in_progress'],
  rejected: [],
  expired: [],
  verified: [],
};

export const STATES = Object.keys(TRANSITIONS);

export function canTransition(from, to) {
  return (TRANSITIONS[from] ?? []).includes(to);
}

export function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    const allowed = TRANSITIONS[from]?.length ? TRANSITIONS[from].join(', ') : '(terminal state)';
    throw new Error(`Illegal task transition ${from} -> ${to}. Allowed from ${from}: ${allowed}`);
  }
}

// Which agent is allowed to drive which transition.
// owner = task.to_agent (worker), requester = task.from_agent (dispatcher)
export const ACTOR = {
  accepted: 'owner',
  rejected: 'owner',
  in_progress: 'owner',
  delivered: 'owner',
  verified: 'requester',
  rework: 'requester',
  expired: 'system',
};

export function assertActor(task, to, agentId) {
  const role = ACTOR[to];
  if (!role) throw new Error('Unknown transition role');
  const expected = role === 'system' ? 'system' : role === 'owner' ? task.to_agent : task.from_agent;
  if (agentId !== expected) {
    throw new Error(`Agent ${agentId} is not the ${role} of task ${task.id} (expected ${expected})`);
  }
}

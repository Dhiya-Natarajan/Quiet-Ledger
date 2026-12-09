const test = require('node:test');
const assert = require('node:assert/strict');
const {
  canTransition,
  getSlaDeadline,
  hashTimelineEntry,
  isSeverity,
} = require('../src/domain');

test('case state machine only allows defined transitions', () => {
  assert.equal(canTransition('assigned', 'under_investigation'), true);
  assert.equal(canTransition('under_investigation', 'escalated'), true);
  assert.equal(canTransition('resolved', 'assigned'), false);
});

test('severity produces the configured response deadline', () => {
  const start = new Date('2026-01-01T00:00:00.000Z');
  assert.equal(getSlaDeadline('critical', start).toISOString(), '2026-01-01T04:00:00.000Z');
  assert.equal(isSeverity('urgent'), false);
  assert.throws(() => getSlaDeadline('urgent', start), /Invalid case severity/);
});

test('timeline entry hash is stable for equivalent JSON objects', () => {
  const common = {
    previousHash: 'previous',
    reportId: 7,
    actorId: 4,
    action: 'status_change',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
  assert.equal(
    hashTimelineEntry({ ...common, details: { from: 'assigned', to: 'resolved' } }),
    hashTimelineEntry({ ...common, details: { to: 'resolved', from: 'assigned' } })
  );
});

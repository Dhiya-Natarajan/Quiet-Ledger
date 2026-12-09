const crypto = require('crypto');

const SLA_HOURS = Object.freeze({ low: 168, medium: 72, high: 24, critical: 4 });

const VALID_TRANSITIONS = Object.freeze({
  submitted: ['assigned'],
  assigned: ['under_investigation', 'escalated'],
  under_investigation: ['resolved', 'escalated'],
  escalated: ['under_investigation', 'resolved'],
  resolved: [],
  under_review: ['resolved', 'closed'],
  closed: [],
});

function isSeverity(value) {
  return Object.hasOwn(SLA_HOURS, value);
}

function getSlaDeadline(severity, now = new Date()) {
  if (!isSeverity(severity)) throw new TypeError('Invalid case severity');
  return new Date(now.getTime() + SLA_HOURS[severity] * 60 * 60 * 1000);
}

function canTransition(from, to) {
  return (VALID_TRANSITIONS[from] || []).includes(to);
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) =>
      `${JSON.stringify(key)}:${canonicalJson(value[key])}`
    ).join(',')}}`;
  }
  return JSON.stringify(value);
}

function hashTimelineEntry({ previousHash, reportId, actorId, action, details, createdAt }) {
  return crypto.createHash('sha256')
    .update([
      previousHash || '',
      reportId,
      actorId ?? '',
      action,
      canonicalJson(details || {}),
      new Date(createdAt).toISOString(),
    ].join('|'))
    .digest('hex');
}

module.exports = {
  SLA_HOURS,
  VALID_TRANSITIONS,
  isSeverity,
  getSlaDeadline,
  canTransition,
  hashTimelineEntry,
};

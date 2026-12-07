const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeReportText } = require('../src/sanitize');

test('redacts emails, phone numbers, and IPv4 addresses from report text', () => {
  assert.equal(
    sanitizeReportText('Contact me at person@example.com or +1 (555) 123-4567 from 192.168.1.4'),
    'Contact me at [redacted email] or [redacted phone] from [redacted address]'
  );
});

test('rejects non-string report text', () => {
  assert.throws(() => sanitizeReportText(null), /must be a string/);
});

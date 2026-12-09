function sanitizeReportText(value) {
  if (typeof value !== 'string') {
    throw new TypeError('Report description must be a string');
  }

  return value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted email]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[redacted address]')
    .replace(/(?<![\w])\+?\d[\d\s().-]{7,}\d(?!\w)/g, '[redacted phone]');
}

module.exports = { sanitizeReportText };

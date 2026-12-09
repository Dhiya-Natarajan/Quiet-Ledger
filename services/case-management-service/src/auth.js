const crypto = require('crypto');

function requireService(req, res, next) {
  const expectedValue = process.env.SERVICE_TOKEN || '';
  const suppliedValue = req.get('x-service-token') || '';
  const expected = Buffer.from(expectedValue);
  const supplied = Buffer.from(suppliedValue);
  if (!expectedValue || expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) {
    return res.status(401).json({ error: 'Service authentication required' });
  }
  next();
}

module.exports = { requireService };

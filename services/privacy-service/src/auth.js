const crypto = require('crypto');

function requireService(req, res, next) {
  const expected = process.env.SERVICE_TOKEN;
  const supplied = req.get('x-service-token') || '';

  if (!expected) {
    return res.status(503).json({ error: 'SERVICE_TOKEN is not configured' });
  }

  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  if (
    expectedBuffer.length !== suppliedBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, suppliedBuffer)
  ) {
    return res.status(401).json({ error: 'Service authentication required' });
  }

  next();
}

module.exports = { requireService };

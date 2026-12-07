require('dotenv').config();
const express = require('express');
const cors = require('cors');
const authRoutes = require('./routes/auth.routes');
const internalRoutes = require('./routes/internal.routes');
const entityRoutes = require('./routes/entities.routes');
const crypto = require('crypto');

const app = express();
app.use(cors());
app.use(express.json());

app.use('/auth', authRoutes);
app.use('/internal', (req, res, next) => {
  const expectedValue = process.env.SERVICE_TOKEN || '';
  const suppliedValue = req.get('x-service-token') || '';
  const expected = Buffer.from(expectedValue);
  const supplied = Buffer.from(suppliedValue);
  if (!expectedValue || expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) {
    return res.status(401).json({ error: 'Service authentication required' });
  }
  next();
});
app.use('/internal', internalRoutes);
app.use('/', entityRoutes);

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'identity-service' }));

const PORT = process.env.PORT || 4001;
app.listen(PORT, () => console.log(`identity-service running on port ${PORT}`));

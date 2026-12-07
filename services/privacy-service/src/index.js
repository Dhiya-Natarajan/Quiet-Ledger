require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const { Pool } = require('pg');
const { createClient } = require('redis');
const { requireService } = require('./auth');
const { sanitizeReportText } = require('./sanitize');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const redis = createClient({ url: process.env.REDIS_URL });
const port = Number(process.env.PORT || 4004);

app.use(express.json({ limit: '1mb' }));
app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    await redis.ping();
    res.json({ service: 'privacy-service', status: 'healthy' });
  } catch (error) {
    console.error('Privacy health check failed:', error);
    res.status(503).json({ service: 'privacy-service', status: 'unhealthy' });
  }
});

app.use('/internal', requireService);

app.post('/internal/sanitize', async (req, res) => {
  try {
    res.json({ description: sanitizeReportText(req.body.description) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/internal/reports', async (req, res) => {
  const { reportId, reporterId, isAnonymous } = req.body;
  if (!Number.isInteger(Number(reportId)) || !Number.isInteger(Number(reporterId)) || typeof isAnonymous !== 'boolean') {
    return res.status(400).json({ error: 'reportId, reporterId and isAnonymous are required' });
  }

  try {
    const trackingToken = isAnonymous ? crypto.randomBytes(24).toString('hex') : null;
    await pool.query(
      `INSERT INTO privacy_records (report_id, reporter_id, is_anonymous, tracking_token)
       VALUES ($1, $2, $3, $4)`,
      [reportId, reporterId, isAnonymous, trackingToken]
    );
    res.status(201).json({ reportId: Number(reportId), isAnonymous, trackingToken });
  } catch (error) {
    console.error('Could not create privacy record:', error);
    res.status(500).json({ error: 'Could not create report privacy record' });
  }
});

app.get('/internal/reports/:reportId', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT report_id, is_anonymous, tracking_token, disclosed_at, disclosure_reason
       FROM privacy_records WHERE report_id = $1`,
      [req.params.reportId]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Privacy record not found' });
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Could not fetch privacy record:', error);
    res.status(500).json({ error: 'Could not fetch privacy record' });
  }
});

app.post('/internal/reports/:reportId/disclosures', async (req, res) => {
  const { adminId, reason } = req.body;
  if (!adminId || typeof reason !== 'string' || reason.trim().length < 10) {
    return res.status(400).json({ error: 'adminId and a disclosure reason of at least 10 characters are required' });
  }

  try {
    const result = await pool.query(
      `UPDATE privacy_records
       SET disclosed_at = NOW(), disclosed_by = $2, disclosure_reason = $3
       WHERE report_id = $1 AND is_anonymous = TRUE AND disclosed_at IS NULL
       RETURNING report_id, disclosed_at`,
      [req.params.reportId, adminId, reason.trim()]
    );
    if (!result.rows.length) {
      return res.status(409).json({ error: 'Report is not anonymous or has already been disclosed' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Could not record disclosure:', error);
    res.status(500).json({ error: 'Could not record identity disclosure' });
  }
});

app.post('/internal/rate-limit/:key', async (req, res) => {
  const key = String(req.params.key);
  const limit = Number(req.body.limit || 5);
  const windowSeconds = Number(req.body.windowSeconds || 60);
  if (!/^[\w:-]{1,128}$/.test(key) || !Number.isInteger(limit) || limit < 1 || !Number.isInteger(windowSeconds) || windowSeconds < 1) {
    return res.status(400).json({ error: 'Invalid rate-limit parameters' });
  }

  try {
    const redisKey = `quietledger:rate:${key}`;
    const count = await redis.incr(redisKey);
    if (count === 1) await redis.expire(redisKey, windowSeconds);
    res.json({ allowed: count <= limit, remaining: Math.max(0, limit - count) });
  } catch (error) {
    console.error('Redis rate limiting failed:', error);
    res.status(503).json({ error: 'Rate limiting is unavailable' });
  }
});

async function start() {
  await redis.connect();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS privacy_records (
      report_id BIGINT PRIMARY KEY,
      reporter_id BIGINT NOT NULL,
      is_anonymous BOOLEAN NOT NULL,
      tracking_token TEXT UNIQUE,
      disclosed_at TIMESTAMPTZ,
      disclosed_by BIGINT,
      disclosure_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK ((is_anonymous AND tracking_token IS NOT NULL) OR (NOT is_anonymous AND tracking_token IS NULL))
    )
  `);
  app.listen(port, () => console.log(`privacy-service running on port ${port}`));
}

start().catch((error) => {
  console.error('Failed to start privacy-service:', error);
  process.exit(1);
});

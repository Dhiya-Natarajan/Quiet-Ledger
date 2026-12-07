const express = require('express');
const crypto = require('crypto');
const { requireService } = require('./auth');
const { canTransition, getSlaDeadline, hashTimelineEntry, isSeverity } = require('./domain');

const ALLOWED_MEDIA_TYPES = new Set([
  'application/pdf', 'text/plain', 'image/jpeg', 'image/png', 'image/gif', 'image/webp',
]);
const MAX_EVIDENCE_BYTES = 2 * 1024 * 1024;

function createApp({ pool }) {
  const app = express();
  app.use(express.json({ limit: '3mb' }));

  async function transaction(callback) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  app.get('/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ service: 'case-management-service', status: 'healthy' });
    } catch (error) {
      console.error('Case-management health check failed:', error);
      res.status(503).json({ service: 'case-management-service', status: 'unhealthy' });
    }
  });

  app.use('/internal', requireService);

  async function appendEvent(tx, { reportId, actorId, action, details }) {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [Number(reportId)]);
    const last = await tx.query(
      'SELECT entry_hash FROM case_timeline WHERE report_id=$1 ORDER BY id DESC LIMIT 1',
      [reportId]
    );
    const previousHash = last.rows[0]?.entry_hash || '';
    const createdAt = new Date();
    const entryHash = hashTimelineEntry({
      previousHash,
      reportId,
      actorId,
      action,
      details,
      createdAt,
    });
    const result = await tx.query(
      `INSERT INTO case_timeline
        (report_id, actor_id, action, details, previous_hash, entry_hash, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, report_id, actor_id, action, details, previous_hash, entry_hash, created_at`,
      [reportId, actorId || null, action, details || {}, previousHash, entryHash, createdAt]
    );
    return result.rows[0];
  }

  app.post('/internal/cases', async (req, res) => {
    const {
      reportId, reporterId, type, orgId, stationId, severity, initialStatus, slaDueAt,
      assignedHandlerId,
    } = req.body;
    if (!Number.isInteger(Number(reportId)) || !Number.isInteger(Number(reporterId)) ||
        !['internal', 'external'].includes(type) || (severity != null && !isSeverity(severity))) {
      return res.status(400).json({ error: 'Invalid report case data' });
    }
    if ((type === 'internal' && (!orgId || stationId)) ||
        (type === 'external' && (!stationId || orgId))) {
      return res.status(400).json({ error: 'Case must have exactly one matching tenant' });
    }
    const status = initialStatus || 'assigned';
    if (!['submitted', 'assigned', 'under_investigation', 'resolved', 'escalated', 'under_review', 'closed'].includes(status)) {
      return res.status(400).json({ error: 'Invalid initial case status' });
    }

    try {
      const created = await transaction(async (tx) => {
        const result = await tx.query(
          `INSERT INTO cases
            (report_id, reporter_id, type, org_id, station_id, status, severity, sla_due_at, assigned_handler_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (report_id) DO NOTHING
           RETURNING *`,
          [
            reportId,
            reporterId,
            type,
            orgId || null,
            stationId || null,
            status,
            severity || null,
            slaDueAt || (severity ? getSlaDeadline(severity) : null),
            assignedHandlerId || null,
          ]
        );
        if (!result.rows.length) {
          const existing = await tx.query('SELECT * FROM cases WHERE report_id=$1', [reportId]);
          return existing.rows[0];
        }
        await appendEvent(tx, {
          reportId,
          actorId: reporterId,
          action: 'case_created',
          details: {
            status,
            ...(severity ? { severity } : {}),
            ...(result.rows[0].sla_due_at ? { sla_due_at: result.rows[0].sla_due_at } : {}),
          },
        });
        return result.rows[0];
      });
      res.status(201).json(created);
    } catch (error) {
      console.error('Could not create case:', error);
      res.status(500).json({ error: 'Could not create case' });
    }
  });

  app.get('/internal/cases/:reportId', async (req, res) => {
    try {
      const result = await pool.query('SELECT * FROM cases WHERE report_id=$1', [req.params.reportId]);
      if (!result.rows.length) return res.status(404).json({ error: 'Case not found' });
      res.json(result.rows[0]);
    } catch (error) {
      console.error('Could not fetch case:', error);
      res.status(500).json({ error: 'Could not fetch case' });
    }
  });

  app.patch('/internal/cases/:reportId/priority', async (req, res) => {
    const { severity, actorId } = req.body;
    if (!isSeverity(severity) || !actorId || !Number.isInteger(Number(actorId))) {
      return res.status(400).json({ error: 'A valid severity and actorId are required' });
    }

    try {
      const updated = await transaction(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock($1)', [Number(req.params.reportId)]);
        const current = await tx.query(
          'SELECT * FROM cases WHERE report_id=$1 FOR UPDATE',
          [req.params.reportId]
        );
        if (!current.rows.length) return null;
        const item = current.rows[0];
        if (['resolved', 'closed'].includes(item.status)) {
          const error = new Error('Cannot set priority on a finalized case');
          error.status = 409;
          throw error;
        }
        if (item.severity === severity) return item;

        const slaDueAt = getSlaDeadline(severity);
        const result = await tx.query(
          'UPDATE cases SET severity=$1, sla_due_at=$2, updated_at=NOW() WHERE report_id=$3 RETURNING *',
          [severity, slaDueAt, req.params.reportId]
        );
        await appendEvent(tx, {
          reportId: req.params.reportId,
          actorId,
          action: item.severity ? 'priority_changed' : 'priority_set',
          details: {
            from: item.severity,
            to: severity,
            sla_due_at: result.rows[0].sla_due_at,
          },
        });
        return result.rows[0];
      });
      if (!updated) return res.status(404).json({ error: 'Case not found' });
      res.json(updated);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      console.error('Could not set case priority:', error);
      res.status(500).json({ error: 'Could not set case priority' });
    }
  });

  app.patch('/internal/cases/:reportId/status', async (req, res) => {
    const { status, actorId } = req.body;
    if (!status || !actorId) return res.status(400).json({ error: 'status and actorId are required' });
    try {
      const updated = await transaction(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock($1)', [Number(req.params.reportId)]);
        const current = await tx.query('SELECT * FROM cases WHERE report_id=$1 FOR UPDATE', [req.params.reportId]);
        if (!current.rows.length) return null;
        const item = current.rows[0];
        if (!canTransition(item.status, status)) {
          const error = new Error(`Cannot transition from ${item.status} to ${status}`);
          error.status = 409;
          throw error;
        }
        const result = await tx.query(
          'UPDATE cases SET status=$1, updated_at=NOW() WHERE report_id=$2 RETURNING *',
          [status, req.params.reportId]
        );
        await appendEvent(tx, {
          reportId: req.params.reportId,
          actorId,
          action: 'status_change',
          details: { from: item.status, to: status },
        });
        return result.rows[0];
      });
      if (!updated) return res.status(404).json({ error: 'Case not found' });
      res.json(updated);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      console.error('Could not update case status:', error);
      res.status(500).json({ error: 'Could not update case status' });
    }
  });

  app.patch('/internal/cases/:reportId/assignment', async (req, res) => {
    const { handlerId, handlerName, actorId } = req.body;
    if (!Number.isInteger(Number(handlerId)) || !actorId) {
      return res.status(400).json({ error: 'handlerId and actorId are required' });
    }
    try {
      const updated = await transaction(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock($1)', [Number(req.params.reportId)]);
        const current = await tx.query('SELECT * FROM cases WHERE report_id=$1 FOR UPDATE', [req.params.reportId]);
        if (!current.rows.length) return null;
        const item = current.rows[0];
        const result = await tx.query(
          'UPDATE cases SET assigned_handler_id=$1, updated_at=NOW() WHERE report_id=$2 RETURNING *',
          [handlerId, req.params.reportId]
        );
        await appendEvent(tx, {
          reportId: req.params.reportId,
          actorId,
          action: 'handler_assigned',
          details: {
            previous_handler_id: item.assigned_handler_id,
            handler_id: Number(handlerId),
            handler_name: handlerName || null,
          },
        });
        return result.rows[0];
      });
      if (!updated) return res.status(404).json({ error: 'Case not found' });
      res.json(updated);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      console.error('Could not assign case handler:', error);
      res.status(500).json({ error: 'Could not assign case handler' });
    }
  });

  app.post('/internal/cases/:reportId/events', async (req, res) => {
    const { actorId, action, details } = req.body;
    if (!action || typeof action !== 'string') {
      return res.status(400).json({ error: 'action is required' });
    }
    try {
      const caseResult = await pool.query('SELECT report_id FROM cases WHERE report_id=$1', [req.params.reportId]);
      if (!caseResult.rows.length) return res.status(404).json({ error: 'Case not found' });
      const event = await transaction((tx) =>
        appendEvent(tx, { reportId: req.params.reportId, actorId, action, details: details || {} })
      );
      res.status(201).json(event);
    } catch (error) {
      console.error('Could not record case event:', error);
      res.status(500).json({ error: 'Could not record case event' });
    }
  });

  app.get('/internal/cases/:reportId/timeline', async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT id, report_id, actor_id AS actor_user_id, action, details, previous_hash, entry_hash, created_at
         FROM case_timeline WHERE report_id=$1 ORDER BY id ASC`,
        [req.params.reportId]
      );
      res.json(result.rows);
    } catch (error) {
      console.error('Could not fetch case timeline:', error);
      res.status(500).json({ error: 'Could not fetch case timeline' });
    }
  });

  app.post('/internal/cases/:reportId/evidence', async (req, res) => {
    const { fileName, mediaType, contentBase64, uploadedBy } = req.body;
    if (!Number.isInteger(Number(uploadedBy)) || typeof fileName !== 'string' ||
        !fileName.trim() || fileName.length > 255 || !ALLOWED_MEDIA_TYPES.has(mediaType) ||
        typeof contentBase64 !== 'string' ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(contentBase64)) {
      return res.status(400).json({ error: 'Invalid evidence metadata or content' });
    }
    const content = Buffer.from(contentBase64, 'base64');
    if (!content.length || content.length > MAX_EVIDENCE_BYTES) {
      return res.status(413).json({ error: 'Evidence must be between 1 byte and 2 MiB' });
    }

    try {
      const saved = await transaction(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock($1)', [Number(req.params.reportId)]);
        const current = await tx.query('SELECT report_id FROM cases WHERE report_id=$1', [req.params.reportId]);
        if (!current.rows.length) return null;
        const prior = await tx.query(
          'SELECT chain_hash FROM case_evidence WHERE report_id=$1 ORDER BY id DESC LIMIT 1',
          [req.params.reportId]
        );
        const previousHash = prior.rows[0]?.chain_hash || '';
        const digest = crypto.createHash('sha256').update(content).digest('hex');
        const chainHash = crypto.createHash('sha256')
          .update([previousHash, req.params.reportId, uploadedBy, fileName.trim(), mediaType, digest].join('|'))
          .digest('hex');
        const inserted = await tx.query(
          `INSERT INTO case_evidence
            (report_id, uploaded_by, file_name, media_type, content, sha256, previous_hash, chain_hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, report_id, uploaded_by, file_name, media_type, sha256, previous_hash, chain_hash, created_at`,
          [req.params.reportId, uploadedBy, fileName.trim(), mediaType, content, digest, previousHash, chainHash]
        );
        await appendEvent(tx, {
          reportId: req.params.reportId,
          actorId: uploadedBy,
          action: 'evidence_added',
          details: { file_name: fileName.trim(), sha256: digest },
        });
        return inserted.rows[0];
      });
      if (!saved) return res.status(404).json({ error: 'Case not found' });
      res.status(201).json(saved);
    } catch (error) {
      console.error('Could not save evidence:', error);
      res.status(500).json({ error: 'Could not save evidence' });
    }
  });

  app.get('/internal/cases/:reportId/evidence', async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT id, report_id, uploaded_by, file_name, media_type, sha256, previous_hash, chain_hash, created_at
         FROM case_evidence WHERE report_id=$1 ORDER BY id`,
        [req.params.reportId]
      );
      res.json(result.rows);
    } catch (error) {
      console.error('Could not fetch evidence list:', error);
      res.status(500).json({ error: 'Could not fetch evidence list' });
    }
  });

  app.get('/internal/cases/:reportId/evidence/:evidenceId', async (req, res) => {
    try {
      const result = await pool.query(
        `SELECT file_name, media_type, encode(content, 'base64') AS content_base64, sha256
         FROM case_evidence WHERE id=$1 AND report_id=$2`,
        [req.params.evidenceId, req.params.reportId]
      );
      if (!result.rows.length) return res.status(404).json({ error: 'Evidence not found' });
      res.json(result.rows[0]);
    } catch (error) {
      console.error('Could not fetch evidence file:', error);
      res.status(500).json({ error: 'Could not fetch evidence file' });
    }
  });

  return app;
}

module.exports = { createApp };

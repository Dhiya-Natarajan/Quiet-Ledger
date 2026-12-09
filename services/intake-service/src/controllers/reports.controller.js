const pool = require('../config/db');
const {
  getUserById,
  getHandlers,
  getOrgDetails,
  getStationDetails,
} = require('../clients/identityClient');
const communicationClient = require('../clients/communicationClient');
const privacyClient = require('../clients/privacyClient');
const routingClient = require('../clients/routingClient');
const caseManagementClient = require('../clients/caseManagementClient');

function canAccessReport(user, report) {
  if (user.role === 'platform_admin') return true;
  if (String(user.id) === String(report.reporter_id)) return true;
  if (user.role === 'organisation') {
    return String(user.org_id || user.orgId) === String(report.org_id);
  }
  if (user.role === 'police') {
    return String(user.station_id || user.stationId) === String(report.station_id);
  }
  return false;
}

function publicReport(report, trackingToken = report.tracking_token) {
  const { reporter_id, tracking_token, ...safeReport } = report;
  return {
    ...safeReport,
    ...(safeReport.is_anonymous && trackingToken ? { tracking_token: trackingToken } : {}),
  };
}

async function getCaseForReport(report) {
  try {
    return await caseManagementClient.getCase(report.id);
  } catch (error) {
    if (error.status !== 404) throw error;
    const legacyStatuses = new Set([
      'submitted', 'assigned', 'under_investigation', 'resolved', 'escalated', 'under_review', 'closed',
    ]);
    return caseManagementClient.createCase({
      reportId: report.id,
      reporterId: report.reporter_id,
      type: report.type,
      orgId: report.org_id,
      stationId: report.station_id,
      severity: ['low', 'medium', 'high', 'critical'].includes(report.severity) ? report.severity : undefined,
      initialStatus: legacyStatuses.has(report.status) ? report.status : 'assigned',
      slaDueAt: report.sla_due_at || undefined,
      assignedHandlerId: report.assigned_handler_id || undefined,
    });
  }
}

function withCaseData(report, caseData) {
  return {
    ...report,
    status: caseData.status,
    severity: caseData.severity,
    sla_due_at: caseData.sla_due_at,
    assigned_handler_id: caseData.assigned_handler_id,
  };
}

async function getLegacyEvidence(reportId) {
  const table = await pool.query("SELECT to_regclass('public.report_evidence') AS table_name");
  if (!table.rows[0]?.table_name) return [];
  const result = await pool.query(
    `SELECT id, report_id, uploaded_by, file_name, media_type, sha256,
            previous_hash, chain_hash, created_at
     FROM report_evidence WHERE report_id=$1 ORDER BY id`,
    [reportId]
  );
  return result.rows.map((evidence) => ({
    ...evidence,
    id: `legacy-${evidence.id}`,
    legacy: true,
  }));
}

async function createReport(req, res) {
  try {
    const { title, type, orgId, stationId, isAnonymous, description, lat, lng } = req.body;
    const reporterId = req.user.id;

    if (typeof description !== 'string' || !description.trim()) return res.status(400).json({ message: 'description is required' });

    const resolvedType = type || 'external';
    if (!['external', 'internal'].includes(resolvedType))
      return res.status(400).json({ message: 'type must be external or internal' });
    if (resolvedType === 'internal' && !orgId)
      return res.status(400).json({ message: 'orgId is required for internal reports' });
    if ((lat === undefined) !== (lng === undefined)) {
      return res.status(400).json({ message: 'lat and lng must be provided together' });
    }
    if (lat !== undefined && (
      !Number.isFinite(Number(lat)) || Number(lat) < -90 || Number(lat) > 90 ||
      !Number.isFinite(Number(lng)) || Number(lng) < -180 || Number(lng) > 180
    )) {
      return res.status(400).json({ message: 'Invalid latitude or longitude' });
    }
    if (resolvedType === 'external' && !stationId && (lat === undefined || lng === undefined))
      return res.status(400).json({ message: 'Choose a police station or provide coordinates for nearest-station routing' });

    const rateLimit = await privacyClient.checkRateLimit(`reports:${reporterId}`);
    if (!rateLimit.allowed) {
      return res.status(429).json({ message: 'Report submission limit reached. Try again in one minute.' });
    }

    const route = await routingClient.resolve({ type: resolvedType, orgId, stationId, lat, lng });
    const [sanitized, sanitizedTitle] = await Promise.all([
      privacyClient.sanitize(description.trim()),
      privacyClient.sanitize(typeof title === 'string' ? title.trim() : description.trim()),
    ]);
    const result = await pool.query(
      `INSERT INTO reports
        (reporter_id, title, type, org_id, station_id, is_anonymous, tracking_token,
         description, lat, lng, org_status_verified)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [reporterId, sanitizedTitle.description.slice(0, 255) || sanitized.description.slice(0, 80),
       resolvedType, route.orgId, route.stationId, !!isAnonymous, null, sanitized.description,
       isAnonymous ? null : (lat ?? null), isAnonymous ? null : (lng ?? null), true]
    );

    const createdReport = result.rows[0];
    const privacy = await privacyClient.registerReport(createdReport.id, reporterId, !!isAnonymous);
    const withTrackingToken = await pool.query(
      'UPDATE reports SET tracking_token=$1 WHERE id=$2 RETURNING *',
      [privacy.trackingToken, createdReport.id]
    );
    await routingClient.recordAssignment({
      reportId: createdReport.id,
      type: route.type,
      orgId: route.orgId,
      stationId: route.stationId,
      routing: route.routing,
      distanceKm: route.distanceKm,
    });
    const caseData = await caseManagementClient.createCase({
      reportId: createdReport.id,
      reporterId,
      type: route.type,
      orgId: route.orgId,
      stationId: route.stationId,
      initialStatus: 'assigned',
    });
    const finalReport = withCaseData(
      withTrackingToken.rows[0] || { ...createdReport, tracking_token: privacy.trackingToken },
      caseData
    );
    res.status(201).json(publicReport(finalReport, privacy.trackingToken));

    // Asynchronously dispatch notifications via Communication Service (fail-open)
    (async () => {
      try {
        let entity = null;
        if (resolvedType === 'internal' && route.orgId) {
          entity = await getOrgDetails(route.orgId);
        } else if (resolvedType === 'external' && route.stationId) {
          entity = await getStationDetails(route.stationId);
        }

        let reporter = null;
        if (!isAnonymous && reporterId) {
          reporter = await getUserById(reporterId);
        }

        await communicationClient.notifyReportCreated({
          report: finalReport,
          reporter,
          entity,
        });
      } catch (commsErr) {
        console.warn('[fail-open] Communication dispatch failed on createReport:', commsErr.message);
      }
    })();
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ message: err.message || 'Failed to create report' });
  }
}

async function getMyReports(req, res) {
  try {
    const result = await pool.query(
      'SELECT * FROM reports WHERE reporter_id = $1 ORDER BY created_at DESC',
      [req.user.id]
    );
    const reports = await Promise.all(result.rows.map(async (report) =>
      withCaseData(report, await getCaseForReport(report))
    ));
    res.json(reports);
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ message: err.message || 'Failed to fetch reports' });
  }
}

async function getAssignedReports(req, res) {
  try {
    const { role, org_id, station_id, orgId, stationId } = req.user;
    const resolvedOrgId = org_id || orgId;
    const resolvedStationId = station_id || stationId;

    let result;
    if (role === 'organisation') {
      result = await pool.query('SELECT * FROM reports WHERE org_id=$1 ORDER BY created_at DESC', [resolvedOrgId]);
    } else if (role === 'police') {
      result = await pool.query('SELECT * FROM reports WHERE station_id=$1 ORDER BY created_at DESC', [resolvedStationId]);
    } else {
      // platform_admin
      result = await pool.query('SELECT * FROM reports ORDER BY created_at DESC');
    }

    const reportsWithDetails = await Promise.all(
      result.rows.map(async (r) => {
        const isDisclosed = Boolean(r.is_unmasked);
        const caseData = await getCaseForReport(r);
        const caseReport = withCaseData(r, caseData);
        const { reporter_id, tracking_token, ...handlerReport } = caseReport;
        let assignedHandler = null;
        if (caseData.assigned_handler_id) {
          const handler = await getUserById(caseData.assigned_handler_id);
          assignedHandler = handler ? { id: handler.id, name: handler.name } : null;
        }

        if (r.is_anonymous && !isDisclosed) {
          return {
            ...handlerReport,
            reporter_id: null,
            reporter: null,
            assigned_handler: assignedHandler,
            is_unmasked: false,
          };
        }

        // When NOT anonymous OR when unmasked via break-glass, fetch the real personal details from identity-service
        let reporterInfo = null;
        if (r.reporter_id) {
          const u = await getUserById(r.reporter_id);
          if (u) {
            reporterInfo = {
              id: u.id,
              name: u.name,
              email: u.email,
              phone_number: u.phone_number,
              role: u.role,
            };
          }
        }

        return {
          ...handlerReport,
          reporter: reporterInfo,
          assigned_handler: assignedHandler,
          is_unmasked: isDisclosed,
          break_glass: isDisclosed ? {
            reason: r.break_glass_reason,
            unmasked_by: r.break_glass_by,
            unmasked_at: r.break_glass_at,
          } : null,
        };
      })
    );

    res.json(reportsWithDetails);
  } catch (err) {
    console.error('getAssignedReports error:', err);
    res.status(err.status || 500).json({ message: err.message || 'Failed to fetch assigned reports' });
  }
}

async function updateReportStatus(req, res) {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const report = await pool.query('SELECT * FROM reports WHERE id=$1', [id]);
    if (!report.rows.length) return res.status(404).json({ message: 'Report not found' });
    if (!['organisation', 'police', 'platform_admin'].includes(req.user.role) ||
        !canAccessReport(req.user, report.rows[0])) {
      return res.status(403).json({ message: 'You are not allowed to update this report' });
    }

    const priorCase = await getCaseForReport(report.rows[0]);
    const updatedCase = await caseManagementClient.updateStatus(id, status, req.user.id);
    const updatedReport = withCaseData(report.rows[0], updatedCase);
    res.json(publicReport(updatedReport, report.rows[0].tracking_token));

    // Asynchronously dispatch status change notification via Communication Service (fail-open)
    (async () => {
      try {
        let reporter = null;
        if (updatedReport.reporter_id) {
          reporter = await getUserById(updatedReport.reporter_id);
        }
        await communicationClient.notifyStatusUpdated({
          report: updatedReport,
          oldStatus: priorCase.status,
          newStatus: status,
          reporter,
        });
      } catch (commsErr) {
        console.warn('[fail-open] Communication dispatch failed on updateReportStatus:', commsErr.message);
      }
    })();
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ message: err.message || 'Failed to update status' });
  }
}

async function setReportPriority(req, res) {
  try {
    const { id } = req.params;
    const { severity } = req.body;
    if (!['low', 'medium', 'high', 'critical'].includes(severity)) {
      return res.status(400).json({ message: 'severity must be low, medium, high or critical' });
    }

    const result = await pool.query('SELECT * FROM reports WHERE id=$1', [id]);
    if (!result.rows.length) return res.status(404).json({ message: 'Report not found' });
    const report = result.rows[0];
    const expectedRole = report.type === 'internal' ? 'organisation' : 'police';
    if (req.user.role !== expectedRole || !canAccessReport(req.user, report)) {
      return res.status(403).json({ message: 'Only the assigned organisation or police station can set this case priority' });
    }

    const updatedCase = await caseManagementClient.setPriority(id, severity, req.user.id);
    res.json(publicReport(withCaseData(report, updatedCase), report.tracking_token));
  } catch (error) {
    console.error('Could not set case priority:', error);
    res.status(error.status || 500).json({ message: error.message || 'Could not set case priority' });
  }
}

async function assignReport(req, res) {
  try {
    const { id } = req.params;
    const { handlerId } = req.body;
    if (!handlerId || !Number.isInteger(Number(handlerId))) {
      return res.status(400).json({ message: 'A valid handlerId is required' });
    }
    const result = await pool.query('SELECT * FROM reports WHERE id=$1', [id]);
    if (!result.rows.length) return res.status(404).json({ message: 'Report not found' });
    const report = result.rows[0];
    if (!['organisation', 'police', 'platform_admin'].includes(req.user.role) ||
        !canAccessReport(req.user, report)) {
      return res.status(403).json({ message: 'You are not allowed to assign this report' });
    }

    const handlerRole = report.type === 'internal' ? 'organisation' : 'police';
    const tenantId = report.type === 'internal' ? report.org_id : report.station_id;
    const handlers = await getHandlers(handlerRole, tenantId);
    const target = handlers.find((handler) => String(handler.id) === String(handlerId));
    if (!target) {
      return res.status(400).json({ message: 'Selected handler does not belong to this case tenant' });
    }

    const updated = await caseManagementClient.assignHandler(id, {
      handlerId: target.id,
      handlerName: target.name,
      actorId: req.user.id,
    });
    void communicationClient.notifyHandlerAssigned({
      report: withCaseData(report, updated),
      handler: target,
      actorId: req.user.id,
    });
    res.json({
      ...withCaseData(report, updated),
      assigned_handler: { id: target.id, name: target.name },
    });
  } catch (error) {
    console.error('Could not assign handler:', error);
    res.status(error.status || 500).json({
      message: error.message || 'Could not assign handler',
    });
  }
}

async function getCaseTimeline(req, res) {
  try {
    const { id } = req.params;
    const reportResult = await pool.query('SELECT * FROM reports WHERE id=$1', [id]);
    if (!reportResult.rows.length) return res.status(404).json({ message: 'Report not found' });
    if (!canAccessReport(req.user, reportResult.rows[0])) {
      return res.status(403).json({ message: 'You are not allowed to view this case timeline' });
    }
    await getCaseForReport(reportResult.rows[0]);
    res.json(await caseManagementClient.getTimeline(id));
  } catch (error) {
    console.error('Could not fetch case timeline:', error);
    res.status(error.status || 500).json({ message: error.message || 'Could not fetch case timeline' });
  }
}

async function sendMessage(req, res) {
  try {
    const { id } = req.params;
    const { body } = req.body;
    if (typeof body !== 'string' || !body.trim()) return res.status(400).json({ message: 'body is required' });
    const reportResult = await pool.query('SELECT * FROM reports WHERE id=$1', [id]);
    if (!reportResult.rows.length) return res.status(404).json({ message: 'Report not found' });
    const report = reportResult.rows[0];
    if (!canAccessReport(req.user, report)) return res.status(403).json({ message: 'You are not allowed to access this report' });
    const result = await pool.query(
      `INSERT INTO report_messages (report_id, sender_user_id, body) VALUES ($1,$2,$3) RETURNING *`,
      [id, req.user.id, body.trim()]
    );

    const createdMessage = result.rows[0];
    res.status(201).json(createdMessage);

    // Asynchronously dispatch chat alert via Communication Service (fail-open)
    (async () => {
      try {
        const reportRes = await pool.query('SELECT * FROM reports WHERE id=$1', [id]);
        if (reportRes.rows.length) {
          const senderUser = await getUserById(req.user.id);
          const isMeReporter = String(req.user.id) === String(report.reporter_id);
          const senderLabel = isMeReporter
            ? (report.is_anonymous ? 'Anonymous Reporter' : (senderUser?.name || 'Reporter'))
            : (senderUser?.name || 'Officer / Handler');

          await communicationClient.notifyMessageSent({
            report,
            message: createdMessage,
            senderId: req.user.id,
            senderName: senderLabel,
          });
        }
      } catch (commsErr) {
        console.warn('[fail-open] Communication dispatch failed on sendMessage:', commsErr.message);
      }
    })();
  } catch (err) {
    console.error('sendMessage error:', err);
    res.status(500).json({ message: 'Failed to send message' });
  }
}

async function getMessages(req, res) {
  try {
    const { id } = req.params;
    const reportRes = await pool.query('SELECT * FROM reports WHERE id=$1', [id]);
    if (!reportRes.rows.length) return res.status(404).json({ message: 'Report not found' });
    const report = reportRes.rows[0];
    if (!canAccessReport(req.user, report)) return res.status(403).json({ message: 'You are not allowed to access this report' });

    const result = await pool.query(
      `SELECT * FROM report_messages WHERE report_id=$1 ORDER BY created_at ASC`,
      [id]
    );

    const sanitized = result.rows.map(m => {
      const isMe = String(m.sender_user_id) === String(req.user.id);
      let senderLabel;
      if (isMe) {
        senderLabel = 'You';
      } else if (m.sender_user_id === report.reporter_id) {
        senderLabel = report.is_anonymous ? 'Anonymous Reporter' : 'Reporter';
      } else {
        senderLabel = 'Officer / Handler';
      }
      const { sender_user_id, ...safeMessage } = m;
      return {
        ...safeMessage,
        is_me: isMe,
        sender_name: senderLabel,
      };
    });

    res.json(sanitized);
  } catch (err) {
    console.error('getMessages error:', err);
    res.status(500).json({ message: 'Failed to fetch messages' });
  }
}

async function breakGlass(req, res) {
  try {
    const { id } = req.params;
    const { reason } = req.body;
    if (typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ message: 'Reason for disclosure is required' });
    }

    const reportRes = await pool.query('SELECT * FROM reports WHERE id=$1', [id]);
    if (!reportRes.rows.length) {
      return res.status(404).json({ message: 'Report not found' });
    }
    const report = reportRes.rows[0];
    if (!report.is_anonymous) {
      return res.status(409).json({ message: 'Break-glass disclosure only applies to anonymous reports' });
    }
    if (report.is_unmasked) {
      return res.status(409).json({ message: 'This report has already been disclosed' });
    }

    const caseData = await getCaseForReport(report);
    await privacyClient.discloseReport(id, req.user.id, reason.trim());

    // Fetch Admin details from identity-service
    const adminUser = await getUserById(req.user.id);
    const adminName = adminUser?.name || 'Platform Admin';

    // Fetch real Reporter identity from identity-service
    const reporterUser = await getUserById(report.reporter_id);

    const targetDesc = report.type === 'external'
      ? `Station ID ${report.station_id || 'N/A'}`
      : `Organisation ID ${report.org_id || 'N/A'}`;

    const auditDetailText = `Reason: ${reason.trim()}. Escalated to ${targetDesc}.`;

    // Insert into audit_log
    const auditRes = await pool.query(
      `INSERT INTO audit_log (report_id, actor_user_id, action, details)
       VALUES ($1, $2, 'break_glass_disclosure', $3)
       RETURNING *`,
      [id, req.user.id, JSON.stringify({ reason: reason.trim(), summary: auditDetailText })]
    );
    const auditEntry = auditRes.rows[0];
    await caseManagementClient.recordEvent(id, {
      actorId: req.user.id,
      action: 'break_glass_disclosure',
      details: { reason: reason.trim(), summary: auditDetailText },
    });

    const disclosure = {
      report_id: report.id,
      authorization: {
        admin_id: req.user.id,
        admin_name: adminName,
        reason: reason.trim(),
        timestamp: auditEntry.created_at,
      },
      context: {
        title: report.title || 'Untitled',
        description: report.description,
        type: report.type,
        target: targetDesc,
        filed_as: report.is_anonymous ? 'Anonymous' : 'Identified',
        tracking_token: report.tracking_token || 'N/A',
        originally_submitted: report.created_at,
        current_status: caseData.status,
      },
      unsealed_identity: {
        reporter_id: report.reporter_id,
        role: reporterUser?.role || 'citizen',
        name: reporterUser?.name || `[User #${report.reporter_id}]`,
        email: reporterUser?.email || `[User #${report.reporter_id} email]`,
        phone_number: reporterUser?.phone_number || null,
      },
      audit_entry: {
        id: auditEntry.id,
        actor_id: auditEntry.actor_user_id,
        action: auditEntry.action,
        target_id: report.id,
        details: auditDetailText,
        created_at: auditEntry.created_at,
      }
    };

    // Update the report to mark it as unmasked
    await pool.query(
      `UPDATE reports SET is_unmasked = true, break_glass_reason = $1, break_glass_by = $2, break_glass_at = $3 WHERE id = $4`,
      [reason.trim(), adminName, auditEntry.created_at, id]
    );

    // Fetch target handler's contact email
    let targetContactEmail = null;
    if (report.type === 'internal' && report.org_id) {
      const org = await getOrgDetails(report.org_id);
      targetContactEmail = org?.contact_email;
    } else if (report.type === 'external' && report.station_id) {
      const stn = await getStationDetails(report.station_id);
      targetContactEmail = stn?.contact_email;
    }

    res.json({
      report: { ...report, status: caseData.status, is_unmasked: true },
      disclosure,
      access: 'granted',
    });

    // Asynchronously dispatch emergency audit notification via Communication Service (fail-open)
    (async () => {
      try {
        await communicationClient.notifyBreakGlass({
          report,
          adminUser,
          reporterUser,
          reason: reason.trim(),
          targetDesc,
          targetContactEmail,
        });
      } catch (commsErr) {
        console.warn('[fail-open] Communication dispatch failed on breakGlass:', commsErr.message);
      }
    })();
  } catch (err) {
    console.error('breakGlass error:', err);
    res.status(500).json({ message: 'Failed to access report' });
  }
}

async function getAuditLogs(req, res) {
  try {
    const result = await pool.query('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 500');
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Failed to fetch audit logs' });
  }
}

async function addEvidence(req, res) {
  try {
    const { id } = req.params;
    const { fileName, mediaType, contentBase64 } = req.body;
    const reportResult = await pool.query('SELECT * FROM reports WHERE id=$1', [id]);
    if (!reportResult.rows.length) return res.status(404).json({ message: 'Report not found' });
    if (!canAccessReport(req.user, reportResult.rows[0])) {
      return res.status(403).json({ message: 'You are not allowed to access this report' });
    }
    await getCaseForReport(reportResult.rows[0]);
    if (
      typeof fileName !== 'string' || !fileName.trim() || fileName.length > 255 ||
      typeof mediaType !== 'string' ||
      !['application/pdf', 'text/plain', 'image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(mediaType) ||
      typeof contentBase64 !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(contentBase64)
    ) {
      return res.status(400).json({ message: 'fileName, mediaType and valid base64 content are required' });
    }

    const content = Buffer.from(contentBase64, 'base64');
    if (!content.length || content.length > 2 * 1024 * 1024) {
      return res.status(413).json({ message: 'Evidence must be between 1 byte and 2 MiB' });
    }
    const saved = await caseManagementClient.addEvidence(id, {
      fileName: fileName.trim(),
      mediaType,
      contentBase64,
      uploadedBy: req.user.id,
    });
    void communicationClient.notifyEvidenceAdded({
      report: reportResult.rows[0],
      evidence: saved,
    });
    res.status(201).json(saved);
  } catch (error) {
    console.error('Could not notarize evidence:', error);
    res.status(error.status || 500).json({ message: error.message || 'Could not save evidence' });
  }
}

async function getEvidence(req, res) {
  try {
    const reportResult = await pool.query('SELECT * FROM reports WHERE id=$1', [req.params.id]);
    if (!reportResult.rows.length) return res.status(404).json({ message: 'Report not found' });
    if (!canAccessReport(req.user, reportResult.rows[0])) {
      return res.status(403).json({ message: 'You are not allowed to access this report' });
    }
    await getCaseForReport(reportResult.rows[0]);
    const [caseEvidence, legacyEvidence] = await Promise.all([
      caseManagementClient.getEvidence(req.params.id),
      getLegacyEvidence(req.params.id),
    ]);
    res.json([...caseEvidence, ...legacyEvidence].sort(
      (a, b) => new Date(a.created_at) - new Date(b.created_at)
    ));
  } catch (error) {
    console.error('Could not fetch evidence list:', error);
    res.status(error.status || 500).json({ message: error.message || 'Could not fetch evidence' });
  }
}

async function getEvidenceContent(req, res) {
  try {
    const reportResult = await pool.query('SELECT * FROM reports WHERE id=$1', [req.params.id]);
    if (!reportResult.rows.length) return res.status(404).json({ message: 'Report not found' });
    if (!canAccessReport(req.user, reportResult.rows[0])) {
      return res.status(403).json({ message: 'You are not allowed to access this report' });
    }
    await getCaseForReport(reportResult.rows[0]);
    const legacyId = /^legacy-(\d+)$/.exec(req.params.evidenceId);
    if (legacyId) {
      const result = await pool.query(
        `SELECT file_name, media_type, content_base64, sha256
         FROM report_evidence WHERE id=$1 AND report_id=$2`,
        [legacyId[1], req.params.id]
      );
      if (!result.rows.length) return res.status(404).json({ message: 'Evidence not found' });
      return res.json(result.rows[0]);
    }
    res.json(await caseManagementClient.getEvidenceContent(req.params.id, req.params.evidenceId));
  } catch (error) {
    console.error('Could not fetch evidence content:', error);
    res.status(error.status || 500).json({ message: error.message || 'Could not fetch evidence content' });
  }
}

async function verifyAuditChain(_req, res) {
  try {
    const result = await pool.query(
      `SELECT id, previous_hash, entry_hash,
        encode(digest(concat_ws('|', previous_hash, id, COALESCE(report_id::text, ''),
          actor_user_id, action, details::text, created_at::text), 'sha256'), 'hex') AS expected_hash
       FROM audit_log ORDER BY id ASC`
    );
    let previousHash = '';
    for (const entry of result.rows) {
      if (!entry.entry_hash || entry.previous_hash !== previousHash || entry.entry_hash !== entry.expected_hash) {
        return res.json({ valid: false, checked: result.rows.length, brokenAt: entry.id });
      }
      previousHash = entry.entry_hash;
    }
    res.json({ valid: true, checked: result.rows.length });
  } catch (error) {
    console.error('Could not verify audit chain:', error);
    res.status(500).json({ message: 'Could not verify audit chain' });
  }
}

module.exports = {
  createReport,
  getMyReports,
  getAssignedReports,
  updateReportStatus,
  setReportPriority,
  assignReport,
  getCaseTimeline,
  sendMessage,
  getMessages,
  breakGlass,
  getAuditLogs,
  addEvidence,
  getEvidence,
  getEvidenceContent,
  verifyAuditChain,
};

const express = require('express');
const router = express.Router();
const {
  createReport, getMyReports, getAssignedReports,
  updateReportStatus, sendMessage, getMessages,
  breakGlass, getAuditLogs, addEvidence, getEvidence, getEvidenceContent, verifyAuditChain,
  assignReport, getCaseTimeline, setReportPriority,
} = require('../controllers/reports.controller');
const { protect, requireRole } = require('../middleware/auth.middleware');

router.post('/', protect, requireRole('citizen'), createReport);
router.get('/mine', protect, getMyReports);
router.get('/assigned', protect, requireRole('organisation', 'police', 'platform_admin'), getAssignedReports);
router.patch('/:id/status', protect, updateReportStatus);
router.patch('/:id/priority', protect, requireRole('organisation', 'police'), setReportPriority);
router.patch('/:id/assignment', protect, assignReport);
router.get('/:id/timeline', protect, getCaseTimeline);
router.post('/:id/messages', protect, sendMessage);
router.get('/:id/messages', protect, getMessages);
router.post('/:id/break-glass', protect, requireRole('platform_admin'), breakGlass);
router.get('/admin/audit-logs', protect, requireRole('platform_admin'), getAuditLogs);
router.get('/admin/audit-logs/verify', protect, requireRole('platform_admin'), verifyAuditChain);
router.post('/:id/evidence', protect, addEvidence);
router.get('/:id/evidence', protect, getEvidence);
router.get('/:id/evidence/:evidenceId', protect, getEvidenceContent);

module.exports = router;

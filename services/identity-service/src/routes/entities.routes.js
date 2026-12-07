const express = require('express');
const router = express.Router();
const { protect, requireRole } = require('../middleware/auth.middleware');
const {
  getApprovedOrgs, requestOrg,
  getApprovedStations, requestStation,
  getAllOrgs, updateOrgStatus,
  getAllStations, updateStationStatus,
  getGovernanceAudit,
} = require('../controllers/entities.controller');
const { getMyHandlers } = require('../controllers/internal.controller');

// Public routes
router.get('/organisations', getApprovedOrgs);
router.post('/organisations/request', requestOrg);
router.get('/police-stations', getApprovedStations);
router.post('/police-stations/request', requestStation);
router.get('/handlers', protect, requireRole('organisation', 'police', 'platform_admin'), getMyHandlers);

// Admin only
router.get('/admin/audit-logs', protect, requireRole('platform_admin'), getGovernanceAudit);
router.get('/admin/organisations', protect, requireRole('platform_admin'), getAllOrgs);
router.patch('/admin/organisations/:id', protect, requireRole('platform_admin'), updateOrgStatus);
router.get('/admin/police-stations', protect, requireRole('platform_admin'), getAllStations);
router.patch('/admin/police-stations/:id', protect, requireRole('platform_admin'), updateStationStatus);

module.exports = router;

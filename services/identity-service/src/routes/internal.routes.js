const express = require('express');
const router = express.Router();
const {
  getOrgStatus, getStationStatus, getUserById, getHandlers,
} = require('../controllers/internal.controller');
const { protect, requireRole } = require('../middleware/auth.middleware');

router.get('/handlers', getHandlers);
router.get('/organisations/:id/status', getOrgStatus);
router.get('/stations/:id/status', getStationStatus);
router.get('/users/:id', getUserById);

module.exports = router;

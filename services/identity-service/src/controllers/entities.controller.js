const pool = require('../config/db');
const communicationClient = require('../clients/communicationClient');

async function getApprovedOrgs(req, res) {
  try {
    const r = await pool.query(`SELECT id, name, contact_email FROM organisations WHERE status = 'approved' ORDER BY name`);
    res.json(r.rows);
  } catch (e) { console.error(e); res.status(500).json({ message: 'Server error' }); }
}

async function requestOrg(req, res) {
  const { name, contact_email, contact_phone } = req.body;
  if (!name) return res.status(400).json({ message: 'name is required' });
  try {
    const r = await pool.query(
      `INSERT INTO organisations (name, contact_email, contact_phone, status) VALUES ($1,$2,$3,'pending') RETURNING *`,
      [name, contact_email || null, contact_phone || null]
    );
    void communicationClient.notifyPlatformAdmins({
      title: 'New organisation registration request',
      message: `${r.rows[0].name} submitted a registration request.`,
      link: '/dashboard',
    });
    res.status(201).json(r.rows[0]);
  } catch (e) { console.error(e); res.status(500).json({ message: 'Server error' }); }
}

async function getApprovedStations(req, res) {
  try {
    const r = await pool.query(`SELECT id, name, lat, lng FROM police_stations WHERE status = 'approved' ORDER BY name`);
    res.json(r.rows);
  } catch (e) { console.error(e); res.status(500).json({ message: 'Server error' }); }
}

async function requestStation(req, res) {
  const { name, contact_email, contact_phone, lat, lng } = req.body;
  if (!name) return res.status(400).json({ message: 'name is required' });
  if ((lat === undefined) !== (lng === undefined)) {
    return res.status(400).json({ message: 'lat and lng must be provided together' });
  }
  if (lat !== undefined && (
    !Number.isFinite(Number(lat)) || Number(lat) < -90 || Number(lat) > 90 ||
    !Number.isFinite(Number(lng)) || Number(lng) < -180 || Number(lng) > 180
  )) {
    return res.status(400).json({ message: 'Invalid latitude or longitude' });
  }
  try {
    const r = await pool.query(
      `INSERT INTO police_stations (name, contact_email, contact_phone, lat, lng, status)
       VALUES ($1,$2,$3,$4,$5,'pending') RETURNING *`,
      [name, contact_email || null, contact_phone || null, lat ?? null, lng ?? null]
    );
    void communicationClient.notifyPlatformAdmins({
      title: 'New police station registration request',
      message: `${r.rows[0].name} submitted a registration request.`,
      link: '/dashboard',
    });
    res.status(201).json(r.rows[0]);
  } catch (e) { console.error(e); res.status(500).json({ message: 'Server error' }); }
}

async function getAllOrgs(req, res) {
  try {
    const r = await pool.query(`SELECT * FROM organisations ORDER BY status, name`);
    res.json(r.rows);
  } catch (e) { console.error(e); res.status(500).json({ message: 'Server error' }); }
}

async function updateOrgStatus(req, res) {
  const { id } = req.params;
  const { status } = req.body;
  if (!['approved', 'rejected', 'pending'].includes(status))
    return res.status(400).json({ message: 'Invalid status' });
  try {
    let query, params;
    if (status === 'approved') {
      query = `UPDATE organisations SET status='approved', approved_at=NOW(), approved_by_user_id=$1 WHERE id=$2 RETURNING *`;
      params = [req.user.id, id];
    } else {
      query = `UPDATE organisations SET status=$1 WHERE id=$2 RETURNING *`;
      params = [status, id];
    }
    const r = await pool.query(query, params);
    if (!r.rows.length) return res.status(404).json({ message: 'Organisation not found' });
    await pool.query(
      `INSERT INTO governance_audit (actor_user_id, action, target_type, target_id, details)
       VALUES ($1, 'tenant_status_changed', 'organisation', $2, $3)`,
      [req.user.id, id, JSON.stringify({ status })]
    );
    if (status === 'approved' || status === 'rejected') {
      void communicationClient.notifyTenantDecision({
        tenantType: 'organisation',
        tenant: r.rows[0],
        status,
      });
    }
    res.json(r.rows[0]);
  } catch (e) { console.error(e); res.status(500).json({ message: 'Server error' }); }
}

async function getAllStations(req, res) {
  try {
    const r = await pool.query(`SELECT * FROM police_stations ORDER BY status, name`);
    res.json(r.rows);
  } catch (e) { console.error(e); res.status(500).json({ message: 'Server error' }); }
}

async function updateStationStatus(req, res) {
  const { id } = req.params;
  const { status } = req.body;
  if (!['approved', 'rejected', 'pending'].includes(status))
    return res.status(400).json({ message: 'Invalid status' });
  try {
    let query, params;
    if (status === 'approved') {
      query = `UPDATE police_stations SET status='approved', approved_at=NOW(), approved_by_user_id=$1 WHERE id=$2 RETURNING *`;
      params = [req.user.id, id];
    } else {
      query = `UPDATE police_stations SET status=$1 WHERE id=$2 RETURNING *`;
      params = [status, id];
    }
    const r = await pool.query(query, params);
    if (!r.rows.length) return res.status(404).json({ message: 'Police station not found' });
    await pool.query(
      `INSERT INTO governance_audit (actor_user_id, action, target_type, target_id, details)
       VALUES ($1, 'tenant_status_changed', 'police_station', $2, $3)`,
      [req.user.id, id, JSON.stringify({ status })]
    );
    if (status === 'approved' || status === 'rejected') {
      void communicationClient.notifyTenantDecision({
        tenantType: 'police_station',
        tenant: r.rows[0],
        status,
      });
    }
    res.json(r.rows[0]);
  } catch (e) { console.error(e); res.status(500).json({ message: 'Server error' }); }
}

async function getGovernanceAudit(req, res) {
  try {
    const r = await pool.query(
      `SELECT id, actor_user_id, action, target_type, target_id, details, previous_hash, entry_hash, created_at
       FROM governance_audit ORDER BY id DESC LIMIT 500`
    );
    res.json(r.rows);
  } catch (e) { console.error(e); res.status(500).json({ message: 'Could not fetch governance audit' }); }
}

module.exports = {
  getApprovedOrgs,
  requestOrg,
  getApprovedStations,
  requestStation,
  getAllOrgs,
  updateOrgStatus,
  getAllStations,
  updateStationStatus,
  getGovernanceAudit,
};

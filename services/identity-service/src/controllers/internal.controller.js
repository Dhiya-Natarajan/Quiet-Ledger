const pool = require('../config/db');

async function getOrgStatus(req, res) {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'SELECT id, name, status, contact_email, contact_phone FROM organisations WHERE id = $1',
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Organisation not found' });
    }
    const org = result.rows[0];
    res.json({
      id: Number(org.id),
      name: org.name,
      status: org.status,
      contact_email: org.contact_email,
      contact_phone: org.contact_phone,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch organisation status' });
  }
}

async function getStationStatus(req, res) {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'SELECT id, name, status, lat, lng, contact_email, contact_phone FROM police_stations WHERE id = $1',
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Police station not found' });
    }
    const station = result.rows[0];
    res.json({
      id: Number(station.id),
      name: station.name,
      status: station.status,
      lat: station.lat,
      lng: station.lng,
      contact_email: station.contact_email,
      contact_phone: station.contact_phone,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch station status' });
  }
}

async function getUserById(req, res) {
  try {
    const { id } = req.params;
    const result = await pool.query('SELECT id, name, email, role, phone_number FROM users WHERE id = $1', [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch user' });
  }
}

async function fetchHandlers(role, tenantId) {
  const tenantColumn = role === 'organisation' ? 'org_id' : 'station_id';
  return pool.query(
    `SELECT id, name, role FROM users WHERE role = $1 AND ${tenantColumn} = $2 ORDER BY name`,
    [role, tenantId]
  );
}

async function getHandlers(req, res) {
  const { role, tenantId } = req.query;
  if (!['organisation', 'police'].includes(role) || !tenantId) {
    return res.status(400).json({ error: 'A handler role and tenantId are required' });
  }
  try {
    const result = await fetchHandlers(role, tenantId);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch tenant handlers' });
  }
}

async function getMyHandlers(req, res) {
  const { role } = req.query;
  const requestedTenantId = req.query.tenantId;
  if (!['organisation', 'police'].includes(role)) {
    return res.status(400).json({ error: 'A handler role is required' });
  }

  const tenantId = req.user.role === 'platform_admin'
    ? requestedTenantId
    : role === 'organisation'
      ? req.user.org_id || req.user.orgId
      : req.user.station_id || req.user.stationId;
  if (!tenantId || (req.user.role !== 'platform_admin' && req.user.role !== role)) {
    return res.status(403).json({ error: 'You are not allowed to list handlers for this tenant' });
  }

  try {
    const result = await fetchHandlers(role, tenantId);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch tenant handlers' });
  }
}

module.exports = { getOrgStatus, getStationStatus, getUserById, getHandlers, getMyHandlers };

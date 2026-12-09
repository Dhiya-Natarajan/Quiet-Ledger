require('dotenv').config();
const express = require('express');
const axios = require('axios');
const { Pool } = require('pg');
const { requireService } = require('./auth');
const { findNearestStation } = require('./geo');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const port = Number(process.env.PORT || 4005);
const identityUrl = process.env.IDENTITY_SERVICE_URL || 'http://localhost:4001';

app.use(express.json({ limit: '1mb' }));
app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ service: 'routing-service', status: 'healthy' });
  } catch (error) {
    console.error('Routing health check failed:', error);
    res.status(503).json({ service: 'routing-service', status: 'unhealthy' });
  }
});

app.use('/internal', requireService);

app.post('/internal/resolve', async (req, res) => {
  const { type, orgId, stationId, lat, lng } = req.body;
  try {
    if (type === 'internal') {
      if (!orgId) return res.status(400).json({ error: 'orgId is required for internal reports' });
      const serviceToken = process.env.SERVICE_TOKEN;
      if (!serviceToken) throw new Error('SERVICE_TOKEN is not configured');
      const { data: organisation } = await axios.get(
        `${identityUrl}/internal/organisations/${encodeURIComponent(orgId)}/status`,
        { timeout: 3000, headers: { 'X-Service-Token': serviceToken } }
      );
      if (organisation.status !== 'approved') {
        return res.status(422).json({ error: 'Organisation is not approved to receive reports' });
      }
      return res.json({
        type,
        orgId: Number(organisation.id),
        stationId: null,
        queue: `org-${organisation.id}`,
        routing: 'tenant',
      });
    }

    if (type !== 'external') return res.status(400).json({ error: 'type must be external or internal' });
    if (stationId) {
      const serviceToken = process.env.SERVICE_TOKEN;
      if (!serviceToken) throw new Error('SERVICE_TOKEN is not configured');
      const { data: station } = await axios.get(
        `${identityUrl}/internal/stations/${encodeURIComponent(stationId)}/status`,
        { timeout: 3000, headers: { 'X-Service-Token': serviceToken } }
      );
      if (station.status !== 'approved') {
        return res.status(422).json({ error: 'Police station is not approved to receive reports' });
      }
      return res.json({
        type,
        orgId: null,
        stationId: Number(station.id),
        queue: `station-${station.id}`,
        routing: 'selected_station',
      });
    }

    const latitude = Number(lat);
    const longitude = Number(lng);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      return res.status(400).json({ error: 'Valid coordinates or an approved stationId are required' });
    }
    const { data: stations } = await axios.get(`${identityUrl}/police-stations`, { timeout: 3000 });
    const nearest = findNearestStation(stations, latitude, longitude);
    if (!nearest) return res.status(422).json({ error: 'No approved station has usable coordinates' });

    res.json({
      type,
      orgId: null,
      stationId: Number(nearest.id),
      queue: `station-${nearest.id}`,
      routing: 'nearest_station',
      distanceKm: Number(nearest.distanceKm.toFixed(2)),
    });
  } catch (error) {
    if (error.response) {
      return res.status(error.response.status).json({ error: error.response.data?.error || 'Routing lookup failed' });
    }
    console.error('Could not resolve report route:', error);
    res.status(503).json({ error: 'Identity service is unavailable for routing' });
  }
});

app.post('/internal/assignments', async (req, res) => {
  const { reportId, type, orgId, stationId, routing, distanceKm } = req.body;
  if (!reportId || !type || !routing) {
    return res.status(400).json({ error: 'reportId, type and routing are required' });
  }
  try {
    const result = await pool.query(
      `INSERT INTO route_assignments (report_id, type, org_id, station_id, routing, distance_km)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING report_id, type, org_id, station_id, routing, distance_km, created_at`,
      [reportId, type, orgId || null, stationId || null, routing, distanceKm || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Could not save route assignment:', error);
    res.status(500).json({ error: 'Could not save route assignment' });
  }
});

async function start() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS route_assignments (
      report_id BIGINT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('external', 'internal')),
      org_id BIGINT,
      station_id BIGINT,
      routing TEXT NOT NULL,
      distance_km NUMERIC(10, 2),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK ((type = 'internal' AND org_id IS NOT NULL AND station_id IS NULL) OR
             (type = 'external' AND station_id IS NOT NULL AND org_id IS NULL))
    )
  `);
  app.listen(port, () => console.log(`routing-service running on port ${port}`));
}

start().catch((error) => {
  console.error('Failed to start routing-service:', error);
  process.exit(1);
});

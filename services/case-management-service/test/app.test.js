const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

test('case creation requires service auth and commits case plus timeline atomically', async (t) => {
  const originalToken = process.env.SERVICE_TOKEN;
  process.env.SERVICE_TOKEN = 'test-service-token';
  const calls = [];
  const caseRow = {
    report_id: 7,
    reporter_id: 4,
    type: 'external',
    station_id: 2,
    org_id: null,
    status: 'assigned',
    severity: null,
    sla_due_at: null,
    assigned_handler_id: null,
  };
  const pool = {
    async query() {
      return { rows: [] };
    },
    async connect() {
      return {
        async query(sql) {
          calls.push(sql.trim());
          if (sql.includes('INSERT INTO cases')) return { rows: [caseRow] };
          if (sql.includes('INSERT INTO case_timeline')) {
            return { rows: [{ id: 1, report_id: 7, action: 'case_assigned' }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const server = createApp({ pool }).listen(0);
  t.after(() => {
    server.close();
    if (originalToken === undefined) delete process.env.SERVICE_TOKEN;
    else process.env.SERVICE_TOKEN = originalToken;
  });
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const unauthorized = await fetch(`${baseUrl}/internal/cases`, { method: 'POST' });
  assert.equal(unauthorized.status, 401);

  const response = await fetch(`${baseUrl}/internal/cases`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Service-Token': 'test-service-token',
    },
    body: JSON.stringify({
      reportId: 7,
      reporterId: 4,
      type: 'external',
      stationId: 2,
      initialStatus: 'assigned',
    }),
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).report_id, 7);
  const insertCall = calls.find((sql) => sql.includes('INSERT INTO cases'));
  assert.ok(insertCall);
  assert.ok(calls.includes('BEGIN'));
  assert.ok(calls.includes('COMMIT'));
  assert.equal(calls.some((sql) => sql.includes('INSERT INTO case_timeline')), true);
});

test('setting case priority starts the SLA and appends a timeline event', async (t) => {
  const originalToken = process.env.SERVICE_TOKEN;
  process.env.SERVICE_TOKEN = 'test-service-token';
  const sqlCalls = [];
  const currentCase = {
    report_id: 7,
    status: 'assigned',
    severity: null,
    sla_due_at: null,
  };
  const updatedCase = {
    ...currentCase,
    severity: 'high',
    sla_due_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
  };
  const pool = {
    async query() {
      return { rows: [] };
    },
    async connect() {
      return {
        async query(sql) {
          sqlCalls.push(sql.trim());
          if (sql.includes('SELECT * FROM cases')) return { rows: [currentCase] };
          if (sql.includes('UPDATE cases SET severity')) return { rows: [updatedCase] };
          if (sql.includes('INSERT INTO case_timeline')) {
            return { rows: [{ id: 2, report_id: 7, action: 'priority_set' }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const server = createApp({ pool }).listen(0);
  t.after(() => {
    server.close();
    if (originalToken === undefined) delete process.env.SERVICE_TOKEN;
    else process.env.SERVICE_TOKEN = originalToken;
  });
  await new Promise((resolve) => server.once('listening', resolve));
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/internal/cases/7/priority`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Service-Token': 'test-service-token',
      },
      body: JSON.stringify({ severity: 'high', actorId: 12 }),
    }
  );

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.severity, 'high');
  assert.ok(body.sla_due_at);
  assert.equal(sqlCalls.some((sql) => sql.includes('UPDATE cases SET severity')), true);
  assert.equal(sqlCalls.some((sql) => sql.includes('INSERT INTO case_timeline')), true);
});

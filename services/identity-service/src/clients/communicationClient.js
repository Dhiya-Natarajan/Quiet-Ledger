const COMMUNICATION_URL = process.env.COMMUNICATION_SERVICE_URL || 'http://localhost:4003';

async function post(path, payload) {
  const serviceToken = process.env.SERVICE_TOKEN;
  if (!serviceToken) {
    console.error(`[identity-service] SERVICE_TOKEN is required to send ${path}`);
    return;
  }

  try {
    const response = await fetch(`${COMMUNICATION_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Service-Token': serviceToken,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Communication service returned ${response.status}: ${body}`);
    }
  } catch (error) {
    console.warn(`[identity-service] Could not dispatch ${path}:`, error.message);
  }
}

function notifyPlatformAdmins({ title, message, link = '/dashboard' }) {
  return post('/notifications', {
    userId: 'platform-admins',
    type: 'TENANT_REGISTRATION',
    title,
    message,
    link,
  });
}

async function notifyTenantDecision({ tenantType, tenant, status }) {
  const label = tenantType === 'organisation' ? 'Organisation' : 'Police station';
  const queueId = tenantType === 'organisation' ? `org-${tenant.id}` : `station-${tenant.id}`;
  const decision = status === 'approved' ? 'approved' : 'rejected';

  await Promise.all([
    post('/notifications', {
      userId: queueId,
      type: 'TENANT_REGISTRATION',
      title: `${label} registration ${decision}`,
      message: `The registration request for ${tenant.name} was ${decision}.`,
      link: '/dashboard',
    }),
    tenant.contact_email
      ? post('/messages/email', {
        to: tenant.contact_email,
        subject: `[QuietLedger] ${label} registration ${decision}`,
        body: `The registration request for ${tenant.name} was ${decision}.\n\n${
          status === 'approved'
            ? 'You can now register a handler account for this tenant at http://localhost:5173/register.'
            : 'If you believe this decision was made in error, please contact the QuietLedger platform administrator.'
        }`,
      })
      : Promise.resolve(),
  ]);
}

module.exports = { notifyPlatformAdmins, notifyTenantDecision };

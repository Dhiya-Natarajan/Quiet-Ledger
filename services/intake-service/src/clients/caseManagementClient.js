const axios = require('axios');

const CASE_URL = process.env.CASE_MANAGEMENT_SERVICE_URL || 'http://localhost:4006';

function headers() {
  const token = process.env.SERVICE_TOKEN;
  if (!token) throw new Error('SERVICE_TOKEN is required for case-management-service calls');
  return { 'X-Service-Token': token };
}

async function request(method, path, data) {
  try {
    const response = await axios({
      method,
      url: `${CASE_URL}${path}`,
      data,
      headers: headers(),
      timeout: 5000,
    });
    return response.data;
  } catch (error) {
    const serviceError = new Error(error.response?.data?.error || 'Case Management service is unavailable');
    serviceError.status = error.response?.status || 503;
    throw serviceError;
  }
}

module.exports = {
  createCase: (data) => request('post', '/internal/cases', data),
  getCase: (reportId) =>
    request('get', `/internal/cases/${encodeURIComponent(reportId)}`),
  updateStatus: (reportId, status, actorId) =>
    request('patch', `/internal/cases/${encodeURIComponent(reportId)}/status`, { status, actorId }),
  setPriority: (reportId, severity, actorId) =>
    request('patch', `/internal/cases/${encodeURIComponent(reportId)}/priority`, { severity, actorId }),
  assignHandler: (reportId, data) =>
    request('patch', `/internal/cases/${encodeURIComponent(reportId)}/assignment`, data),
  recordEvent: (reportId, data) =>
    request('post', `/internal/cases/${encodeURIComponent(reportId)}/events`, data),
  getTimeline: (reportId) =>
    request('get', `/internal/cases/${encodeURIComponent(reportId)}/timeline`),
  addEvidence: (reportId, data) =>
    request('post', `/internal/cases/${encodeURIComponent(reportId)}/evidence`, data),
  getEvidence: (reportId) =>
    request('get', `/internal/cases/${encodeURIComponent(reportId)}/evidence`),
  getEvidenceContent: (reportId, evidenceId) =>
    request('get', `/internal/cases/${encodeURIComponent(reportId)}/evidence/${encodeURIComponent(evidenceId)}`),
};

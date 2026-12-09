import axios from 'axios';

const INTAKE_URL = import.meta.env.VITE_INTAKE_SERVICE_URL || 'http://localhost:4002';

function authHeaders(token) {
  return { headers: { Authorization: `Bearer ${token}` } };
}

export async function createReport(token, data) {
  const res = await axios.post(`${INTAKE_URL}/reports`, data, authHeaders(token));
  return res.data;
}

export async function fetchMyReports(token) {
  const res = await axios.get(`${INTAKE_URL}/reports/mine`, authHeaders(token));
  return res.data;
}

export async function fetchAssignedReports(token) {
  const res = await axios.get(`${INTAKE_URL}/reports/assigned`, authHeaders(token));
  return res.data;
}

export async function updateReportStatus(token, reportId, status) {
  const res = await axios.patch(`${INTAKE_URL}/reports/${reportId}/status`, { status }, authHeaders(token));
  return res.data;
}

export async function setReportPriority(token, reportId, severity) {
  const res = await axios.patch(
    `${INTAKE_URL}/reports/${reportId}/priority`,
    { severity },
    authHeaders(token)
  );
  return res.data;
}

export async function assignReport(token, reportId, handlerId) {
  const res = await axios.patch(
    `${INTAKE_URL}/reports/${reportId}/assignment`,
    { handlerId },
    authHeaders(token)
  );
  return res.data;
}

export async function fetchCaseTimeline(token, reportId) {
  const res = await axios.get(`${INTAKE_URL}/reports/${reportId}/timeline`, authHeaders(token));
  return res.data;
}

export async function fetchReportEvidence(token, reportId) {
  const res = await axios.get(`${INTAKE_URL}/reports/${reportId}/evidence`, authHeaders(token));
  return res.data;
}

export async function uploadReportEvidence(token, reportId, data) {
  const res = await axios.post(`${INTAKE_URL}/reports/${reportId}/evidence`, data, authHeaders(token));
  return res.data;
}

export async function fetchEvidenceContent(token, reportId, evidenceId) {
  const res = await axios.get(
    `${INTAKE_URL}/reports/${reportId}/evidence/${evidenceId}`,
    authHeaders(token)
  );
  return res.data;
}

export async function sendMessage(token, reportId, body) {
  const res = await axios.post(`${INTAKE_URL}/reports/${reportId}/messages`, { body }, authHeaders(token));
  return res.data;
}

export async function fetchMessages(token, reportId) {
  const res = await axios.get(`${INTAKE_URL}/reports/${reportId}/messages`, authHeaders(token));
  return res.data;
}

export async function breakGlass(token, reportId, reason) {
  const res = await axios.post(`${INTAKE_URL}/reports/${reportId}/break-glass`, { reason }, authHeaders(token));
  return res.data;
}

export async function fetchAuditLogs(token) {
  const res = await axios.get(`${INTAKE_URL}/reports/admin/audit-logs`, authHeaders(token));
  return res.data;
}

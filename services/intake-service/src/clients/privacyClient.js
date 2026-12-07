const axios = require('axios');

const PRIVACY_URL = process.env.PRIVACY_SERVICE_URL || 'http://localhost:4004';

function serviceHeaders() {
  const token = process.env.SERVICE_TOKEN;
  if (!token) throw new Error('SERVICE_TOKEN is required for privacy-service calls');
  return { 'X-Service-Token': token };
}

async function callPrivacy(path, method, data) {
  try {
    const response = await axios({
      method,
      url: `${PRIVACY_URL}${path}`,
      data,
      headers: serviceHeaders(),
      timeout: 5000,
    });
    return response.data;
  } catch (error) {
    const serviceError = new Error(error.response?.data?.error || 'Privacy service is unavailable');
    serviceError.status = error.response?.status || 503;
    throw serviceError;
  }
}

module.exports = {
  sanitize: (description) => callPrivacy('/internal/sanitize', 'post', { description }),
  registerReport: (reportId, reporterId, isAnonymous) =>
    callPrivacy('/internal/reports', 'post', { reportId, reporterId, isAnonymous }),
  discloseReport: (reportId, adminId, reason) =>
    callPrivacy(`/internal/reports/${encodeURIComponent(reportId)}/disclosures`, 'post', { adminId, reason }),
  checkRateLimit: (key, limit = 5, windowSeconds = 60) =>
    callPrivacy(`/internal/rate-limit/${encodeURIComponent(key)}`, 'post', { limit, windowSeconds }),
};

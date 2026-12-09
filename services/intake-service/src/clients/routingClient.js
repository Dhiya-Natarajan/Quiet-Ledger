const axios = require('axios');

const ROUTING_URL = process.env.ROUTING_SERVICE_URL || 'http://localhost:4005';

function serviceHeaders() {
  const token = process.env.SERVICE_TOKEN;
  if (!token) throw new Error('SERVICE_TOKEN is required for routing-service calls');
  return { 'X-Service-Token': token };
}

async function callRouting(path, data) {
  try {
    const response = await axios.post(`${ROUTING_URL}${path}`, data, {
      headers: serviceHeaders(),
      timeout: 5000,
    });
    return response.data;
  } catch (error) {
    const serviceError = new Error(error.response?.data?.error || 'Routing service is unavailable');
    serviceError.status = error.response?.status || 503;
    throw serviceError;
  }
}

module.exports = {
  resolve: (route) => callRouting('/internal/resolve', route),
  recordAssignment: (assignment) => callRouting('/internal/assignments', assignment),
};

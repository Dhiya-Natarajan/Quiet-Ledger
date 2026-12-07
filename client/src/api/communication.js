import axios from 'axios';

const COMMUNICATION_URL = import.meta.env.VITE_COMMUNICATION_SERVICE_URL || 'http://localhost:4003';

function authHeaders(token) {
  return token ? { headers: { Authorization: `Bearer ${token}` } } : {};
}

export async function fetchMyNotifications(token, userId) {
  const res = await axios.get(
    `${COMMUNICATION_URL}/notifications?userId=${encodeURIComponent(userId)}`,
    authHeaders(token)
  );
  return res.data.notifications;
}

export async function fetchUnreadCount(token, userId) {
  const res = await axios.get(
    `${COMMUNICATION_URL}/notifications/unread-count?userId=${encodeURIComponent(userId)}`,
    authHeaders(token)
  );
  return res.data.unreadCount;
}

export async function markNotificationRead(token, id) {
  const res = await axios.patch(
    `${COMMUNICATION_URL}/notifications/${id}/read`,
    {},
    authHeaders(token)
  );
  return res.data;
}

export async function markAllNotificationsRead(token, userId) {
  const res = await axios.patch(
    `${COMMUNICATION_URL}/notifications/read-all`,
    { userId },
    authHeaders(token)
  );
  return res.data;
}

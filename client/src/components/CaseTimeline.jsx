import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { fetchCaseTimeline } from '../api/reports';

function describeEvent(event) {
  const details = typeof event.details === 'string' ? JSON.parse(event.details) : event.details || {};
  if (event.action === 'case_created') return 'Case created and routed to its tenant queue.';
  if (event.action === 'priority_set') {
    return `Case priority set to ${details.to}; response target started.`;
  }
  if (event.action === 'priority_changed') {
    return `Case priority changed from ${details.from} to ${details.to}; response target recalculated.`;
  }
  if (event.action === 'handler_assigned') {
    return `Handler assignment updated${details.handler_name ? ` to ${details.handler_name}` : ''}.`;
  }
  if (event.action === 'status_change') {
    return `Status changed from ${details.from} to ${details.to}.`;
  }
  if (event.action === 'evidence_added') {
    return `Evidence added: ${details.file_name || 'file'}.`;
  }
  if (event.action === 'message_sent') return 'A case message was sent.';
  if (event.action === 'break_glass_disclosure') return 'Identity disclosure was authorized and recorded.';
  return event.action.replaceAll('_', ' ');
}

export default function CaseTimeline({ reportId }) {
  const { token } = useAuth();
  const [events, setEvents] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetchCaseTimeline(token, reportId)
      .then((items) => {
        if (active) setEvents(Array.isArray(items) ? items : []);
      })
      .catch((requestError) => {
        if (active) setError(requestError.response?.data?.message || 'Could not load case timeline.');
      });
    return () => { active = false; };
  }, [reportId, token]);

  return (
    <section className="card">
      <h3>Case timeline</h3>
      {error && <div className="alert alert-error">{error}</div>}
      {!events.length && !error && <p className="muted">No case activity has been recorded yet.</p>}
      <ol>
        {events.map((event) => (
          <li key={event.id} style={{ marginBottom: '0.75rem' }}>
            <strong>{describeEvent(event)}</strong>
            <div className="muted" style={{ fontSize: '0.8rem' }}>
              {new Date(event.created_at).toLocaleString()}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

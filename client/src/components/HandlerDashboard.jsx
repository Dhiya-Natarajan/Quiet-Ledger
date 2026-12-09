import { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { fetchAssignedReports, updateReportStatus, setReportPriority, assignReport } from '../api/reports';
import { fetchTenantHandlers } from '../api/auth';
import ChatThread from './ChatThread';
import EvidencePanel from './EvidencePanel';
import CaseTimeline from './CaseTimeline';
import Navbar from './Navbar';

const VALID_NEXT = {
  submitted: ['assigned'],
  assigned: ['under_investigation', 'escalated'],
  under_investigation: ['resolved', 'escalated'],
  escalated: ['under_investigation', 'resolved'],
  resolved: [],
};

export default function HandlerDashboard() {
  const { token, user } = useAuth();
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeReport, setActiveReport] = useState(null);
  const [updating, setUpdating] = useState(false);
  const [handlers, setHandlers] = useState([]);
  const [handlerSelection, setHandlerSelection] = useState('');
  const [prioritySelection, setPrioritySelection] = useState('');
  const [loadingHandlers, setLoadingHandlers] = useState(false);

  const tenantId = activeReport?.type === 'internal'
    ? activeReport.org_id
    : activeReport?.station_id;
  const tenantRole = activeReport?.type === 'internal' ? 'organisation' : 'police';

  async function loadReports() {
    setLoading(true);
    setError('');
    try {
      const data = await fetchAssignedReports(token);
      setReports(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e.response?.data?.message || 'Failed to load assigned reports');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadReports(); }, []);

  useEffect(() => {
    setPrioritySelection(activeReport?.severity || '');
  }, [activeReport?.id, activeReport?.severity]);

  useEffect(() => {
    if (!activeReport || !tenantId) return;
    let active = true;
    setLoadingHandlers(true);
    fetchTenantHandlers(token, tenantRole, tenantId)
      .then(data => {
        if (active) {
          setHandlers(Array.isArray(data) ? data : []);
          setHandlerSelection(activeReport.assigned_handler_id ? String(activeReport.assigned_handler_id) : '');
        }
      })
      .catch(e => {
        if (active) setError(e.response?.data?.message || 'Could not load tenant handlers');
      })
      .finally(() => {
        if (active) setLoadingHandlers(false);
      });
    return () => { active = false; };
  }, [activeReport?.id, tenantId, tenantRole, token]);

  async function handleStatusChange(reportId, newStatus) {
    setUpdating(true);
    try {
      await updateReportStatus(token, reportId, newStatus);
      await loadReports();
      if (activeReport?.id === reportId) {
        setActiveReport(prev => ({ ...prev, status: newStatus }));
      }
    } catch (e) {
      setError(e.response?.data?.message || 'Failed to update status');
    } finally {
      setUpdating(false);
    }
  }

  async function handleAssignHandler() {
    if (!activeReport || !handlerSelection) return;
    setUpdating(true);
    setError('');
    try {
      const updated = await assignReport(token, activeReport.id, handlerSelection);
      setActiveReport(prev => ({ ...prev, ...updated }));
      await loadReports();
    } catch (e) {
      setError(e.response?.data?.message || 'Failed to assign handler');
    } finally {
      setUpdating(false);
    }
  }

  async function handleSetPriority() {
    if (!activeReport || !prioritySelection) return;
    setUpdating(true);
    setError('');
    try {
      const updated = await setReportPriority(token, activeReport.id, prioritySelection);
      setActiveReport(prev => ({ ...prev, ...updated }));
      await loadReports();
    } catch (e) {
      setError(e.response?.data?.message || 'Failed to set case priority');
    } finally {
      setUpdating(false);
    }
  }

  function formatDeadline(value) {
    if (!value) return 'Not set';
    const deadline = new Date(value);
    return `${deadline.toLocaleString()}${deadline < new Date() ? ' (overdue)' : ''}`;
  }

  const statusColors = {
    submitted: 'status-submitted',
    assigned: 'status-assigned',
    under_investigation: 'status-investigation',
    escalated: 'status-escalated',
    under_review: 'status-review',
    resolved: 'status-resolved',
    closed: 'status-closed',
  };

  const dashboardTitle = user?.role === 'police'
    ? 'Police Station Handler Dashboard'
    : user?.role === 'organisation'
      ? 'Organisation Compliance Dashboard'
      : 'Handler Dashboard';

  return (
    <>
      <Navbar />
      <div className="dashboard-container">
        <h1 className="dashboard-title">{dashboardTitle}</h1>
        {error && <div className="alert alert-error">{error}</div>}
        <div className="handler-layout">
          <div className="report-queue">
            <div className="queue-header">
              <h2>Assigned Cases ({reports.length})</h2>
              <button className="btn-outline" onClick={loadReports}>Refresh</button>
            </div>
            {loading && <p className="muted">Loading cases...</p>}
            {!loading && reports.length === 0 && <p className="muted">No cases assigned to your station/organisation yet.</p>}
            {reports.map(r => (
              <div
                key={r.id}
                className={`report-card clickable ${activeReport?.id === r.id ? 'selected' : ''}`}
                onClick={() => setActiveReport(r)}
              >
                <div className="report-header">
                  <span className="report-title">#{r.id} - {r.title}</span>
                  <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                    {r.is_unmasked ? (
                      <span className="status-pill" style={{ background: 'rgba(224,91,91,0.2)', color: '#f87171', border: '1px solid #ef4444', fontSize: '0.72rem', fontWeight: 700 }}>
                        🚨 Unmasked
                      </span>
                    ) : r.is_anonymous ? (
                      <span className="status-pill" style={{ background: 'rgba(122,129,154,0.2)', color: '#7a819a', fontSize: '0.72rem' }}>
                        Anonymous
                      </span>
                    ) : (
                      <span className="status-pill status-review" style={{ fontSize: '0.72rem' }}>
                        Identified
                      </span>
                    )}
                    <span className={`status-pill ${statusColors[r.status] || ''}`}>{r.status}</span>
                  </div>
                </div>
                <p className="report-meta">
                  Filed {new Date(r.created_at).toLocaleDateString()} &bull; {r.severity || 'Priority pending triage'}
                </p>
              </div>
            ))}
          </div>

          <div className="report-detail">
            {!activeReport ? (
              <p className="muted" style={{ padding: '2rem' }}>Select a case from the queue to view full details</p>
            ) : (
              <>
                <div className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
                    <div>
                      <h2 style={{ margin: 0 }}>Report #{activeReport.id}: {activeReport.title}</h2>
                      <span className="muted" style={{ fontSize: '0.82rem' }}>
                        Filed on {new Date(activeReport.created_at).toLocaleString()}
                      </span>
                      <div className="report-meta">
                        Priority: <strong>{activeReport.severity || 'Pending handler triage'}</strong>
                        {' '}&bull; SLA deadline: {activeReport.sla_due_at
                          ? formatDeadline(activeReport.sla_due_at)
                          : 'Starts after priority is set'}
                      </div>
                      <div className="report-meta">
                        Assigned handler: <strong>{activeReport.assigned_handler?.name || 'Unassigned'}</strong>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                      <span className={`status-pill ${statusColors[activeReport.status] || ''}`}>
                        {activeReport.status}
                      </span>
                    </div>
                  </div>

                  {/* Reporter Personal Details Section */}
                  {activeReport.is_unmasked ? (
                    <div style={{
                      background: 'rgba(224, 91, 91, 0.08)',
                      border: '1px solid rgba(224, 91, 91, 0.4)',
                      borderLeft: '4px solid var(--danger, #e05b5b)',
                      padding: '1rem',
                      borderRadius: '0 6px 6px 0',
                      marginBottom: '1rem',
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.65rem' }}>
                        <span className="status-pill status-closed" style={{ fontSize: '0.75rem', fontWeight: 700 }}>
                          🚨 Emergency Break-Glass Unsealed Citizen Identity
                        </span>
                        {activeReport.break_glass?.unmasked_at && (
                          <span className="muted" style={{ fontSize: '0.75rem' }}>
                            Unsealed: {new Date(activeReport.break_glass.unmasked_at).toLocaleString()}
                          </span>
                        )}
                      </div>

                      {activeReport.break_glass?.reason && (
                        <div style={{
                          fontSize: '0.82rem',
                          color: '#fca5a5',
                          marginBottom: '0.75rem',
                          background: 'rgba(0,0,0,0.25)',
                          padding: '6px 10px',
                          borderRadius: '4px',
                          border: '1px solid rgba(224, 91, 91, 0.2)'
                        }}>
                          <strong>Disclosure Justification:</strong> {activeReport.break_glass.reason}
                          {activeReport.break_glass.unmasked_by && (
                            <span style={{ color: '#aaa', marginLeft: '6px' }}>(Authorized by {activeReport.break_glass.unmasked_by})</span>
                          )}
                        </div>
                      )}

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem', fontSize: '0.88rem' }}>
                        <div>
                          <span className="muted" style={{ fontSize: '0.75rem', display: 'block' }}>Citizen Full Name</span>
                          <strong style={{ color: '#fff', fontSize: '0.95rem' }}>
                            {activeReport.reporter?.name || `User #${activeReport.reporter_id}`}
                          </strong>
                        </div>
                        <div>
                          <span className="muted" style={{ fontSize: '0.75rem', display: 'block' }}>Email Address</span>
                          <a href={`mailto:${activeReport.reporter?.email}`} style={{ color: 'var(--accent)', textDecoration: 'none' }}>
                            {activeReport.reporter?.email || 'N/A'}
                          </a>
                        </div>
                        <div>
                          <span className="muted" style={{ fontSize: '0.75rem', display: 'block' }}>Contact Phone</span>
                          <span style={{ color: '#fff' }}>
                            {activeReport.reporter?.phone_number || 'Not provided'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : activeReport.is_anonymous ? (
                    <div style={{
                      background: 'var(--surface2)',
                      borderLeft: '4px solid var(--muted)',
                      padding: '0.85rem 1rem',
                      borderRadius: '0 6px 6px 0',
                      marginBottom: '1rem',
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                        <span className="status-pill" style={{ background: 'rgba(122,129,154,0.2)', color: '#7a819a', fontSize: '0.75rem' }}>
                          Anonymous Case
                        </span>
                      </div>
                      <p className="muted" style={{ margin: 0, fontSize: '0.85rem', lineHeight: '1.4' }}>
                        The reporter elected to file this case anonymously. Direct personal identity is shielded under confidentiality protocols. Use the Case Thread below to request follow-up information.
                      </p>
                    </div>
                  ) : (
                    <div style={{
                      background: 'rgba(91, 106, 240, 0.08)',
                      border: '1px solid rgba(91, 106, 240, 0.3)',
                      borderLeft: '4px solid var(--accent)',
                      padding: '1rem',
                      borderRadius: '0 6px 6px 0',
                      marginBottom: '1rem',
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.65rem' }}>
                        <span className="status-pill status-review" style={{ fontSize: '0.75rem' }}>
                          Identified Complainant Details
                        </span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem', fontSize: '0.88rem' }}>
                        <div>
                          <span className="muted" style={{ fontSize: '0.75rem', display: 'block' }}>Full Name</span>
                          <strong style={{ color: '#fff' }}>{activeReport.reporter?.name || `User #${activeReport.reporter_id}`}</strong>
                        </div>
                        <div>
                          <span className="muted" style={{ fontSize: '0.75rem', display: 'block' }}>Email Address</span>
                          <span style={{ color: '#fff' }}>{activeReport.reporter?.email || 'N/A'}</span>
                        </div>
                        <div>
                          <span className="muted" style={{ fontSize: '0.75rem', display: 'block' }}>Contact Phone</span>
                          <span style={{ color: '#fff' }}>{activeReport.reporter?.phone_number || 'Not provided'}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  <div style={{ marginBottom: '1rem' }}>
                    <span className="muted" style={{ fontSize: '0.8rem', fontWeight: 600, textTransform: 'uppercase' }}>
                      Incident Description
                    </span>
                    <div style={{
                      background: 'var(--surface2)',
                      padding: '0.85rem 1rem',
                      borderRadius: '6px',
                      marginTop: '0.35rem',
                      fontSize: '0.92rem',
                      lineHeight: '1.5',
                      border: '1px solid var(--border)'
                    }}>
                      {activeReport.description}
                    </div>
                  </div>

                  <div className="status-row" style={{ paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}>
                    <div>
                      <span className="muted" style={{ fontSize: '0.8rem', display: 'block', marginBottom: '0.35rem' }}>
                        Investigation Status Actions:
                      </span>
                      <div className="action-buttons">
                        {(VALID_NEXT[activeReport.status] || []).map(next => (
                          <button
                            key={next}
                            className="btn-primary"
                            onClick={() => handleStatusChange(activeReport.id, next)}
                            disabled={updating}
                          >
                            Move to: {next.replace('_', ' ')}
                          </button>
                        ))}
                        {(VALID_NEXT[activeReport.status] || []).length === 0 && (
                          <span className="muted" style={{ fontSize: '0.85rem' }}>This case is finalized ({activeReport.status}).</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="card">
                  <h3>Case triage priority</h3>
                  {!activeReport.severity && (
                    <p className="muted">Set the case priority for your tenant. The response-time target starts when priority is set.</p>
                  )}
                  <label>
                    Priority
                    <select
                      value={prioritySelection}
                      onChange={event => setPrioritySelection(event.target.value)}
                      disabled={updating || ['resolved', 'closed'].includes(activeReport.status)}
                    >
                      <option value="">Select priority</option>
                      <option value="low">Low - response target 7 days</option>
                      <option value="medium">Medium - response target 3 days</option>
                      <option value="high">High - response target 24 hours</option>
                      <option value="critical">Critical - response target 4 hours</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handleSetPriority}
                    disabled={!prioritySelection || prioritySelection === activeReport.severity ||
                      updating || ['resolved', 'closed'].includes(activeReport.status)}
                  >
                    {updating ? 'Saving...' : activeReport.severity ? 'Update priority' : 'Set priority'}
                  </button>
                </div>

                <div className="card">
                  <h3>Assign case to a handler</h3>
                  <label>
                    Tenant handler
                    <select
                      value={handlerSelection}
                      onChange={event => setHandlerSelection(event.target.value)}
                      disabled={loadingHandlers || updating}
                    >
                      <option value="">Select a handler</option>
                      {handlers.map(handler => (
                        <option key={handler.id} value={handler.id}>{handler.name}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={handleAssignHandler}
                    disabled={!handlerSelection || updating || loadingHandlers}
                  >
                    {updating ? 'Saving...' : 'Assign handler'}
                  </button>
                  {!loadingHandlers && handlers.length === 0 && (
                    <p className="muted">No registered handlers are available for this tenant.</p>
                  )}
                </div>

                <EvidencePanel reportId={activeReport.id} />
                <CaseTimeline reportId={activeReport.id} />
                <ChatThread key={activeReport.id} reportId={activeReport.id} />
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

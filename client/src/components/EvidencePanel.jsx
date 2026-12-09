import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { fetchEvidenceContent, fetchReportEvidence, uploadReportEvidence } from '../api/reports';

const MAX_FILE_SIZE = 2 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);

function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Could not read the selected file'));
        return;
      }
      resolve(reader.result.split(',')[1]);
    };
    reader.onerror = () => reject(new Error('Could not read the selected file'));
    reader.readAsDataURL(file);
  });
}

export default function EvidencePanel({ reportId }) {
  const { token } = useAuth();
  const [evidence, setEvidence] = useState([]);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadEvidence() {
    try {
      const items = await fetchReportEvidence(token, reportId);
      setEvidence(Array.isArray(items) ? items : []);
      setError('');
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not load case evidence.');
    }
  }

  useEffect(() => {
    loadEvidence();
  }, [reportId, token]);

  async function handleUpload(event) {
    event.preventDefault();
    if (!file) return;
    if (file.size < 1 || file.size > MAX_FILE_SIZE) {
      setError('Choose a file smaller than 2 MiB.');
      return;
    }
    if (!ALLOWED_TYPES.has(file.type)) {
      setError('Supported evidence: PDF, plain text, JPEG, PNG, GIF or WebP.');
      return;
    }

    setBusy(true);
    setError('');
    setNotice('');
    try {
      await uploadReportEvidence(token, reportId, {
        fileName: file.name,
        mediaType: file.type,
        contentBase64: await readAsBase64(file),
      });
      setNotice('Evidence uploaded and integrity hash recorded.');
      setFile(null);
      event.target.reset();
      await loadEvidence();
    } catch (requestError) {
      setError(requestError.response?.data?.message || requestError.message || 'Evidence upload failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDownload(item) {
    setError('');
    try {
      const content = await fetchEvidenceContent(token, reportId, item.id);
      const bytes = Uint8Array.from(atob(content.content_base64), (character) => character.charCodeAt(0));
      const blob = new Blob([bytes], { type: content.media_type });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = content.file_name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not download evidence.');
    }
  }

  return (
    <section className="card" aria-label="Case evidence">
      <h3>Evidence</h3>
      <p className="muted">PDF, text, JPEG, PNG, GIF or WebP; maximum 2 MiB per file.</p>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}
      <form className="form-stack" onSubmit={handleUpload}>
        <label>
          Upload evidence file
          <input
            type="file"
            accept=".pdf,.txt,image/jpeg,image/png,image/gif,image/webp"
            onChange={(event) => setFile(event.target.files?.[0] || null)}
            disabled={busy}
          />
        </label>
        <button className="btn-outline" type="submit" disabled={!file || busy}>
          {busy ? 'Uploading...' : 'Upload evidence'}
        </button>
      </form>
      {evidence.length > 0 ? (
        <ul>
          {evidence.map((item) => (
            <li key={item.id} style={{ marginBottom: '0.5rem' }}>
              <button type="button" className="btn-outline" onClick={() => handleDownload(item)}>
                {item.file_name}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No evidence attached yet.</p>
      )}
    </section>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Trash2, Upload, X } from 'lucide-react';
import { api } from '../api';
import {
  compressImageToJpeg,
  formatDobVn,
  formatVnDateTime,
  padStt,
  parseRoleLabel,
  parseSourceLabel,
} from '../utils';

const QUICK_NOTES = ['Mờ', 'Sai màn hình', 'Thiếu họ tên', 'Nộp muộn'];

export function StudentProfileDrawer({ studentId, onClose, onChanged, onOpenLightbox, notify }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [noteDrafts, setNoteDrafts] = useState({});
  const [uploadingWeekId, setUploadingWeekId] = useState(null);
  const fileInputRef = useRef(null);
  const pendingUploadWeekRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getStudentProfile(studentId);
      setData(res);
      const drafts = {};
      for (const h of res.history) {
        if (h.submission) drafts[h.submission.id] = h.submission.note || '';
      }
      setNoteDrafts(drafts);
    } catch (err) {
      notify(err.message, 'error');
      onClose();
    } finally {
      setLoading(false);
    }
  }, [studentId, notify, onClose]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function saveNote(submissionId, text) {
    try {
      await api.updateSubmissionNote(submissionId, text);
      setNoteDrafts((prev) => ({ ...prev, [submissionId]: text }));
      notify('Đã lưu ghi chú', 'success');
      onChanged?.();
      await load();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleDeleteSubmission(submissionId, weekTitle) {
    if (!window.confirm(`Xóa bài nộp "${weekTitle}" của học sinh này?`)) return;
    try {
      await api.deleteSubmission(submissionId);
      notify('Đã xóa bài nộp', 'success');
      onChanged?.();
      await load();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  function triggerUploadForWeek(weekId) {
    pendingUploadWeekRef.current = weekId;
    fileInputRef.current?.click();
  }

  async function handleFileSelected(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    const weekId = pendingUploadWeekRef.current;
    if (!files.length || !weekId) return;

    setUploadingWeekId(weekId);
    try {
      const processed = [];
      for (const f of files) processed.push(await compressImageToJpeg(f));
      await api.officerUploadSubmission(weekId, studentId, processed, { mode: 'replace' });
      notify('Đã cập nhật ảnh bài nộp', 'success');
      onChanged?.();
      await load();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setUploadingWeekId(null);
    }
  }

  const submittedWeeksCount = data ? data.history.filter((h) => h.submission).length : 0;

  return (
    <div className="drawer-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ minWidth: 0 }}>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {data ? `${padStt(data.student.stt)}. ${data.student.full_name}` : 'Hồ sơ học sinh'}
              {data?.student.duplicate_name && (
                <span className="badge badge-warning" style={{ fontSize: 11 }}>
                  Trùng tên
                </span>
              )}
            </h2>
            {data && (
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 7, marginTop: 5, fontSize: 13, color: 'var(--ink-secondary)' }}>
                <span className={data.student.role === 'officer' ? 'badge badge-brand' : 'badge badge-muted'}>
                  {parseRoleLabel(data.student.role)}
                </span>
                <span className={data.student.status === 'active' ? 'badge badge-success' : 'badge badge-muted'}>
                  {data.student.status === 'active' ? 'Đang học' : 'Nghỉ học'}
                </span>
                {data.student.dob && (
                  <span className="tabular">Ngày sinh: <strong>{formatDobVn(data.student.dob)}</strong></span>
                )}
                <span className="tabular">Tài khoản: <strong>{data.student.username}</strong></span>
                <span className="tabular">
                  ({submittedWeeksCount}/{data.history.length} đợt)
                </span>
              </div>
            )}
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Đóng">
            <X size={18} />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={handleFileSelected}
        />

        <div className="drawer-body">
          {loading ? (
            <div className="empty-state">
              <p>Đang tải hồ sơ...</p>
            </div>
          ) : data?.history.length === 0 ? (
            <div className="empty-state">
              <p>Chưa có đợt nộp nào.</p>
            </div>
          ) : (
            data?.history.map((item) => {
              const sub = item.submission;
              const draft = sub ? noteDrafts[sub.id] ?? '' : '';
              return (
                <div key={item.week_id} className="history-item">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>{item.week_title}</div>
                      {sub ? (
                        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 4, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                          <span className="badge badge-success">
                            <CheckCircle2 size={12} /> Đã nộp
                          </span>
                          <span className="tabular">{formatVnDateTime(sub.submitted_at)}</span>
                          <span className="badge badge-muted">{parseSourceLabel(sub.source)}</span>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 12.5 }}>
                          <span className="badge badge-danger">
                            <Clock size={12} /> Chưa nộp
                          </span>
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={uploadingWeekId === item.week_id}
                        onClick={() => triggerUploadForWeek(item.week_id)}
                      >
                        <Upload size={14} />
                        {uploadingWeekId === item.week_id ? 'Đang tải...' : sub ? 'Thay ảnh' : 'Gắn ảnh'}
                      </button>
                      {sub && (
                        <button
                          type="button"
                          className="btn btn-sm btn-icon btn-danger-outline"
                          onClick={() => handleDeleteSubmission(sub.id, item.week_title)}
                          title="Xóa bài nộp"
                          aria-label="Xóa bài nộp"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  {sub?.duplicate_photo && sub.duplicate_with?.length > 0 && (
                    <div className="student-alert student-alert-warning" style={{ fontSize: 13, padding: '8px 10px' }}>
                      <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                      <span>
                        Ảnh nộp trùng hệt với:{' '}
                        <strong>
                          {sub.duplicate_with
                            .map((d) => `${padStt(d.stt)}. ${d.full_name}${d.dob ? ` (${formatDobVn(d.dob)})` : ''}`)
                            .join(', ')}
                        </strong>
                      </span>
                    </div>
                  )}

                  {sub && sub.photos.length > 0 && (
                    <div className="history-photos">
                      {sub.photos.map((p, idx) => (
                        <div key={p.id} className="history-photo-card">
                          <img
                            src={p.url}
                            alt={`${data.student.full_name} - ${item.week_title}`}
                            onClick={() =>
                              onOpenLightbox(
                                sub.photos.map((ph) => ({
                                  url: ph.url,
                                  title: `${padStt(data.student.stt)}. ${data.student.full_name}${data.student.dob ? ` (${formatDobVn(data.student.dob)})` : ''} — ${item.week_title}`,
                                })),
                                idx
                              )
                            }
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {sub && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div className="note-chips">
                        {QUICK_NOTES.map((chip) => (
                          <button
                            key={chip}
                            type="button"
                            className="note-chip"
                            onClick={() => saveNote(sub.id, chip)}
                          >
                            {chip}
                          </button>
                        ))}
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          className="input"
                          style={{ minHeight: 34, fontSize: 13 }}
                          placeholder="Ghi chú (mờ, sai màn hình...)"
                          value={draft}
                          onChange={(e) =>
                            setNoteDrafts((prev) => ({ ...prev, [sub.id]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') saveNote(sub.id, draft);
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => saveNote(sub.id, draft)}
                        >
                          Lưu
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2, X } from 'lucide-react';
import { compressImageToJpeg, toDatetimeLocalValue } from '../utils';

export function WeekModal({ initialWeek, onClose, onSave }) {
  const isEdit = Boolean(initialWeek);
  const [title, setTitle] = useState(initialWeek?.title || '');
  const [deadline, setDeadline] = useState(
    initialWeek?.deadline ? toDatetimeLocalValue(initialWeek.deadline) : ''
  );
  const [note, setNote] = useState(initialWeek?.note || '');
  const [sampleFile, setSampleFile] = useState(null);
  const [samplePreviewUrl, setSamplePreviewUrl] = useState('');
  const [removeExistingSample, setRemoveExistingSample] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  useEffect(() => {
    return () => {
      if (samplePreviewUrl) URL.revokeObjectURL(samplePreviewUrl);
    };
  }, [samplePreviewUrl]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handlePickSample(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (samplePreviewUrl) URL.revokeObjectURL(samplePreviewUrl);
    const compressed = await compressImageToJpeg(file);
    setSampleFile(compressed);
    setSamplePreviewUrl(URL.createObjectURL(compressed));
    setRemoveExistingSample(false);
  }

  function clearSample() {
    if (samplePreviewUrl) URL.revokeObjectURL(samplePreviewUrl);
    setSampleFile(null);
    setSamplePreviewUrl('');
    if (initialWeek?.sample_photo_url) setRemoveExistingSample(true);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!title.trim()) {
      setError('Vui lòng nhập tên đợt nộp.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(
        {
          title: title.trim(),
          deadline: deadline ? new Date(deadline).toISOString() : null,
          note: note.trim(),
        },
        { sampleFile, removeExistingSample }
      );
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  const displayedSampleUrl =
    samplePreviewUrl || (!removeExistingSample ? initialWeek?.sample_photo_url : '');

  return (
    <div className="backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{isEdit ? 'Sửa đợt nộp' : 'Tạo đợt nộp mới'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Đóng">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            <label className="field">
              <span className="field-label">Tên đợt nộp</span>
              <input
                className="input"
                type="text"
                placeholder="Ví dụ: Tuần 13 — App Thanh niên"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                autoFocus
              />
            </label>

            <label className="field">
              <span className="field-label">Hạn nộp (tùy chọn)</span>
              <input
                className="input"
                type="datetime-local"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
              />
              <span className="field-hint">
                Sau hạn nộp, học sinh sẽ không tự gửi được trên link nhưng Cán bộ Đoàn vẫn gắn bù được.
              </span>
            </label>

            <label className="field">
              <span className="field-label">Ghi chú hướng dẫn chụp ảnh</span>
              <textarea
                className="textarea"
                placeholder="Ví dụ: Chụp màn hình đã hoàn thành bài học tuần 13, rõ họ tên."
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>

            <div className="field">
              <span className="field-label">Ảnh mẫu chụp đúng (tùy chọn)</span>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={handlePickSample}
              />
              {displayedSampleUrl ? (
                <div className="sample-edit-box">
                  <img src={displayedSampleUrl} alt="Ảnh mẫu chụp đúng" />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>
                      Ảnh mẫu sẽ hiện ngay trên trang nộp của học sinh
                    </span>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => fileRef.current?.click()}
                      >
                        <ImagePlus size={14} /> Đổi ảnh
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger-outline"
                        onClick={clearSample}
                      >
                        <Trash2 size={14} /> Gỡ ảnh mẫu
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn"
                  style={{ justifyContent: 'center', borderStyle: 'dashed', borderColor: 'var(--border-strong)', color: 'var(--ink-secondary)' }}
                  onClick={() => fileRef.current?.click()}
                >
                  <ImagePlus size={16} /> Đính kèm 1 ảnh chụp mẫu đúng
                </button>
              )}
            </div>

            {error && <div className="field-error">{error}</div>}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose} disabled={saving}>
              Hủy
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Đang lưu...' : isEdit ? 'Lưu thay đổi' : 'Tạo đợt và sinh QR'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

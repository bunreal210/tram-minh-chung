import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FolderArchive,
  Image as ImageIcon,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import { api } from '../api';
import {
  buildMissingReminderText,
  buildGroupShareText,
  compressImageToJpeg,
  copyToClipboard,
  formatDobVn,
  formatVnDateTime,
  formatVnShortTime,
  normalizeSearch,
  padStt,
  parseSourceLabel,
} from '../utils';

export function WeekBoardView({
  weeks,
  selectedWeekId,
  onSelectWeek,
  board,
  loading,
  onRefresh,
  onCreateWeek,
  onEditWeek,
  onOpenStudent,
  onOpenLightbox,
  notify,
}) {
  const [filter, setFilter] = useState('all'); // all | missing | submitted | inactive
  const [search, setSearch] = useState('');
  const [uploadingStudentId, setUploadingStudentId] = useState(null);
  const fileInputRef = useRef(null);
  const targetStudentRef = useRef(null);

  const missingStudents = useMemo(() => {
    if (!board) return [];
    return board.rows.filter((r) => r.student_status === 'active' && !r.submission);
  }, [board]);

  const filteredRows = useMemo(() => {
    if (!board) return [];
    const q = normalizeSearch(search);
    return board.rows.filter((r) => {
      if (filter === 'missing' && (r.student_status !== 'active' || r.submission)) return false;
      if (filter === 'submitted' && (r.student_status !== 'active' || !r.submission)) return false;
      if (filter === 'duplicate' && !r.submission?.duplicate_photo) return false;
      if (filter === 'inactive' && r.student_status !== 'inactive') return false;
      if (q) {
        const hay = normalizeSearch(`${padStt(r.stt)} ${r.stt} ${r.full_name} ${formatDobVn(r.dob)} ${r.username || ''}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [board, filter, search]);

  async function handleCopyMissing() {
    if (!board) return;
    if (!missingStudents.length) {
      notify('Cả lớp đã nộp đủ rồi!', 'success');
      return;
    }
    const text = buildMissingReminderText({
      className: board.className,
      week: board.week,
      missingStudents,
      publicUrl: board.publicUrl,
    });
    await copyToClipboard(text);
    notify(`Đã sao chép danh sách ${missingStudents.length} bạn chưa nộp`, 'success');
  }

  async function handleCopyLink() {
    if (!board) return;
    await copyToClipboard(board.publicUrl);
    notify('Đã sao chép link nộp bài', 'success');
  }

  async function handleCopyGroupMessage() {
    if (!board) return;
    const text = buildGroupShareText({
      className: board.className,
      week: board.week,
      publicUrl: board.publicUrl,
    });
    await copyToClipboard(text);
    notify('Đã sao chép lời nhắn kèm link nộp bài', 'success');
  }

  async function handleToggleLock() {
    if (!board) return;
    try {
      await api.updateWeek(board.week.id, { is_open: !board.week.is_open });
      notify(board.week.is_open ? 'Đã khóa đợt nộp' : 'Đã mở lại đợt nộp', 'success');
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleRegenerateToken() {
    if (!board) return;
    if (!window.confirm('Tạo link mới? Link và mã QR cũ sẽ không còn truy cập được.')) return;
    try {
      await api.regenerateToken(board.week.id);
      notify('Đã tạo link và QR mới', 'success');
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleDeleteWeek() {
    if (!board) return;
    if (!window.confirm(`Xóa đợt "${board.week.title}" và toàn bộ ảnh bài nộp trong đợt này?`)) return;
    try {
      await api.deleteWeek(board.week.id);
      notify('Đã xóa đợt nộp', 'success');
      onRefresh({ weekDeleted: true });
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  function triggerQuickUpload(studentId) {
    targetStudentRef.current = studentId;
    fileInputRef.current?.click();
  }

  async function handleQuickFileChange(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    const studentId = targetStudentRef.current;
    if (!files.length || !studentId || !board) return;

    setUploadingStudentId(studentId);
    try {
      const processed = [];
      for (const f of files) processed.push(await compressImageToJpeg(f));
      await api.officerUploadSubmission(board.week.id, studentId, processed, { mode: 'replace' });
      notify('Đã gắn ảnh bài nộp', 'success');
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setUploadingStudentId(null);
    }
  }

  function downloadQrPng() {
    if (!board?.qrDataUrl) return;
    const fileName = `QR_${board.className}_${board.week.title.replace(/\s+/g, '_')}.png`;
    if (board.qrDataUrl.startsWith('data:image/png')) {
      const a = document.createElement('a');
      a.href = board.qrDataUrl;
      a.download = fileName;
      a.click();
      return;
    }
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 720;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, 720, 720);
      ctx.drawImage(img, 0, 0, 720, 720);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = fileName;
      a.click();
    };
    img.src = board.qrDataUrl;
  }

  if (!weeks.length) {
    return (
      <div className="panel empty-state" style={{ padding: '60px 24px' }}>
        <h3>Chưa có đợt nộp nào</h3>
        <p>Tạo đợt nộp đầu tiên để nhận link và mã QR gửi cho lớp.</p>
        <button type="button" className="btn btn-primary" onClick={onCreateWeek}>
          <Plus size={16} /> Tạo đợt nộp đầu tiên
        </button>
      </div>
    );
  }

  return (
    <div className="board-layout">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={handleQuickFileChange}
      />

      <div className="board-main">
        <div className="week-bar">
          <div className="week-picker-group">
            <select
              className="select week-select"
              value={selectedWeekId || ''}
              onChange={(e) => onSelectWeek(Number(e.target.value))}
              aria-label="Chọn đợt nộp"
            >
              {weeks.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.title} ({w.submittedCount}/{w.activeTotal})
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-primary" onClick={onCreateWeek}>
              <Plus size={16} /> Tạo đợt mới
            </button>
          </div>

          {board && (
            <div className="action-group">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onEditWeek(board.week)}
                title="Sửa thông tin đợt nộp"
              >
                <Pencil size={14} /> Sửa
              </button>
              <button type="button" className="btn btn-sm" onClick={handleToggleLock}>
                {board.week.is_open ? <Lock size={14} /> : <Unlock size={14} />}
                {board.week.is_open ? 'Khóa đợt' : 'Mở lại'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-icon btn-danger-outline"
                onClick={handleDeleteWeek}
                title="Xóa đợt nộp"
                aria-label="Xóa đợt nộp"
              >
                <Trash2 size={14} />
              </button>
            </div>
          )}
        </div>

        {loading || !board ? (
          <div className="panel empty-state">
            <p>Đang tải bảng tiến độ...</p>
          </div>
        ) : (
          <>
            <section className="progress-card">
              <div className="progress-top">
                <div className="progress-title-block" style={{ minWidth: 0, flex: 1 }}>
                  <h1>{board.week.title}</h1>
                  <div className="progress-meta">
                    {!board.week.is_open ? (
                      <span className="badge badge-muted">
                        <Lock size={12} /> Đã khóa
                      </span>
                    ) : board.week.is_expired ? (
                      <span className="badge badge-warning">Đã hết hạn</span>
                    ) : (
                      <span className="badge badge-success">Đang mở nhận bài</span>
                    )}
                    {board.week.deadline && (
                      <span className="tabular">Hạn: {formatVnDateTime(board.week.deadline)}</span>
                    )}
                    {board.stats.inactiveCount > 0 && (
                      <span>({board.stats.inactiveCount} nghỉ học không tính sĩ số)</span>
                    )}
                  </div>
                  {board.week.note && <p className="progress-note">{board.week.note}</p>}
                  {board.week.sample_photo_url && (
                    <button
                      type="button"
                      className="sample-inline-chip"
                      onClick={() =>
                        onOpenLightbox(
                          [{ url: board.week.sample_photo_url, title: `Ảnh mẫu — ${board.week.title}` }],
                          0
                        )
                      }
                    >
                      <img src={board.week.sample_photo_url} alt="Ảnh mẫu" />
                      <span>
                        <ImageIcon size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                        Xem ảnh mẫu chụp đúng
                      </span>
                    </button>
                  )}
                </div>

                <div className="progress-stat-big">
                  <div className="stat-percent">{board.stats.percent}%</div>
                  <div className="stat-fraction">
                    <strong>{board.stats.submittedCount}</strong> / {board.stats.activeTotal} đã nộp
                  </div>
                </div>
              </div>

              <div className="progress-bar-track" aria-label={`Tiến độ ${board.stats.percent}%`}>
                <div
                  className={`progress-bar-fill ${board.stats.percent === 100 && board.stats.activeTotal > 0 ? 'complete' : ''}`}
                  style={{ width: `${board.stats.percent}%` }}
                />
              </div>

              {board.stats.duplicatePhotoCount > 0 && (
                <div className="student-alert student-alert-warning" style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <AlertTriangle size={17} style={{ flexShrink: 0 }} />
                    <span>
                      Phát hiện <strong>{board.stats.duplicatePhotoCount} học sinh</strong> có ảnh trùng hệt nhau trong đợt này (SHA-256).
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setFilter(filter === 'duplicate' ? 'all' : 'duplicate')}
                  >
                    {filter === 'duplicate' ? 'Hiện tất cả' : 'Lọc ảnh trùng'}
                  </button>
                </div>
              )}

              <div className="progress-actions">
                <button type="button" className="btn btn-primary" onClick={handleCopyMissing}>
                  <Copy size={15} />
                  {missingStudents.length > 0
                    ? `Sao chép danh sách thiếu (${missingStudents.length})`
                    : 'Đã nộp đủ'}
                </button>

                <div className="action-group">
                  <a
                    href={`/api/weeks/${board.week.id}/export/excel`}
                    className="btn"
                    style={{ textDecoration: 'none' }}
                  >
                    <FileSpreadsheet size={16} color="#137A4B" /> Xuất Excel
                  </a>
                  <a
                    href={`/api/weeks/${board.week.id}/export/zip`}
                    className="btn"
                    style={{ textDecoration: 'none' }}
                  >
                    <FolderArchive size={16} color="#0052A5" /> Tải zip ảnh
                  </a>
                </div>
              </div>
            </section>

            <section className="panel">
              <div className="table-toolbar">
                <div className="filter-pills">
                  <button
                    type="button"
                    className={`filter-pill ${filter === 'all' ? 'active' : ''}`}
                    onClick={() => setFilter('all')}
                  >
                    Tất cả <span className="tabular">{board.rows.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`filter-pill ${filter === 'missing' ? 'active-danger' : ''}`}
                    onClick={() => setFilter('missing')}
                  >
                    Chưa nộp <span className="tabular">{board.stats.missingCount}</span>
                  </button>
                  <button
                    type="button"
                    className={`filter-pill ${filter === 'submitted' ? 'active' : ''}`}
                    onClick={() => setFilter('submitted')}
                  >
                    Đã nộp <span className="tabular">{board.stats.submittedCount}</span>
                  </button>
                  {board.stats.duplicatePhotoCount > 0 && (
                    <button
                      type="button"
                      className={`filter-pill ${filter === 'duplicate' ? 'active-warning' : ''}`}
                      onClick={() => setFilter('duplicate')}
                    >
                      <AlertTriangle size={13} /> Trùng ảnh <span className="tabular">{board.stats.duplicatePhotoCount}</span>
                    </button>
                  )}
                  {board.stats.inactiveCount > 0 && (
                    <button
                      type="button"
                      className={`filter-pill ${filter === 'inactive' ? 'active' : ''}`}
                      onClick={() => setFilter('inactive')}
                    >
                      Nghỉ <span className="tabular">{board.stats.inactiveCount}</span>
                    </button>
                  )}
                </div>

                <div className="search-box">
                  <Search size={15} />
                  <input
                    className="input"
                    type="search"
                    placeholder="Tìm tên, ngày sinh, STT..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              </div>

              <div className="table-scroll">
                {filteredRows.length === 0 ? (
                  <div className="empty-state">
                    <p>Không có học sinh nào khớp bộ lọc hiện tại.</p>
                  </div>
                ) : (
                  <table className="ledger-table">
                    <thead>
                      <tr>
                        <th style={{ width: 54 }}>STT</th>
                        <th>Họ và tên</th>
                        <th style={{ width: 108 }}>Ngày sinh</th>
                        <th style={{ width: 110 }}>Trạng thái</th>
                        <th style={{ width: 116 }}>Giờ nộp</th>
                        <th>Ảnh & ghi chú</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map((row) => {
                        const isInactive = row.student_status === 'inactive';
                        const isSubmitted = Boolean(row.submission);
                        return (
                          <tr
                            key={row.student_id}
                            className={
                              isInactive
                                ? 'row-inactive'
                                : !isSubmitted
                                  ? 'row-missing'
                                  : undefined
                            }
                          >
                            <td className="tabular" style={{ color: 'var(--ink-muted)', fontWeight: 600 }}>
                              {padStt(row.stt)}
                            </td>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  className="student-name-btn"
                                  onClick={() => onOpenStudent(row.student_id)}
                                >
                                  {row.full_name}
                                </button>
                                {row.duplicate_name && (
                                  <span className="badge badge-warning" style={{ fontSize: 11, padding: '1px 7px' }}>
                                    Trùng tên
                                  </span>
                                )}
                                {row.role === 'officer' && (
                                  <span className="badge badge-brand" style={{ fontSize: 11, padding: '1px 7px' }}>
                                    Cán bộ Đoàn
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="tabular" style={{ fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                              {row.dob ? formatDobVn(row.dob) : '—'}
                            </td>
                            <td>
                              {isInactive ? (
                                <span className="badge badge-muted">Nghỉ</span>
                              ) : isSubmitted ? (
                                <span className="badge badge-success">
                                  <Check size={12} /> Đã nộp
                                </span>
                              ) : (
                                <span className="badge badge-danger">Chưa nộp</span>
                              )}
                            </td>
                            <td className="tabular" style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                              {isSubmitted ? (
                                <div>
                                  <div>{formatVnShortTime(row.submission.submitted_at)}</div>
                                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                                    {parseSourceLabel(row.submission.source)}
                                  </div>
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                                  {isSubmitted && row.submission.photos.length > 0 && (
                                    <div className="thumb-strip">
                                      {row.submission.photos.slice(0, 2).map((p, idx) => (
                                        <button
                                          key={p.id}
                                          type="button"
                                          className="thumb-btn"
                                          onClick={() =>
                                            onOpenLightbox(
                                              row.submission.photos.map((ph) => ({
                                                url: ph.url,
                                                title: `${padStt(row.stt)}. ${row.full_name}${row.dob ? ` (${formatDobVn(row.dob)})` : ''} — ${board.week.title}`,
                                              })),
                                              idx
                                            )
                                          }
                                          title="Xem ảnh"
                                        >
                                          <img src={p.url} alt="" />
                                        </button>
                                      ))}
                                      {row.submission.photos.length > 2 && (
                                        <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                                          +{row.submission.photos.length - 2}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                  {isSubmitted && row.submission.duplicate_photo && (
                                    <span
                                      className="badge badge-warning"
                                      title={`Trùng ảnh với: ${row.submission.duplicate_with.map((d) => `${padStt(d.stt)} ${d.full_name}`).join(', ')}`}
                                    >
                                      <AlertTriangle size={12} /> Trùng STT{' '}
                                      {row.submission.duplicate_with.map((d) => padStt(d.stt)).join(', ')}
                                    </span>
                                  )}
                                  {isSubmitted && row.submission.note && (
                                    <span
                                      className="badge badge-warning"
                                      style={{ maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis' }}
                                      title={row.submission.note}
                                    >
                                      {row.submission.note}
                                    </span>
                                  )}
                                </div>

                                {!isInactive && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-ghost"
                                    disabled={uploadingStudentId === row.student_id}
                                    onClick={() => triggerQuickUpload(row.student_id)}
                                    title={isSubmitted ? 'Thay ảnh bài nộp' : 'Gắn ảnh thay học sinh'}
                                  >
                                    <Upload size={14} />
                                    {uploadingStudentId === row.student_id ? '...' : isSubmitted ? 'Đổi' : 'Gắn'}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          </>
        )}
      </div>

      {/* Right sidebar: Link & QR Pass */}
      {board && (
        <aside className="qr-pass" aria-label="Link và mã QR nộp bài">
          <div className="qr-pass-head">
            <h2>Link & QR nộp bài</h2>
            <p>Học sinh đăng nhập tài khoản riêng để nộp</p>
          </div>
          <div className="qr-pass-body">
            {board.qrDataUrl && (
              <div className="qr-frame">
                <img src={board.qrDataUrl} alt={`QR nộp bài ${board.week.title}`} />
              </div>
            )}

            <div className="qr-pass-details">
              <div className="student-alert" style={{ background: 'var(--brand-soft)', color: 'var(--ink-secondary)', fontSize: 13, padding: '10px 12px' }}>
                <span>
                  Mỗi bạn đăng nhập bằng <strong>tên đăng nhập</strong> và <strong>mật khẩu riêng</strong> nên không sợ nộp nhầm tên hoặc trùng họ tên.
                </span>
              </div>

              <div className="link-copy-row">
                <input
                  className="link-copy-input"
                  type="text"
                  readOnly
                  value={board.publicUrl}
                  onFocus={(e) => e.target.select()}
                  aria-label="Link nộp bài"
                />
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={handleCopyLink}
                  title="Sao chép link"
                  aria-label="Sao chép link"
                >
                  <Copy size={14} />
                </button>
                <a
                  href={board.publicUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm btn-icon"
                  title="Mở link nộp bài"
                  aria-label="Mở link nộp bài"
                >
                  <ExternalLink size={14} />
                </a>
              </div>

              <button type="button" className="btn btn-primary" onClick={handleCopyGroupMessage}>
                <Copy size={15} /> Sao chép lời nhắn nhóm
              </button>

              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-sm" style={{ flex: 1 }} onClick={downloadQrPng}>
                  <Download size={14} /> Tải ảnh QR
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ flex: 1 }}
                  onClick={handleRegenerateToken}
                  title="Đổi link nếu cần"
                >
                  <RefreshCw size={14} /> Đổi link mới
                </button>
              </div>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}

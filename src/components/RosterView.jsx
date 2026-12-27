import { useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  KeyRound,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserCheck,
  UserMinus,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  copyToClipboard,
  formatDobVn,
  normalizeSearch,
  padStt,
  parseRoleLabel,
  previewDefaultUsername,
} from '../utils';

export function RosterView({
  className,
  students,
  totalWeeks,
  currentUserId,
  onRefresh,
  onOpenStudent,
  notify,
}) {
  const [search, setSearch] = useState('');
  const [newStt, setNewStt] = useState('');
  const [newName, setNewName] = useState('');
  const [newDob, setNewDob] = useState('');
  const [newRole, setNewRole] = useState('student');
  const [adding, setAdding] = useState(false);

  const [editingId, setEditingId] = useState(null);
  const [editStt, setEditStt] = useState('');
  const [editName, setEditName] = useState('');
  const [editDob, setEditDob] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editRole, setEditRole] = useState('student');

  // Excel import modal state
  const [importPreview, setImportPreview] = useState(null);
  const [importMode, setImportMode] = useState('append');
  const [importPwMode, setImportPwMode] = useState('random'); // random | custom | dob
  const [importCustomPw, setImportCustomPw] = useState('');
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef(null);

  // Bulk password modal state
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkScope, setBulkScope] = useState('students'); // students | default_only | all_others
  const [bulkPwMode, setBulkPwMode] = useState('random'); // random | custom | dob
  const [bulkCustomPw, setBulkCustomPw] = useState('');
  const [bulkRegenUser, setBulkRegenUser] = useState(false);
  const [bulkRunning, setBulkRunning] = useState(false);

  // Generated credentials result modal
  const [credentialsResult, setCredentialsResult] = useState(null); // { title, accounts }
  const [exportingCreds, setExportingCreds] = useState(false);

  const activeCount = useMemo(
    () => students.filter((s) => s.status === 'active').length,
    [students]
  );
  const officerCount = useMemo(
    () => students.filter((s) => s.status === 'active' && s.role === 'officer').length,
    [students]
  );
  const inactiveCount = students.length - activeCount;

  const filtered = useMemo(() => {
    const q = normalizeSearch(search);
    if (!q) return students;
    return students.filter((s) =>
      normalizeSearch(`${padStt(s.stt)} ${s.stt} ${s.full_name} ${formatDobVn(s.dob)} ${s.username || ''}`).includes(q)
    );
  }, [students, search]);

  async function handleAddStudent(e) {
    e.preventDefault();
    if (!newName.trim()) return;
    setAdding(true);
    try {
      const res = await api.createStudent({
        stt: newStt ? Number(newStt) : undefined,
        fullName: newName.trim(),
        dob: newDob || null,
        role: newRole,
      });
      setNewStt('');
      setNewName('');
      setNewDob('');
      setNewRole('student');
      notify(
        `Đã thêm ${res.student.full_name} — Tài khoản: ${res.student.username} / Mật khẩu: ${res.initialPassword}`,
        'success'
      );
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setAdding(false);
    }
  }

  function startEdit(s) {
    setEditingId(s.id);
    setEditStt(String(s.stt));
    setEditName(s.full_name);
    setEditDob(s.dob || '');
    setEditUsername(s.username || '');
    setEditRole(s.role || 'student');
  }

  async function saveEdit(id) {
    if (!editName.trim()) return;
    try {
      await api.updateStudent(id, {
        stt: Number(editStt),
        fullName: editName.trim(),
        dob: editDob || null,
        username: editUsername.trim(),
        role: editRole,
      });
      setEditingId(null);
      notify('Đã cập nhật thông tin học sinh', 'success');
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleResetPassword(s) {
    if (!window.confirm(`Đặt lại mật khẩu cho "${s.full_name}" về mặc định (ngày sinh DDMMYYYY hoặc 123456)?`)) return;
    try {
      const res = await api.resetStudentPassword(s.id);
      notify(`Đã đặt lại mật khẩu của ${s.username}: ${res.resetPassword}`, 'success');
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function toggleStatus(s) {
    const nextStatus = s.status === 'active' ? 'inactive' : 'active';
    try {
      await api.updateStudent(s.id, { status: nextStatus });
      notify(
        nextStatus === 'inactive'
          ? `Đã đánh dấu ${s.full_name} nghỉ học (không tính sĩ số)`
          : `Đã chuyển ${s.full_name} về đang học`,
        'success'
      );
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleDelete(s) {
    if (!window.confirm(`Xóa học sinh "${s.full_name}" cùng tài khoản và ảnh bài nộp?`)) return;
    try {
      await api.deleteStudent(s.id);
      notify('Đã xóa học sinh', 'success');
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handlePickExcel(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const res = await api.previewImportExcel(file);
      setImportPreview(res.students);
      setImportMode(students.length <= 1 ? 'replace' : 'append');
      setImportPwMode('random');
      setImportCustomPw('');
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleConfirmImport() {
    if (!importPreview?.length) return;
    if (importPwMode === 'custom' && importCustomPw.length < 4) {
      notify('Mật khẩu hàng loạt cần ít nhất 4 ký tự.', 'error');
      return;
    }
    setImporting(true);
    try {
      const res = await api.confirmImportExcel(importPreview, importMode, {
        passwordMode: importPwMode,
        customPassword: importCustomPw,
      });
      notify(`Đã tạo ${res.added} tài khoản học sinh`, 'success');
      setImportPreview(null);
      setCredentialsResult({
        title: `Tài khoản & mật khẩu vừa tạo (${res.credentials?.length || res.added} tài khoản)`,
        accounts: res.credentials || [],
      });
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setImporting(false);
    }
  }

  async function handleRunBulkPasswords(e) {
    e.preventDefault();
    if (bulkPwMode === 'custom' && bulkCustomPw.length < 4) {
      notify('Mật khẩu hàng loạt cần ít nhất 4 ký tự.', 'error');
      return;
    }
    setBulkRunning(true);
    try {
      const res = await api.bulkResetPasswords({
        scope: bulkScope,
        passwordMode: bulkPwMode,
        customPassword: bulkCustomPw,
        regenerateUsernames: bulkRegenUser,
      });
      notify(`Đã cập nhật ${res.count} tài khoản`, 'success');
      setShowBulkModal(false);
      setCredentialsResult({
        title: `Mật khẩu mới đã tạo (${res.count} tài khoản)`,
        accounts: res.credentials || [],
      });
      onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBulkRunning(false);
    }
  }

  async function handleExportCredentialsExcel() {
    if (!credentialsResult?.accounts?.length) return;
    setExportingCreds(true);
    try {
      await api.downloadCredentialsExcel(
        credentialsResult.accounts,
        `DANH SÁCH TÀI KHOẢN & MẬT KHẨU — LỚP ${className.toUpperCase()}`
      );
      notify('Đã tải file Excel tài khoản & mật khẩu', 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setExportingCreds(false);
    }
  }

  async function handleCopyCredentials() {
    if (!credentialsResult?.accounts?.length) return;
    const lines = [
      `Danh sách tài khoản & mật khẩu — Lớp ${className}`,
      ...credentialsResult.accounts.map(
        (a) =>
          `${padStt(a.stt)}. ${a.full_name}${a.dob ? ` (Ngày sinh: ${formatDobVn(a.dob)})` : ''} — Tài khoản: ${a.username} | Mật khẩu: ${a.password}`
      ),
    ];
    await copyToClipboard(lines.join('\n'));
    notify('Đã sao chép danh sách tài khoản & mật khẩu', 'success');
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em' }}>
            Danh sách lớp & tài khoản
          </h1>
          <p style={{ margin: '3px 0 0', fontSize: 14, color: 'var(--ink-secondary)' }}>
            Sĩ số đang học: <strong className="tabular">{activeCount}</strong> (Cán bộ Đoàn: <strong className="tabular">{officerCount}</strong>)
            {inactiveCount > 0 ? ` · Nghỉ học: ${inactiveCount}` : ''}
          </p>
        </div>

        <div className="action-group roster-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setBulkPwMode('random');
              setBulkCustomPw('');
              setBulkRegenUser(false);
              setShowBulkModal(true);
            }}
          >
            <KeyRound size={15} color="var(--brand)" /> Tạo mật khẩu hàng loạt
          </button>
          <a
            href="/api/students/export/accounts"
            className="btn"
            style={{ textDecoration: 'none' }}
          >
            <Download size={15} /> Xuất danh sách tài khoản
          </a>
          <a
            href="/api/students/template/excel"
            className="btn"
            style={{ textDecoration: 'none' }}
          >
            <Download size={15} /> File mẫu
          </a>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            hidden
            onChange={handlePickExcel}
          />
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => fileInputRef.current?.click()}
          >
            <FileSpreadsheet size={16} /> Nhập từ Excel
          </button>
        </div>
      </div>

      {/* Quick add student row */}
      <form className="panel panel-pad" onSubmit={handleAddStudent}>
        <div className="roster-add-grid">
          <label className="field roster-field-stt">
            <span className="field-label">STT</span>
            <input
              className="input tabular"
              type="number"
              min="1"
              placeholder="Tự động"
              value={newStt}
              onChange={(e) => setNewStt(e.target.value)}
            />
          </label>
          <label className="field roster-field-name">
            <span className="field-label">Họ và tên</span>
            <input
              className="input"
              type="text"
              placeholder="Nhập họ và tên học sinh..."
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
          </label>
          <label className="field roster-field-dob">
            <span className="field-label">Ngày sinh</span>
            <input
              className="input tabular"
              type="date"
              value={newDob}
              onChange={(e) => setNewDob(e.target.value)}
            />
          </label>
          <label className="field roster-field-role">
            <span className="field-label">Vai trò</span>
            <select
              className="select"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value)}
            >
              <option value="student">Học sinh</option>
              <option value="officer">Cán bộ Đoàn</option>
            </select>
          </label>
          <button type="submit" className="btn btn-primary roster-field-submit" disabled={adding || !newName.trim()}>
            <Plus size={16} /> Thêm
          </button>
        </div>
        <div className="field-hint" style={{ marginTop: 8 }}>
          Tên đăng nhập mặc định: <strong>tên lớp + họ và tên + ngày tháng sinh</strong> (không dấu, ví dụ{' '}
          <code>{previewDefaultUsername(className, newName || 'Lê Thu Cúc', newDob || '2009-05-14')}</code>).
        </div>
      </form>

      {/* Roster Table */}
      <section className="panel">
        <div className="table-toolbar">
          <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-secondary)' }}>
            Tổng cộng <span className="tabular">{students.length}</span> thành viên
          </div>
          <div className="search-box">
            <Search size={15} />
            <input
              className="input"
              type="search"
              placeholder="Tìm tên, ngày sinh, tài khoản..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="table-scroll">
          {filtered.length === 0 ? (
            <div className="empty-state">
              <p>Chưa có học sinh nào. Hãy nhập file Excel hoặc thêm từng bạn ở trên.</p>
            </div>
          ) : (
            <table className="ledger-table">
              <thead>
                <tr>
                  <th style={{ width: 58 }}>STT</th>
                  <th>Họ và tên</th>
                  <th style={{ width: 118 }}>Ngày sinh</th>
                  <th style={{ width: 190 }}>Tài khoản</th>
                  <th style={{ width: 120 }}>Vai trò</th>
                  <th style={{ width: 88 }}>Đã nộp</th>
                  <th style={{ width: 230, textAlign: 'right' }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => {
                  const isEditing = editingId === s.id;
                  const isInactive = s.status === 'inactive';
                  const isSelf = s.id === currentUserId;
                  return (
                    <tr key={s.id} className={isInactive ? 'row-inactive' : undefined}>
                      <td className="tabular">
                        {isEditing ? (
                          <input
                            className="input tabular"
                            style={{ minHeight: 32, width: 56, padding: '4px 6px' }}
                            type="number"
                            min="1"
                            value={editStt}
                            onChange={(e) => setEditStt(e.target.value)}
                          />
                        ) : (
                          <span style={{ fontWeight: 600, color: 'var(--ink-muted)' }}>{padStt(s.stt)}</span>
                        )}
                      </td>
                      <td>
                        {isEditing ? (
                          <input
                            className="input"
                            style={{ minHeight: 32, padding: '4px 8px' }}
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            autoFocus
                          />
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="student-name-btn"
                              onClick={() => onOpenStudent(s.id)}
                            >
                              {s.full_name}
                            </button>
                            {s.duplicate_name && (
                              <span className="badge badge-warning" style={{ fontSize: 11, padding: '1px 7px' }}>
                                Trùng tên
                              </span>
                            )}
                            {isInactive && (
                              <span className="badge badge-muted" style={{ fontSize: 11 }}>
                                Nghỉ
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="tabular" style={{ fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                        {isEditing ? (
                          <input
                            className="input tabular"
                            style={{ minHeight: 32, padding: '4px 6px', fontSize: 13 }}
                            type="date"
                            value={editDob}
                            onChange={(e) => setEditDob(e.target.value)}
                          />
                        ) : s.dob ? (
                          formatDobVn(s.dob)
                        ) : (
                          '—'
                        )}
                      </td>
                      <td style={{ fontSize: 13 }}>
                        {isEditing ? (
                          <input
                            className="input"
                            style={{ minHeight: 32, padding: '4px 6px', fontSize: 13 }}
                            value={editUsername}
                            onChange={(e) => setEditUsername(e.target.value)}
                          />
                        ) : (
                          <span style={{ fontWeight: 600, color: 'var(--ink)', wordBreak: 'break-all' }}>
                            {s.username}
                          </span>
                        )}
                      </td>
                      <td>
                        {isEditing ? (
                          <select
                            className="select"
                            style={{ minHeight: 32, padding: '4px 6px', fontSize: 13 }}
                            value={editRole}
                            onChange={(e) => setEditRole(e.target.value)}
                          >
                            <option value="student">Học sinh</option>
                            <option value="officer">Cán bộ Đoàn</option>
                          </select>
                        ) : (
                          <span className={s.role === 'officer' ? 'badge badge-brand' : 'badge badge-muted'}>
                            {parseRoleLabel(s.role)}
                          </span>
                        )}
                      </td>
                      <td className="tabular" style={{ fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                        {s.submitted_weeks || 0} / {totalWeeks}
                      </td>
                      <td>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 5 }}>
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => saveEdit(s.id)}
                              >
                                <Check size={14} /> Lưu
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setEditingId(null)}
                              >
                                <X size={14} />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                onClick={() => startEdit(s)}
                                title="Sửa thông tin & vai trò"
                              >
                                <Pencil size={14} /> Sửa
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-icon"
                                onClick={() => handleResetPassword(s)}
                                title="Đặt lại mật khẩu về ngày sinh DDMMYYYY"
                                aria-label="Đặt lại mật khẩu"
                              >
                                <KeyRound size={14} />
                              </button>
                              {!isSelf && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-icon"
                                    onClick={() => toggleStatus(s)}
                                    title={isInactive ? 'Cho đi học lại' : 'Đánh dấu nghỉ học'}
                                    aria-label={isInactive ? 'Cho đi học lại' : 'Đánh dấu nghỉ học'}
                                  >
                                    {isInactive ? <UserCheck size={14} /> : <UserMinus size={14} />}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-icon btn-danger-outline"
                                    onClick={() => handleDelete(s)}
                                    title="Xóa học sinh"
                                    aria-label="Xóa học sinh"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </>
                              )}
                            </>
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

      {/* Import Preview Modal with Bulk Password Options */}
      {importPreview && (
        <div className="backdrop" role="dialog" aria-modal="true" onClick={() => setImportPreview(null)}>
          <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Xem trước danh sách từ Excel ({importPreview.length} học sinh)</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setImportPreview(null)}
                aria-label="Đóng"
              >
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', fontSize: 14 }}>
                  <input
                    type="radio"
                    name="importMode"
                    checked={importMode === 'append'}
                    onChange={() => setImportMode('append')}
                  />
                  Thêm nối tiếp vào danh sách hiện tại
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', fontSize: 14 }}>
                  <input
                    type="radio"
                    name="importMode"
                    checked={importMode === 'replace'}
                    onChange={() => setImportMode('replace')}
                  />
                  Thay thế toàn bộ (giữ lại tài khoản của bạn)
                </label>
              </div>

              <div className="panel panel-pad" style={{ background: 'var(--surface-subtle)', display: 'flex', flexDirection: 'column', gap: 9 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>Cách tạo mật khẩu hàng loạt</div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', fontSize: 14 }}>
                  <input
                    type="radio"
                    name="importPwMode"
                    checked={importPwMode === 'random'}
                    onChange={() => setImportPwMode('random')}
                  />
                  Hệ thống tự tạo mật khẩu ngẫu nhiên (xuất file Excel sau khi tạo)
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', fontSize: 14 }}>
                  <input
                    type="radio"
                    name="importPwMode"
                    checked={importPwMode === 'custom'}
                    onChange={() => setImportPwMode('custom')}
                  />
                  Admin tự đặt mật khẩu chung cho tất cả tài khoản mới
                </label>
                {importPwMode === 'custom' && (
                  <input
                    className="input"
                    type="text"
                    placeholder="Nhập mật khẩu chung (ít nhất 4 ký tự)..."
                    value={importCustomPw}
                    onChange={(e) => setImportCustomPw(e.target.value)}
                    style={{ maxWidth: 280 }}
                  />
                )}
                <label style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', fontSize: 14 }}>
                  <input
                    type="radio"
                    name="importPwMode"
                    checked={importPwMode === 'dob'}
                    onChange={() => setImportPwMode('dob')}
                  />
                  Dùng ngày sinh dạng <strong>DDMMYYYY</strong> (mặc định <code>123456</code> nếu thiếu ngày sinh)
                </label>
              </div>

              {importMode === 'replace' && students.length > 0 && (
                <div className="student-alert student-alert-warning">
                  <span>
                    Chế độ thay thế sẽ xóa danh sách học sinh khác và bài nộp của họ, nhưng vẫn giữ lại tài khoản Cán bộ Đoàn đang đăng nhập để bạn không bị mất quyền truy cập.
                  </span>
                </div>
              )}

              <div style={{ maxHeight: 280, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)' }}>
                <table className="ledger-table">
                  <thead>
                    <tr>
                      <th style={{ width: 58 }}>STT</th>
                      <th>Họ và tên</th>
                      <th style={{ width: 112 }}>Ngày sinh</th>
                      <th style={{ width: 116 }}>Vai trò</th>
                      <th>Tên đăng nhập dự kiến</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importPreview.map((row, idx) => (
                      <tr key={idx}>
                        <td className="tabular">{padStt(row.stt)}</td>
                        <td>{row.fullName}</td>
                        <td className="tabular">{row.dob ? formatDobVn(row.dob) : '—'}</td>
                        <td>{parseRoleLabel(row.role)}</td>
                        <td style={{ fontSize: 13, color: 'var(--brand)', fontWeight: 600 }}>
                          {row.username || previewDefaultUsername(className, row.fullName, row.dob)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                onClick={() => setImportPreview(null)}
                disabled={importing}
              >
                Hủy
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleConfirmImport}
                disabled={importing}
              >
                {importing ? 'Đang tạo...' : `Tạo ${importPreview.length} tài khoản`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Password Generation Modal (for existing accounts) */}
      {showBulkModal && (
        <div className="backdrop" role="dialog" aria-modal="true" onClick={() => setShowBulkModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Tạo mật khẩu hàng loạt</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setShowBulkModal(false)}
                aria-label="Đóng"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleRunBulkPasswords}>
              <div className="modal-body">
                <label className="field">
                  <span className="field-label">Phạm vi áp dụng</span>
                  <select className="select" value={bulkScope} onChange={(e) => setBulkScope(e.target.value)}>
                    <option value="students">Tất cả học sinh đang học</option>
                    <option value="default_only">Chỉ tài khoản đang dùng mật khẩu mặc định</option>
                    <option value="all_others">Toàn bộ lớp (gồm Cán bộ Đoàn khác, trừ bạn)</option>
                  </select>
                </label>

                <div className="field">
                  <span className="field-label">Cách tạo mật khẩu</span>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', fontSize: 14 }}>
                    <input
                      type="radio"
                      name="bulkPwMode"
                      checked={bulkPwMode === 'random'}
                      onChange={() => setBulkPwMode('random')}
                    />
                    Hệ thống tự tạo ngẫu nhiên (8 ký tự dễ đọc)
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', fontSize: 14 }}>
                    <input
                      type="radio"
                      name="bulkPwMode"
                      checked={bulkPwMode === 'custom'}
                      onChange={() => setBulkPwMode('custom')}
                    />
                    Admin tự đặt mật khẩu chung
                  </label>
                  {bulkPwMode === 'custom' && (
                    <input
                      className="input"
                      type="text"
                      placeholder="Nhập mật khẩu chung (ít nhất 4 ký tự)..."
                      value={bulkCustomPw}
                      onChange={(e) => setBulkCustomPw(e.target.value)}
                      autoFocus
                    />
                  )}
                  <label style={{ display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer', fontSize: 14 }}>
                    <input
                      type="radio"
                      name="bulkPwMode"
                      checked={bulkPwMode === 'dob'}
                      onChange={() => setBulkPwMode('dob')}
                    />
                    Dùng ngày sinh dạng <strong>DDMMYYYY</strong>
                  </label>
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13.5, background: 'var(--surface-subtle)', padding: '9px 11px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)' }}>
                  <input
                    type="checkbox"
                    checked={bulkRegenUser}
                    onChange={(e) => setBulkRegenUser(e.target.checked)}
                  />
                  <span>
                    Đồng thời cập nhật tên đăng nhập theo mẫu <strong>tên lớp + họ tên + ngày tháng sinh</strong> (ví dụ: <code>{previewDefaultUsername(className, 'Lê Thu Cúc', '2009-05-14')}</code>)
                  </span>
                </label>

                <div className="student-alert student-alert-warning" style={{ fontSize: 13 }}>
                  <span>
                    Sau khi bấm tạo, hệ thống sẽ hiện ngay bảng mật khẩu mới và nút <strong>Xuất file Excel</strong> để bạn lưu lại.
                  </span>
                </div>
              </div>

              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setShowBulkModal(false)} disabled={bulkRunning}>
                  Hủy
                </button>
                <button type="submit" className="btn btn-primary" disabled={bulkRunning}>
                  {bulkRunning ? 'Đang tạo...' : 'Tạo mật khẩu & xem danh sách'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Credentials Result Modal (with one-click Excel export) */}
      {credentialsResult && (
        <div className="backdrop" role="dialog" aria-modal="true" onClick={() => setCredentialsResult(null)}>
          <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{credentialsResult.title}</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setCredentialsResult(null)}
                aria-label="Đóng"
              >
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div className="student-alert student-alert-warning" style={{ fontSize: 13.5 }}>
                <span>
                  Vì lý do bảo mật, hệ thống không lưu mật khẩu gốc sau khi đóng cửa sổ này. Hãy bấm <strong>Xuất file Excel mật khẩu</strong> ngay bây giờ để gửi cho học sinh!
                </span>
              </div>

              <div style={{ maxHeight: 340, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)' }}>
                <table className="ledger-table">
                  <thead>
                    <tr>
                      <th style={{ width: 56 }}>STT</th>
                      <th>Họ và tên</th>
                      <th style={{ width: 110 }}>Ngày sinh</th>
                      <th>Tên đăng nhập</th>
                      <th style={{ width: 140 }}>Mật khẩu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {credentialsResult.accounts.map((acc, idx) => (
                      <tr key={idx}>
                        <td className="tabular">{padStt(acc.stt)}</td>
                        <td>{acc.full_name}</td>
                        <td className="tabular">{acc.dob ? formatDobVn(acc.dob) : '—'}</td>
                        <td style={{ fontWeight: 600, fontSize: 13, wordBreak: 'break-all' }}>{acc.username}</td>
                        <td style={{ fontWeight: 800, color: 'var(--brand)', fontFamily: 'ui-monospace, Consolas, monospace' }}>
                          {acc.password}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="modal-footer" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <button type="button" className="btn" onClick={handleCopyCredentials}>
                <Copy size={15} /> Sao chép tất cả
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setCredentialsResult(null)}>
                  Đóng
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={exportingCreds}
                  onClick={handleExportCredentialsExcel}
                >
                  <FileSpreadsheet size={16} />
                  {exportingCreds ? 'Đang xuất...' : 'Xuất file Excel mật khẩu'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

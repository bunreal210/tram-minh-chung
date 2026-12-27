import { useState } from 'react';
import { Globe, KeyRound, Save, ShieldCheck } from 'lucide-react';
import { api } from '../api';

export function SettingsView({ className: initialClassName, user, onClassNameUpdated, onUserUpdated, notify }) {
  const [className, setClassName] = useState(initialClassName || '');
  const [savingClass, setSavingClass] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  async function handleSaveClass(e) {
    e.preventDefault();
    if (!className.trim()) {
      notify('Tên lớp không được để trống.', 'error');
      return;
    }
    setSavingClass(true);
    try {
      const res = await api.updateSettings({ className: className.trim() });
      notify('Đã lưu tên lớp', 'success');
      onClassNameUpdated?.(res.className);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSavingClass(false);
    }
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    if (newPassword.length < 4) {
      notify('Mật khẩu mới cần ít nhất 4 ký tự.', 'error');
      return;
    }
    setSavingPw(true);
    try {
      const res = await api.changeMyPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      notify('Đã đổi mật khẩu cá nhân', 'success');
      onUserUpdated?.(res.user);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSavingPw(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em' }}>
          Cài đặt lớp
        </h1>
        <p style={{ margin: '3px 0 0', fontSize: 14, color: 'var(--ink-secondary)' }}>
          Quản lý tên lớp, mật khẩu tài khoản Cán bộ Đoàn của bạn và hướng dẫn mở link cho lớp.
        </p>
      </div>

      <div className="settings-grid">
        <form className="panel panel-pad" onSubmit={handleSaveClass} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 16 }}>
            <ShieldCheck size={18} color="var(--brand)" /> Thông tin lớp & phân quyền
          </div>

          <label className="field">
            <span className="field-label">Tên lớp</span>
            <input
              className="input"
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              placeholder="Ví dụ: 11A1"
            />
          </label>

          <div style={{ fontSize: 13.5, color: 'var(--ink-secondary)', lineHeight: 1.55, background: 'var(--surface-subtle)', padding: '10px 12px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)' }}>
            <div><strong>Cán bộ Đoàn:</strong> quản lý đợt nộp, xem bảng tiến độ, quản lý danh sách/tài khoản, xuất Excel & Zip, đồng thời vẫn nộp bài cá nhân ở mục <em>Bài của tôi</em>.</div>
            <div style={{ marginTop: 6 }}><strong>Học sinh:</strong> đăng nhập bằng tài khoản riêng để tự nộp bài và xem lại lịch sử bài đã nộp của chính mình.</div>
          </div>

          <div>
            <button type="submit" className="btn btn-primary" disabled={savingClass}>
              <Save size={15} /> {savingClass ? 'Đang lưu...' : 'Lưu tên lớp'}
            </button>
          </div>
        </form>

        <form className="panel panel-pad" onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 16 }}>
            <KeyRound size={18} color="var(--brand)" /> Đổi mật khẩu ({user.username})
          </div>

          {user.passwordIsDefault && (
            <div className="student-alert student-alert-warning" style={{ fontSize: 13.5 }}>
              <span>
                Tài khoản <strong>{user.username}</strong> đang dùng mật khẩu mặc định. Bạn nên đổi mật khẩu riêng để bảo vệ dữ liệu lớp.
              </span>
            </div>
          )}

          <label className="field">
            <span className="field-label">Mật khẩu hiện tại</span>
            <input
              className="input"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
            />
          </label>

          <label className="field">
            <span className="field-label">Mật khẩu mới</span>
            <input
              className="input"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Ít nhất 4 ký tự"
              required
            />
          </label>

          <div>
            <button type="submit" className="btn btn-primary" disabled={savingPw}>
              <Save size={15} /> {savingPw ? 'Đang đổi...' : 'Đổi mật khẩu'}
            </button>
          </div>
        </form>
      </div>

      <div className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15.5 }}>
          <Globe size={17} color="var(--brand)" /> Mở link ra internet cho điện thoại học sinh
        </div>
        <p style={{ margin: 0, fontSize: 14, color: 'var(--ink-secondary)' }}>
          Khi chạy trên máy tính (cổng 3000), có thể mở nhanh bằng Cloudflare Tunnel để cả lớp truy cập từ điện thoại:
        </p>
        <pre
          style={{
            margin: 0,
            padding: '10px 14px',
            background: '#0f1b2d',
            color: '#e2e8f0',
            borderRadius: 'var(--radius-md)',
            fontSize: 13,
            overflowX: 'auto',
          }}
        >
          cloudflared tunnel --url http://localhost:3000
        </pre>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
          Mở trang quản trị bằng đường dẫn HTTPS mà Cloudflare cấp để mã QR và link <code>/nop/...</code> tự dùng địa chỉ internet đó.
        </p>
      </div>
    </div>
  );
}

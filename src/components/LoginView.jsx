import { useState } from 'react';
import { Lock } from 'lucide-react';
import { api } from '../api';
import { LogoMark } from './Icons';
import { TurnstileWidget } from './TurnstileWidget';
import { formatVnDateTime } from '../utils';

export function LoginView({ onLoggedIn, weekContext, classNameHint, turnstileSitekey = '' }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    if (turnstileSitekey && !turnstileToken) {
      setError('Vui lòng hoàn thành bước xác thực chống bot trước khi đăng nhập.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.login(username.trim(), password, turnstileToken);
      onLoggedIn(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setTurnstileToken('');
      setTurnstileReset((k) => k + 1);
    }
  }

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-head">
          <LogoMark size={96} />
          <h1 style={{ marginTop: 2 }}>{weekContext ? weekContext.title : 'Trạm Minh Chứng'}</h1>
          <p style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--brand)', marginTop: -6, letterSpacing: '0.02em' }}>
            TMC · YouthProof
          </p>
          <p>
            {weekContext
              ? `Lớp ${classNameHint || ''}${weekContext.deadline ? ` · Hạn ${formatVnDateTime(weekContext.deadline)}` : ''}`
              : 'Đăng nhập bằng tài khoản cá nhân để nộp ảnh minh chứng hoặc quản lý lớp.'}
          </p>
        </div>

        {weekContext && !weekContext.canSubmit && (
          <div className="student-alert student-alert-danger" style={{ marginBottom: 14, fontSize: 13.5 }}>
            <Lock size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              <strong>{!weekContext.is_open ? 'Đợt nộp đã khóa.' : 'Đã hết hạn nộp bài.'}</strong>{' '}
              Bạn vẫn có thể đăng nhập để xem lại lịch sử bài mình đã nộp.
            </span>
          </div>
        )}

        {weekContext?.note && (
          <div className="student-note-banner" style={{ marginBottom: 16 }}>
            {weekContext.note}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label className="field">
            <span className="field-label">Tên đăng nhập</span>
            <input
              className="input input-lg"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              placeholder="Ví dụ: 11a1lethucuc1405"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoFocus
            />
          </label>

          <label className="field">
            <span className="field-label">Mật khẩu</span>
            <input
              className="input input-lg"
              type="password"
              autoComplete="current-password"
              placeholder="Nhập mật khẩu"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          {turnstileSitekey && (
            <TurnstileWidget
              sitekey={turnstileSitekey}
              action="login"
              resetKey={turnstileReset}
              onToken={setTurnstileToken}
              onError={setError}
            />
          )}

          {error && <div className="field-error">{error}</div>}

          <button
            type="submit"
            className="btn btn-primary btn-lg"
            disabled={loading || !username.trim() || !password || (Boolean(turnstileSitekey) && !turnstileToken)}
          >
            {loading ? 'Đang đăng nhập...' : 'Đăng nhập'}
          </button>
        </form>
      </div>
    </div>
  );
}

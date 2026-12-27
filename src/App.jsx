import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes, useParams } from 'react-router-dom';
import { api } from './api';
import { LoginView } from './components/LoginView';
import { TeacherApp } from './components/TeacherApp';
import { MySubmissionsView } from './components/MySubmissionsView';

function WorkspaceGate({ notify }) {
  const { token } = useParams();
  const [auth, setAuth] = useState({ loading: true, authenticated: false, className: '', user: null, turnstileSitekey: '' });
  const [weekMeta, setWeekMeta] = useState(null);
  const [metaError, setMetaError] = useState('');

  const loadSession = useCallback(async () => {
    try {
      const res = await api.me();
      setAuth({ loading: false, ...res });
    } catch {
      setAuth({ loading: false, authenticated: false, className: '', user: null });
    }
  }, []);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  useEffect(() => {
    if (!token) {
      setWeekMeta(null);
      setMetaError('');
      return;
    }
    api
      .publicGetWeekMeta(token)
      .then((res) => {
        setWeekMeta(res.week);
        if (res.className) {
          setAuth((prev) => ({ ...prev, className: prev.className || res.className }));
        }
        setMetaError('');
      })
      .catch((err) => {
        setMetaError(err.message);
        setWeekMeta(null);
      });
  }, [token]);

  async function handleLogout() {
    await api.logout();
    setAuth((prev) => ({ ...prev, authenticated: false, user: null }));
  }

  if (auth.loading) {
    return (
      <div className="login-shell">
        <div style={{ color: 'var(--ink-secondary)', fontWeight: 500 }}>Đang tải...</div>
      </div>
    );
  }

  if (!auth.authenticated || !auth.user) {
    if (token && metaError) {
      return (
        <div className="login-shell">
          <div className="login-card" style={{ textAlign: 'center' }}>
            <h2 style={{ margin: '0 0 8px' }}>Không mở được link</h2>
            <p style={{ margin: 0, color: 'var(--ink-secondary)' }}>{metaError}</p>
          </div>
        </div>
      );
    }
    return (
      <LoginView
        weekContext={weekMeta}
        classNameHint={auth.className}
        turnstileSitekey={auth.turnstileSitekey}
        onLoggedIn={(res) => {
          setAuth((prev) => ({
            loading: false,
            authenticated: true,
            className: res.className,
            user: res.user,
            turnstileSitekey: prev.turnstileSitekey,
          }));
        }}
      />
    );
  }

  // Two roles: Cán bộ Đoàn (officer) & Học sinh (student)
  if (auth.user.role === 'officer') {
    return (
      <TeacherApp
        user={auth.user}
        className={auth.className}
        initialToken={token || ''}
        turnstileSitekey={auth.turnstileSitekey}
        onClassNameUpdated={(nextName) => setAuth((prev) => ({ ...prev, className: nextName }))}
        onUserUpdated={(nextUser) => setAuth((prev) => ({ ...prev, user: nextUser }))}
        onLogout={handleLogout}
        notify={notify}
      />
    );
  }

  return (
    <MySubmissionsView
      user={auth.user}
      className={auth.className}
      focusToken={token || ''}
      turnstileSitekey={auth.turnstileSitekey}
      onUserUpdated={(nextUser) => setAuth((prev) => ({ ...prev, user: nextUser }))}
      onLogout={handleLogout}
      notify={notify}
    />
  );
}

export function App() {
  const [toasts, setToasts] = useState([]);

  const notify = useCallback((message, type = 'default') => {
    const id = `${Date.now()}_${Math.random()}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/nop/:token" element={<WorkspaceGate notify={notify} />} />
        <Route path="*" element={<WorkspaceGate notify={notify} />} />
      </Routes>

      <div className="toast-container" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast ${t.type === 'success' ? 'toast-success' : t.type === 'error' ? 'toast-error' : ''}`}
          >
            {t.message}
          </div>
        ))}
      </div>
    </BrowserRouter>
  );
}

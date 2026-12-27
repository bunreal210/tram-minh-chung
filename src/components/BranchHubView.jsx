import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Check,
  MessageSquare,
  Pin,
  PinOff,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  formatDobVn,
  formatVnDateTime,
  padStt,
  parseRequestStatusMeta,
  parseRequestTypeLabel,
} from '../utils';

export function BranchHubView({ user, onUserUpdated, onPendingCountChanged, notify }) {
  const [announcements, setAnnouncements] = useState([]);
  const [requests, setRequests] = useState([]);
  const [reqFilter, setReqFilter] = useState('pending'); // pending | all
  const [loading, setLoading] = useState(true);

  const [annTitle, setAnnTitle] = useState('');
  const [annContent, setAnnContent] = useState('');
  const [annPinned, setAnnPinned] = useState(false);
  const [posting, setPosting] = useState(false);

  const [replyDrafts, setReplyDrafts] = useState({});
  const [contact, setContact] = useState(user.contact || '');
  const [savingContact, setSavingContact] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [annRes, reqRes] = await Promise.all([
        api.getAnnouncements(),
        api.getAllRequests(),
      ]);
      setAnnouncements(annRes.items);
      setRequests(reqRes.items);
      onPendingCountChanged?.(reqRes.pendingCount);
      const drafts = {};
      for (const r of reqRes.items) drafts[r.id] = r.officer_reply || '';
      setReplyDrafts(drafts);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [notify, onPendingCountChanged]);

  useEffect(() => {
    load();
  }, [load]);

  async function handlePostAnnouncement(e) {
    e.preventDefault();
    if (!annTitle.trim() || !annContent.trim()) return;
    setPosting(true);
    try {
      await api.createAnnouncement({
        title: annTitle.trim(),
        content: annContent.trim(),
        is_pinned: annPinned,
      });
      setAnnTitle('');
      setAnnContent('');
      setAnnPinned(false);
      notify('Đã đăng thông báo Chi đoàn', 'success');
      await load();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setPosting(false);
    }
  }

  async function togglePin(a) {
    try {
      await api.updateAnnouncement(a.id, { is_pinned: !a.is_pinned });
      await load();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function deleteAnn(a) {
    if (!window.confirm(`Xóa thông báo "${a.title}"?`)) return;
    try {
      await api.deleteAnnouncement(a.id);
      notify('Đã xóa thông báo', 'success');
      await load();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleUpdateRequest(reqItem, status) {
    try {
      await api.updateRequest(reqItem.id, {
        status,
        officer_reply: replyDrafts[reqItem.id] ?? '',
      });
      notify(status === 'resolved' ? 'Đã xử lý yêu cầu' : 'Đã từ chối yêu cầu', 'success');
      await load();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleSaveContact(e) {
    e.preventDefault();
    setSavingContact(true);
    try {
      const res = await api.updateMyContact(contact.trim());
      onUserUpdated?.(res.user);
      notify('Đã lưu thông tin liên hệ', 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSavingContact(false);
    }
  }

  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  const visibleRequests =
    reqFilter === 'pending' ? requests.filter((r) => r.status === 'pending') : requests;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em' }}>
          Chi đoàn & Hỗ trợ học sinh
        </h1>
        <p style={{ margin: '3px 0 0', fontSize: 14, color: 'var(--ink-secondary)' }}>
          Đăng thông báo ghim cho cả lớp, xử lý yêu cầu xin gia hạn / báo sai thông tin và cập nhật liên hệ Cán bộ Đoàn.
        </p>
      </div>

      <div className="branch-grid">
        {/* Left: Announcements */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <form className="panel panel-pad" onSubmit={handlePostAnnouncement} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 16 }}>
              <Bell size={17} color="var(--brand)" /> Đăng thông báo mới
            </div>
            <input
              className="input"
              placeholder="Tiêu đề thông báo..."
              value={annTitle}
              onChange={(e) => setAnnTitle(e.target.value)}
            />
            <textarea
              className="textarea"
              placeholder="Nội dung thông báo gửi học sinh..."
              value={annContent}
              onChange={(e) => setAnnContent(e.target.value)}
            />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13.5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={annPinned}
                  onChange={(e) => setAnnPinned(e.target.checked)}
                />
                Ghim lên đầu trang học sinh
              </label>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={posting || !annTitle.trim() || !annContent.trim()}
              >
                <Plus size={15} /> {posting ? 'Đang đăng...' : 'Đăng thông báo'}
              </button>
            </div>
          </form>

          <section className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>
              Thông báo đã đăng ({announcements.length})
            </div>
            {loading ? (
              <div style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>Đang tải...</div>
            ) : announcements.length === 0 ? (
              <div style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>Chưa có thông báo nào.</div>
            ) : (
              announcements.map((a) => (
                <div key={a.id} className={`announcement-item ${a.is_pinned ? 'pinned' : ''}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {a.is_pinned && <Pin size={13} color="var(--brand)" />}
                      <strong>{a.title}</strong>
                    </div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost btn-icon"
                        onClick={() => togglePin(a)}
                        title={a.is_pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                        aria-label={a.is_pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                      >
                        {a.is_pinned ? <PinOff size={14} /> : <Pin size={14} />}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost btn-icon"
                        onClick={() => deleteAnn(a)}
                        title="Xóa thông báo"
                        aria-label="Xóa thông báo"
                      >
                        <Trash2 size={14} color="var(--danger)" />
                      </button>
                    </div>
                  </div>
                  <p style={{ margin: '5px 0 0', fontSize: 13.5, color: 'var(--ink-secondary)', whiteSpace: 'pre-wrap' }}>
                    {a.content}
                  </p>
                  <div style={{ marginTop: 5, fontSize: 12, color: 'var(--ink-muted)' }}>
                    {formatVnDateTime(a.created_at)}
                  </div>
                </div>
              ))
            )}
          </section>

          <form className="panel panel-pad" onSubmit={handleSaveContact} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>
              Thông tin liên hệ của bạn (hiển thị cho học sinh)
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                placeholder="Ví dụ: Bí thư Chi đoàn — Zalo lớp"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={savingContact}>
                <Save size={15} /> Lưu
              </button>
            </div>
          </form>
        </div>

        {/* Right: Student requests */}
        <section className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12, alignSelf: 'start' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 16 }}>
              <MessageSquare size={17} color="var(--brand)" /> Yêu cầu từ học sinh
            </div>
            <div className="filter-pills">
              <button
                type="button"
                className={`filter-pill ${reqFilter === 'pending' ? 'active-warning' : ''}`}
                onClick={() => setReqFilter('pending')}
              >
                Chờ xử lý <span className="tabular">{pendingCount}</span>
              </button>
              <button
                type="button"
                className={`filter-pill ${reqFilter === 'all' ? 'active' : ''}`}
                onClick={() => setReqFilter('all')}
              >
                Tất cả <span className="tabular">{requests.length}</span>
              </button>
            </div>
          </div>

          {loading ? (
            <div style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>Đang tải...</div>
          ) : visibleRequests.length === 0 ? (
            <div className="empty-state" style={{ padding: '28px 12px' }}>
              <p>{reqFilter === 'pending' ? 'Không có yêu cầu nào đang chờ xử lý.' : 'Chưa có học sinh nào gửi yêu cầu.'}</p>
            </div>
          ) : (
            visibleRequests.map((r) => {
              const stMeta = parseRequestStatusMeta(r.status);
              return (
                <div key={r.id} className="request-item">
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <div>
                      <strong>{padStt(r.stt)}. {r.full_name}</strong>
                      {r.dob && (
                        <span className="tabular" style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginLeft: 6 }}>
                          (Ngày sinh: {formatDobVn(r.dob)})
                        </span>
                      )}
                    </div>
                    <span className={`badge ${stMeta.cls}`}>{stMeta.label}</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                    {parseRequestTypeLabel(r.type)}
                    {r.week_title ? ` · ${r.week_title}` : ''} · {formatVnDateTime(r.created_at)}
                  </div>
                  <div style={{ fontSize: 14, color: 'var(--ink)' }}>{r.message}</div>

                  <input
                    className="input"
                    style={{ minHeight: 34, fontSize: 13 }}
                    placeholder="Nhập phản hồi cho học sinh..."
                    value={replyDrafts[r.id] ?? ''}
                    onChange={(e) =>
                      setReplyDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))
                    }
                  />
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-success"
                      onClick={() => handleUpdateRequest(r, 'resolved')}
                    >
                      <Check size={14} /> Đã xử lý
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger-outline"
                      onClick={() => handleUpdateRequest(r, 'rejected')}
                    >
                      <X size={14} /> Từ chối
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </section>
      </div>
    </div>
  );
}

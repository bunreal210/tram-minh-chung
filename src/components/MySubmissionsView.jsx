import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bell,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  FileCheck2,
  Flame,
  History,
  KeyRound,
  Lock,
  LogOut,
  MessageSquarePlus,
  Pin,
  Send,
  Trash2,
  Trophy,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api';
import { LogoMark } from './Icons';
import { Lightbox } from './Lightbox';
import { ChangePasswordModal } from './ChangePasswordModal';
import { ReceiptModal } from './ReceiptModal';
import { TurnstileWidget } from './TurnstileWidget';
import {
  compressImageToJpeg,
  formatCountdown,
  formatDobVn,
  formatVnDateTime,
  padStt,
  parseRequestStatusMeta,
  parseRequestTypeLabel,
  parseRoleLabel,
  parseSourceLabel,
  sha256File,
} from '../utils';

export function MySubmissionsView({
  user,
  className,
  focusToken,
  turnstileSitekey = '',
  embedded = false,
  onUserUpdated,
  onLogout,
  onSubmitted,
  onOpenLightboxExternal,
  notify,
}) {
  const [history, setHistory] = useState([]);
  const [personalStats, setPersonalStats] = useState(null);
  const [announcements, setAnnouncements] = useState([]);
  const [officers, setOfficers] = useState([]);
  const [myRequests, setMyRequests] = useState([]);

  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('submit'); // submit | history | branch
  const [selectedToken, setSelectedToken] = useState(focusToken || '');
  const [pickedFiles, setPickedFiles] = useState([]); // [{ file, previewUrl, oldMatchTitle }]
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [doneBanner, setDoneBanner] = useState(null);
  const [showChangePw, setShowChangePw] = useState(false);
  const [receiptData, setReceiptData] = useState(null); // { weekTitle, submission }
  const [lightbox, setLightbox] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Request form state
  const [reqType, setReqType] = useState('extension');
  const [reqWeekId, setReqWeekId] = useState('');
  const [reqMsg, setReqMsg] = useState('');
  const [sendingReq, setSendingReq] = useState(false);
  const [reqTurnstileToken, setReqTurnstileToken] = useState('');
  const [reqTurnstileReset, setReqTurnstileReset] = useState(0);

  const fileInputRef = useRef(null);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    return () => {
      for (const p of pickedFiles) URL.revokeObjectURL(p.previewUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [subRes, annRes, offRes, reqRes] = await Promise.all([
        api.getMySubmissions(),
        api.getAnnouncements(),
        api.getOfficers(),
        api.getMyRequests(),
      ]);
      setHistory(subRes.history);
      setPersonalStats(subRes.personalStats);
      setAnnouncements(annRes.items);
      setOfficers(offRes.officers);
      setMyRequests(reqRes.items);
      setSelectedToken((curr) => {
        if (focusToken && subRes.history.some((h) => h.token === focusToken)) return focusToken;
        if (curr && subRes.history.some((h) => h.token === curr)) return curr;
        const firstOpenMissing = subRes.history.find((h) => h.canSubmit && !h.submission);
        const firstOpen = subRes.history.find((h) => h.canSubmit);
        return firstOpenMissing?.token || firstOpen?.token || subRes.history[0]?.token || '';
      });
      setReqWeekId((curr) => curr || String(subRes.history[0]?.week_id || ''));
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [focusToken, notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const currentWeek = history.find((h) => h.token === selectedToken) || history[0] || null;

  useEffect(() => {
    if (currentWeek?.submission) {
      setNote(currentWeek.submission.note || '');
    } else {
      setNote('');
    }
    setSubmitError('');
  }, [currentWeek?.week_id]);

  function openLightbox(images, index) {
    if (onOpenLightboxExternal) {
      onOpenLightboxExternal(images, index);
    } else {
      setLightbox({ images, index });
    }
  }

  async function handlePickPhotos(e) {
    const rawFiles = Array.from(e.target.files || []);
    e.target.value = '';
    if (!rawFiles.length) return;
    setSubmitError('');

    const slotsLeft = Math.max(0, 5 - pickedFiles.length);
    const chosen = rawFiles.slice(0, slotsLeft);
    if (rawFiles.length > slotsLeft) {
      setSubmitError('Mỗi lần nộp tối đa 5 ảnh.');
    }

    const prevHashes = personalStats?.previousHashes || {};
    const added = [];
    for (const f of chosen) {
      const compressed = await compressImageToJpeg(f);
      const hash = await sha256File(compressed);
      const match = hash && prevHashes[hash] ? prevHashes[hash] : null;
      const oldMatchTitle =
        match && match.week_id !== currentWeek?.week_id ? match.week_title : null;
      added.push({
        file: compressed,
        previewUrl: URL.createObjectURL(compressed),
        oldMatchTitle,
      });
    }
    setPickedFiles((prev) => [...prev, ...added]);
  }

  function removePicked(idx) {
    setPickedFiles((prev) => {
      const target = prev[idx];
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((_, i) => i !== idx);
    });
  }

  async function handleSubmit() {
    if (!currentWeek || !pickedFiles.length) {
      setSubmitError('Hãy chọn ít nhất 1 ảnh minh chứng trước khi gửi.');
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      const res = await api.submitMyWeek(
        currentWeek.token,
        pickedFiles.map((p) => p.file),
        note.trim()
      );
      for (const p of pickedFiles) URL.revokeObjectURL(p.previewUrl);
      setPickedFiles([]);
      setDoneBanner({
        weekTitle: currentWeek.week_title,
        replaced: res.replaced,
        submission: res.submission,
      });
      notify(res.replaced ? 'Đã cập nhật ảnh bài nộp' : 'Đã nộp bài thành công', 'success');
      await loadAll();
      onSubmitted?.();
    } catch (err) {
      setSubmitError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleWithdraw(weekItem) {
    if (!window.confirm(`Rút (xóa) bài đã nộp của bạn ở đợt "${weekItem.week_title}"?`)) return;
    try {
      await api.withdrawMyWeek(weekItem.token);
      setDoneBanner(null);
      notify('Đã rút bài nộp. Bạn có thể nộp lại trước hạn.', 'success');
      await loadAll();
      onSubmitted?.();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleSendRequest(e) {
    e.preventDefault();
    if (!reqMsg.trim()) return;
    if (turnstileSitekey && !reqTurnstileToken) {
      notify('Vui lòng hoàn thành bước xác thực chống bot trước khi gửi yêu cầu.', 'error');
      return;
    }
    setSendingReq(true);
    try {
      await api.createRequest({
        type: reqType,
        weekId: reqType === 'info_fix' ? null : reqWeekId ? Number(reqWeekId) : null,
        message: reqMsg.trim(),
        'cf-turnstile-response': reqTurnstileToken,
      });
      setReqMsg('');
      notify('Đã gửi yêu cầu đến Cán bộ Đoàn', 'success');
      const reqRes = await api.getMyRequests();
      setMyRequests(reqRes.items);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSendingReq(false);
      setReqTurnstileToken('');
      setReqTurnstileReset((k) => k + 1);
    }
  }

  async function handleCancelRequest(id) {
    try {
      await api.deleteMyRequest(id);
      notify('Đã hủy yêu cầu', 'success');
      const reqRes = await api.getMyRequests();
      setMyRequests(reqRes.items);
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  const submittedCount = personalStats?.submittedCount ?? 0;
  const unsubmittedOpenCount = personalStats?.unsubmittedOpenCount ?? 0;
  const hasOldDuplicateWarning = pickedFiles.some((p) => Boolean(p.oldMatchTitle));
  const currentCountdown = currentWeek?.deadline ? formatCountdown(currentWeek.deadline, nowMs) : null;
  const pinnedAnnouncement = announcements.find((a) => a.is_pinned) || announcements[0] || null;

  const content = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', maxWidth: embedded ? 660 : 500, margin: '0 auto' }}>
      {/* Identity Card */}
      <div className="panel panel-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <span className="student-row-stt" style={{ width: 38, height: 38, fontSize: 14, background: 'var(--brand-soft)', color: 'var(--brand)' }}>
            {padStt(user.stt)}
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 16 }}>{user.full_name}</strong>
              <span className={user.role === 'officer' ? 'badge badge-brand' : 'badge badge-muted'}>
                {parseRoleLabel(user.role)}
              </span>
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink-secondary)', marginTop: 2 }}>
              {user.dob ? `Ngày sinh: ${formatDobVn(user.dob)} · ` : ''}
              Tài khoản: <strong className="tabular">{user.username}</strong>
            </div>
          </div>
        </div>
        {!embedded && (
          <button type="button" className="btn btn-sm" onClick={() => setShowChangePw(true)}>
            <KeyRound size={14} /> Đổi mật khẩu
          </button>
        )}
      </div>

      {/* Reminders */}
      {user.passwordIsDefault && !embedded && (
        <div className="student-alert student-alert-warning" style={{ fontSize: 13.5 }}>
          <span>
            Bạn đang dùng mật khẩu mặc định. Hãy bấm <strong>Đổi mật khẩu</strong> để bảo vệ tài khoản của mình.
          </span>
        </div>
      )}

      {!loading && unsubmittedOpenCount > 0 && activeTab !== 'submit' && (
        <div className="student-alert student-alert-danger" style={{ alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <span>
            Bạn còn <strong>{unsubmittedOpenCount} đợt</strong> đang mở chưa nộp bài.
          </span>
          <button type="button" className="btn btn-sm" onClick={() => setActiveTab('submit')}>
            Nộp ngay
          </button>
        </div>
      )}

      {/* Sub-tabs */}
      <div className="student-subtabs">
        <button
          type="button"
          className={`filter-pill student-subtab ${activeTab === 'submit' ? 'active' : ''}`}
          onClick={() => setActiveTab('submit')}
        >
          <Upload size={15} />
          <span>Nộp bài</span>
          {unsubmittedOpenCount > 0 && <span className="nav-count">{unsubmittedOpenCount}</span>}
        </button>
        <button
          type="button"
          className={`filter-pill student-subtab ${activeTab === 'history' ? 'active' : ''}`}
          onClick={() => setActiveTab('history')}
        >
          <History size={15} />
          <span>Lịch sử ({submittedCount}/{history.length})</span>
        </button>
        <button
          type="button"
          className={`filter-pill student-subtab ${activeTab === 'branch' ? 'active' : ''}`}
          onClick={() => setActiveTab('branch')}
        >
          <Bell size={15} />
          <span>Chi đoàn</span>
        </button>
      </div>

      {loading ? (
        <div className="student-card" style={{ textAlign: 'center', color: 'var(--ink-secondary)' }}>
          Đang tải dữ liệu...
        </div>
      ) : activeTab === 'submit' ? (
        history.length === 0 ? (
          <div className="student-card empty-state">
            <h3>Chưa có đợt nộp nào</h3>
            <p>Khi Cán bộ Đoàn tạo đợt nộp mới, đợt đó sẽ xuất hiện tại đây.</p>
          </div>
        ) : (
          currentWeek && (
            <>
              {/* Pinned announcement teaser on Submit tab */}
              {pinnedAnnouncement && !embedded && (
                <button
                  type="button"
                  className="pinned-teaser"
                  onClick={() => setActiveTab('branch')}
                >
                  <Pin size={14} style={{ flexShrink: 0, color: 'var(--brand)' }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, textAlign: 'left' }}>
                    <strong>{pinnedAnnouncement.title}</strong>
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--brand)', fontWeight: 600 }}>Xem</span>
                </button>
              )}

              <div className="student-card">
                {doneBanner && (
                  <div className="student-alert student-alert-success" style={{ flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
                        <span>
                          <strong>{doneBanner.replaced ? 'Đã thay ảnh thành công!' : 'Đã nộp thành công!'}</strong>{' '}
                          {doneBanner.weekTitle}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm btn-icon"
                        onClick={() => setDoneBanner(null)}
                        aria-label="Đóng"
                      >
                        <X size={14} />
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ alignSelf: 'flex-start' }}
                      onClick={() =>
                        setReceiptData({
                          weekTitle: doneBanner.weekTitle,
                          submission: doneBanner.submission,
                        })
                      }
                    >
                      <FileCheck2 size={14} /> Xem & tải biên nhận
                    </button>
                  </div>
                )}

                {history.length > 1 && (
                  <label className="field">
                    <span className="field-label">Chọn đợt nộp</span>
                    <select
                      className="select"
                      style={{ fontWeight: 600 }}
                      value={currentWeek.token}
                      onChange={(e) => {
                        setSelectedToken(e.target.value);
                        setDoneBanner(null);
                        for (const p of pickedFiles) URL.revokeObjectURL(p.previewUrl);
                        setPickedFiles([]);
                      }}
                    >
                      {history.map((h) => (
                        <option key={h.week_id} value={h.token}>
                          {h.week_title} {h.submission ? '(Đã nộp)' : h.canSubmit ? '(Chưa nộp)' : '(Đã khóa)'}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <div>
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>{currentWeek.week_title}</h2>
                    {currentCountdown && currentWeek.is_open && (
                      <span
                        className={
                          currentCountdown.expired
                            ? 'badge badge-danger'
                            : currentCountdown.urgent
                              ? 'badge badge-warning'
                              : 'badge badge-brand'
                        }
                      >
                        <Clock size={12} /> {currentCountdown.label}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 13.5, color: 'var(--ink-secondary)', marginTop: 4 }}>
                    {currentWeek.deadline ? `Hạn nộp: ${formatVnDateTime(currentWeek.deadline)}` : 'Chưa đặt hạn nộp'}
                  </div>
                </div>

                {/* Class progress bar (anonymous — no photos, no missing names) */}
                {currentWeek.class_progress && (
                  <div className="class-progress-mini">
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: 'var(--ink-secondary)', marginBottom: 5 }}>
                      <span>Tiến độ chung cả lớp</span>
                      <strong className="tabular" style={{ color: 'var(--brand)' }}>
                        {currentWeek.class_progress.submittedCount}/{currentWeek.class_progress.activeTotal} bạn ({currentWeek.class_progress.percent}%)
                      </strong>
                    </div>
                    <div className="progress-bar-track" style={{ height: 7 }}>
                      <div
                        className={`progress-bar-fill ${currentWeek.class_progress.percent === 100 ? 'complete' : ''}`}
                        style={{ width: `${currentWeek.class_progress.percent}%` }}
                      />
                    </div>
                    {currentWeek.top_early?.length > 0 && (
                      <div style={{ marginTop: 7, fontSize: 12, color: 'var(--ink-muted)', display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                        <Trophy size={13} color="#b47b00" />
                        <span>Nộp sớm:</span>
                        <span>
                          {currentWeek.top_early.map((t) => t.full_name).join(', ')}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {currentWeek.note && (
                  <div className="student-note-banner">{currentWeek.note}</div>
                )}

                {currentWeek.sample_photo_url && (
                  <div className="sample-student-card">
                    <div className="sample-student-label">Ảnh mẫu chụp đúng (bấm ảnh để phóng to)</div>
                    <button
                      type="button"
                      className="sample-student-thumb"
                      onClick={() =>
                        openLightbox(
                          [{ url: currentWeek.sample_photo_url, title: `Ảnh mẫu — ${currentWeek.week_title}` }],
                          0
                        )
                      }
                    >
                      <img src={currentWeek.sample_photo_url} alt="Ảnh mẫu chụp đúng" />
                    </button>
                  </div>
                )}

                {!currentWeek.canSubmit && (
                  <div className="student-alert student-alert-danger">
                    <Lock size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                    <span>
                      <strong>{!currentWeek.is_open ? 'Đợt nộp đã khóa.' : 'Đã hết hạn nộp.'}</strong>{' '}
                      Nếu cần nộp muộn, bạn hãy vào tab <strong>Chi đoàn</strong> để gửi yêu cầu xin gia hạn.
                    </span>
                  </div>
                )}

                {currentWeek.submission ? (
                  <div className="student-alert student-alert-success" style={{ flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700 }}>
                        <CheckCircle2 size={17} />
                        Đã nộp lúc {formatVnDateTime(currentWeek.submission.submitted_at)}
                      </span>
                      <span className="badge badge-muted">{parseSourceLabel(currentWeek.submission.source)}</span>
                    </div>

                    {currentWeek.submission.photos?.length > 0 && (
                      <div className="preview-grid" style={{ width: '100%' }}>
                        {currentWeek.submission.photos.map((p, idx) => (
                          <div key={p.id} className="preview-tile" style={{ cursor: 'zoom-in' }}>
                            <img
                              src={p.url}
                              alt="Ảnh đã nộp"
                              onClick={() =>
                                openLightbox(
                                  currentWeek.submission.photos.map((ph) => ({
                                    url: ph.url,
                                    title: `${currentWeek.week_title} — ${user.full_name}`,
                                  })),
                                  idx
                                )
                              }
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {currentWeek.submission.note && (
                      <div style={{ fontSize: 13.5, color: 'var(--ink)' }}>
                        Ghi chú: <strong>{currentWeek.submission.note}</strong>
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          setReceiptData({
                            weekTitle: currentWeek.week_title,
                            submission: currentWeek.submission,
                          })
                        }
                      >
                        <FileCheck2 size={14} /> Xem biên nhận
                      </button>
                      {currentWeek.canSubmit && (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger-outline"
                          onClick={() => handleWithdraw(currentWeek)}
                        >
                          <Trash2 size={14} /> Rút bài
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="student-alert student-alert-warning" style={{ alignItems: 'center' }}>
                    <Clock size={17} style={{ flexShrink: 0 }} />
                    <span>Bạn chưa nộp bài đợt này.</span>
                  </div>
                )}

                {currentWeek.canSubmit && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      hidden
                      onChange={handlePickPhotos}
                    />

                    {hasOldDuplicateWarning && (
                      <div className="student-alert student-alert-warning" style={{ fontSize: 13 }}>
                        <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                        <span>
                          Có ảnh trùng hệt với bài bạn đã nộp ở đợt trước (<strong>
                            {pickedFiles.find((p) => p.oldMatchTitle)?.oldMatchTitle}
                          </strong>). Hãy kiểm tra lại để tránh gửi nhầm ảnh cũ nhé!
                        </span>
                      </div>
                    )}

                    {pickedFiles.length > 0 && (
                      <div className="preview-grid">
                        {pickedFiles.map((p, idx) => (
                          <div key={p.previewUrl} className="preview-tile">
                            <img src={p.previewUrl} alt={`Ảnh chọn ${idx + 1}`} />
                            {p.oldMatchTitle && (
                              <span
                                className="badge badge-warning"
                                style={{ position: 'absolute', bottom: 6, left: 6, fontSize: 10.5 }}
                              >
                                Trùng ảnh cũ
                              </span>
                            )}
                            <button
                              type="button"
                              className="preview-remove"
                              onClick={() => removePicked(idx)}
                              aria-label="Xóa ảnh"
                            >
                              <X size={15} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {pickedFiles.length < 5 && (
                      <button
                        type="button"
                        className="upload-big-btn"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={submitting}
                      >
                        <Camera size={28} />
                        <span>
                          {pickedFiles.length > 0
                            ? 'Thêm ảnh khác'
                            : currentWeek.submission
                              ? 'Chụp hoặc chọn ảnh mới để thay'
                              : 'Chụp hoặc chọn ảnh minh chứng'}
                        </span>
                        <span style={{ fontSize: 12.5, fontWeight: 500, opacity: 0.85 }}>
                          Tối đa 5 ảnh ({pickedFiles.length}/5)
                        </span>
                      </button>
                    )}

                    <label className="field">
                      <span className="field-label">Ghi chú (không bắt buộc)</span>
                      <input
                        className="input"
                        type="text"
                        maxLength={200}
                        placeholder="Ví dụ: Em gửi lại ảnh rõ hơn..."
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </label>

                    {submitError && <div className="field-error">{submitError}</div>}

                    <button
                      type="button"
                      className="btn btn-primary btn-lg"
                      disabled={submitting || pickedFiles.length === 0}
                      onClick={handleSubmit}
                    >
                      <Send size={17} />
                      {submitting
                        ? 'Đang gửi ảnh...'
                        : currentWeek.submission
                          ? 'Nộp lại thay ảnh'
                          : 'Gửi bài nộp'}
                    </button>
                  </>
                )}
              </div>
            </>
          )
        )
      ) : activeTab === 'history' ? (
        /* History + Personal Stats & Streak */
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {personalStats && (
            <div className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, textAlign: 'center' }}>
                <div className="mini-stat">
                  <strong className="tabular" style={{ color: 'var(--brand)', fontSize: 22 }}>
                    {personalStats.percent}%
                  </strong>
                  <span>Hoàn thành</span>
                </div>
                <div className="mini-stat">
                  <strong className="tabular" style={{ color: 'var(--success)', fontSize: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                    <Flame size={18} /> {personalStats.currentStreak}
                  </strong>
                  <span>Chuỗi liên tiếp</span>
                </div>
                <div className="mini-stat">
                  <strong className="tabular" style={{ fontSize: 22 }}>
                    {personalStats.submittedCount}/{personalStats.totalWeeks}
                  </strong>
                  <span>Đợt đã nộp</span>
                </div>
              </div>

              {personalStats.badges?.length > 0 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                  {personalStats.badges.map((b) => (
                    <span key={b.id} className={`badge badge-${b.tone}`}>
                      <Award size={12} /> {b.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {history.length === 0 ? (
            <div className="panel empty-state">
              <p>Chưa có đợt nộp nào.</p>
            </div>
          ) : (
            history.map((item) => (
              <div key={item.week_id} className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15.5 }}>{item.week_title}</div>
                    {item.submission ? (
                      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 4, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                        <span className="badge badge-success">
                          <Check size={12} /> Đã nộp
                        </span>
                        <span className="tabular">{formatVnDateTime(item.submission.submitted_at)}</span>
                        <span className="badge badge-muted">{parseSourceLabel(item.submission.source)}</span>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                        <span className="badge badge-danger">
                          <Clock size={12} /> Chưa nộp
                        </span>
                        {item.deadline && (
                          <span className="tabular" style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                            Hạn {formatVnDateTime(item.deadline)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {item.submission && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          setReceiptData({
                            weekTitle: item.week_title,
                            submission: item.submission,
                          })
                        }
                      >
                        <FileCheck2 size={14} /> Biên nhận
                      </button>
                    )}
                    {item.canSubmit && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setSelectedToken(item.token);
                          setActiveTab('submit');
                        }}
                      >
                        {item.submission ? 'Đổi ảnh' : 'Nộp ngay'}
                      </button>
                    )}
                  </div>
                </div>

                {item.submission?.note && (
                  <div style={{ fontSize: 13.5, color: 'var(--ink-secondary)', background: 'var(--surface-subtle)', padding: '6px 10px', borderRadius: 'var(--radius-sm)' }}>
                    Ghi chú: <strong>{item.submission.note}</strong>
                  </div>
                )}

                {item.submission?.photos?.length > 0 && (
                  <div className="history-photos">
                    {item.submission.photos.map((p, idx) => (
                      <div key={p.id} className="history-photo-card">
                        <img
                          src={p.url}
                          alt={item.week_title}
                          onClick={() =>
                            openLightbox(
                              item.submission.photos.map((ph) => ({
                                url: ph.url,
                                title: `${item.week_title} — ${user.full_name}`,
                              })),
                              idx
                            )
                          }
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      ) : (
        /* Branch Hub tab for students: Announcements, Request form, Officer Directory */
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Announcements */}
          <section className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15.5 }}>
              <Bell size={16} color="var(--brand)" /> Thông báo Chi đoàn
            </div>
            {announcements.length === 0 ? (
              <div style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>Chưa có thông báo nào.</div>
            ) : (
              announcements.map((a) => (
                <div key={a.id} className={`announcement-item ${a.is_pinned ? 'pinned' : ''}`}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {a.is_pinned && <Pin size={13} color="var(--brand)" />}
                    <strong style={{ fontSize: 14.5 }}>{a.title}</strong>
                  </div>
                  <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--ink-secondary)', whiteSpace: 'pre-wrap' }}>
                    {a.content}
                  </p>
                  <div style={{ marginTop: 5, fontSize: 12, color: 'var(--ink-muted)' }}>
                    {a.author_name ? `${a.author_name} · ` : ''}{formatVnDateTime(a.created_at)}
                  </div>
                </div>
              ))
            )}
          </section>

          {/* Send Request */}
          <section className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15.5 }}>
              <MessageSquarePlus size={16} color="var(--brand)" /> Xin gia hạn / Báo sai thông tin
            </div>
            <form onSubmit={handleSendRequest} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label className="field">
                  <span className="field-label">Loại yêu cầu</span>
                  <select className="select" value={reqType} onChange={(e) => setReqType(e.target.value)}>
                    <option value="extension">Xin gia hạn / miễn</option>
                    <option value="info_fix">Báo sai họ tên / ngày sinh</option>
                    <option value="other">Hỗ trợ khác</option>
                  </select>
                </label>
                {reqType !== 'info_fix' && (
                  <label className="field">
                    <span className="field-label">Đợt nộp</span>
                    <select className="select" value={reqWeekId} onChange={(e) => setReqWeekId(e.target.value)}>
                      <option value="">Không chọn</option>
                      {history.map((h) => (
                        <option key={h.week_id} value={h.week_id}>
                          {h.week_title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <textarea
                className="textarea"
                placeholder={
                  reqType === 'info_fix'
                    ? 'Ví dụ: Ngày sinh đúng của em là 15/05/2009...'
                    : 'Nhập lý do ngắn gọn để Cán bộ Đoàn xem xét...'
                }
                value={reqMsg}
                onChange={(e) => setReqMsg(e.target.value)}
              />
              {turnstileSitekey && (
                <TurnstileWidget
                  sitekey={turnstileSitekey}
                  action="request"
                  resetKey={reqTurnstileReset}
                  onToken={setReqTurnstileToken}
                  onError={(msg) => notify(msg, 'error')}
                />
              )}
              <button
                type="submit"
                className="btn btn-primary"
                disabled={sendingReq || !reqMsg.trim() || (Boolean(turnstileSitekey) && !reqTurnstileToken)}
              >
                <Send size={15} /> {sendingReq ? 'Đang gửi...' : 'Gửi yêu cầu'}
              </button>
            </form>

            {myRequests.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-secondary)' }}>
                  Yêu cầu bạn đã gửi ({myRequests.length})
                </div>
                {myRequests.map((r) => {
                  const stMeta = parseRequestStatusMeta(r.status);
                  return (
                    <div key={r.id} className="request-item">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span className={`badge ${stMeta.cls}`}>{stMeta.label}</span>
                          <strong style={{ fontSize: 13 }}>{parseRequestTypeLabel(r.type)}</strong>
                          {r.week_title && (
                            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>· {r.week_title}</span>
                          )}
                        </div>
                        {r.status === 'pending' && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm btn-icon"
                            onClick={() => handleCancelRequest(r.id)}
                            title="Hủy yêu cầu"
                            aria-label="Hủy yêu cầu"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                      <div style={{ fontSize: 13.5, color: 'var(--ink)' }}>{r.message}</div>
                      {r.officer_reply && (
                        <div style={{ fontSize: 13, color: 'var(--brand)', background: 'var(--brand-soft)', padding: '6px 9px', borderRadius: 'var(--radius-sm)' }}>
                          Phản hồi: <strong>{r.officer_reply}</strong>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Officer Directory */}
          <section className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15.5 }}>
              <Users size={16} color="var(--brand)" /> Liên hệ Cán bộ Đoàn
            </div>
            {officers.map((o) => (
              <div key={o.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 0', borderBottom: '1px solid #f1f5f9' }}>
                <span className="student-row-stt" style={{ width: 32, height: 32, fontSize: 12, background: 'var(--brand-soft)', color: 'var(--brand)' }}>
                  {padStt(o.stt)}
                </span>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                    {o.full_name} <span className="badge badge-brand" style={{ fontSize: 11 }}>Cán bộ Đoàn</span>
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--ink-secondary)', marginTop: 2 }}>
                    {o.contact || 'Liên hệ trực tiếp trên lớp hoặc nhóm Zalo Chi đoàn.'}
                  </div>
                </div>
              </div>
            ))}
          </section>
        </div>
      )}

      {showChangePw && (
        <ChangePasswordModal
          onClose={() => setShowChangePw(false)}
          onChanged={onUserUpdated}
          notify={notify}
        />
      )}

      {receiptData && (
        <ReceiptModal
          className={className}
          user={user}
          weekTitle={receiptData.weekTitle}
          submission={receiptData.submission}
          onClose={() => setReceiptData(null)}
        />
      )}

      {lightbox && (
        <Lightbox
          images={lightbox.images}
          index={lightbox.index}
          onClose={() => setLightbox(null)}
          onChangeIndex={(nextIdx) => setLightbox((prev) => ({ ...prev, index: nextIdx }))}
        />
      )}
    </div>
  );

  if (embedded) return content;

  return (
    <div className="student-shell">
      <div className="student-container" style={{ maxWidth: 520 }}>
        <header className="student-header" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
            <LogoMark size={46} />
            <div className="student-header-text">
              <h1 style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                Trạm Minh Chứng <span className="brand-abbr">TMC</span>
              </h1>
              <p>Lớp {className} · YouthProof</p>
            </div>
          </div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onLogout} title="Đăng xuất">
            <LogOut size={15} /> Thoát
          </button>
        </header>
        {content}
      </div>
    </div>
  );
}

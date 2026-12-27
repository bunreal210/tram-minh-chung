import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  ClipboardList,
  LogOut,
  Settings,
  Upload,
  Users,
} from 'lucide-react';
import { api } from '../api';
import { LogoMark } from './Icons';
import { Lightbox } from './Lightbox';
import { WeekBoardView } from './WeekBoardView';
import { StatsView } from './StatsView';
import { BranchHubView } from './BranchHubView';
import { RosterView } from './RosterView';
import { MySubmissionsView } from './MySubmissionsView';
import { SettingsView } from './SettingsView';
import { WeekModal } from './WeekModal';
import { StudentProfileDrawer } from './StudentProfileDrawer';

export function TeacherApp({ user, className, initialToken, turnstileSitekey = '', onClassNameUpdated, onUserUpdated, onLogout, notify }) {
  const [tab, setTab] = useState(initialToken ? 'mine' : 'board'); // board | stats | roster | mine | settings
  const [weeks, setWeeks] = useState([]);
  const [selectedWeekId, setSelectedWeekId] = useState(null);
  const [board, setBoard] = useState(null);
  const [boardLoading, setBoardLoading] = useState(false);
  const [students, setStudents] = useState([]);
  const [totalWeeks, setTotalWeeks] = useState(0);
  const [statsVersion, setStatsVersion] = useState(0);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);

  const [weekModal, setWeekModal] = useState(null);
  const [profileStudentId, setProfileStudentId] = useState(null);
  const [lightbox, setLightbox] = useState(null);

  const loadWeeks = useCallback(async (preferId) => {
    const res = await api.getWeeks();
    setWeeks(res.weeks);
    setSelectedWeekId((curr) => {
      if (preferId && res.weeks.some((w) => w.id === preferId)) return preferId;
      if (curr && res.weeks.some((w) => w.id === curr)) return curr;
      return res.weeks[0]?.id ?? null;
    });
    return res.weeks;
  }, []);

  const loadBoard = useCallback(async (weekId) => {
    if (!weekId) {
      setBoard(null);
      return;
    }
    setBoardLoading(true);
    try {
      const res = await api.getWeekBoard(weekId);
      setBoard(res);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBoardLoading(false);
    }
  }, [notify]);

  const loadStudents = useCallback(async () => {
    const res = await api.getStudents();
    setStudents(res.students);
    setTotalWeeks(res.totalWeeks);
  }, []);

  useEffect(() => {
    loadWeeks();
    loadStudents();
    api
      .getAllRequests()
      .then((res) => setPendingRequestsCount(res.pendingCount || 0))
      .catch(() => {});
  }, [loadWeeks, loadStudents]);

  useEffect(() => {
    if (!selectedWeekId) return;
    loadBoard(selectedWeekId);
  }, [selectedWeekId, loadBoard]);

  async function handleSaveWeek(payload, sampleOpts = {}) {
    let targetWeekId;
    if (weekModal?.mode === 'edit' && weekModal.week) {
      await api.updateWeek(weekModal.week.id, payload);
      targetWeekId = weekModal.week.id;
    } else {
      const res = await api.createWeek(payload);
      targetWeekId = res.week.id;
    }

    if (sampleOpts.sampleFile) {
      await api.uploadWeekSamplePhoto(targetWeekId, sampleOpts.sampleFile);
    } else if (sampleOpts.removeExistingSample && weekModal?.mode === 'edit') {
      await api.deleteWeekSamplePhoto(targetWeekId);
    }

    notify(weekModal?.mode === 'edit' ? 'Đã cập nhật đợt nộp' : 'Đã tạo đợt nộp mới', 'success');
    setWeekModal(null);
    await loadWeeks(targetWeekId);
    await loadBoard(targetWeekId);
    setStatsVersion((v) => v + 1);
    if (weekModal?.mode !== 'edit') setTab('board');
  }

  async function handleRefreshAll(opts = {}) {
    const updatedWeeks = await loadWeeks(opts.weekDeleted ? null : selectedWeekId);
    const nextId = opts.weekDeleted ? updatedWeeks[0]?.id : selectedWeekId;
    if (nextId) {
      await loadBoard(nextId);
    } else {
      setBoard(null);
    }
    loadStudents();
    setStatsVersion((v) => v + 1);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <LogoMark size={44} />
            <div className="brand-text">
              <span className="brand-title">
                Trạm Minh Chứng <span className="brand-abbr">TMC</span>
              </span>
              <span className="brand-sub">Lớp {className} · Cán bộ Đoàn</span>
            </div>
          </div>

          <nav className="nav-tabs" aria-label="Điều hướng chính">
            <button
              type="button"
              className={`nav-tab ${tab === 'board' ? 'active' : ''}`}
              onClick={() => setTab('board')}
            >
              <ClipboardList size={16} /> Bảng tuần
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === 'stats' ? 'active' : ''}`}
              onClick={() => setTab('stats')}
            >
              <BarChart3 size={16} /> Thống kê
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === 'branch' ? 'active' : ''}`}
              onClick={() => setTab('branch')}
            >
              <Bell size={16} /> Chi đoàn
              {pendingRequestsCount > 0 && <span className="nav-count">{pendingRequestsCount}</span>}
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === 'roster' ? 'active' : ''}`}
              onClick={() => setTab('roster')}
            >
              <Users size={16} /> Danh sách lớp
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === 'mine' ? 'active' : ''}`}
              onClick={() => setTab('mine')}
            >
              <Upload size={16} /> Bài của tôi
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === 'settings' ? 'active' : ''}`}
              onClick={() => setTab('settings')}
            >
              <Settings size={16} /> Cài đặt
            </button>
          </nav>

          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onLogout}
            title="Đăng xuất"
          >
            <LogOut size={15} />
            <span className="hide-mobile">Đăng xuất</span>
          </button>
        </div>
      </header>

      {/* Thumb-friendly bottom navigation for phones */}
      <nav className="mobile-bottom-nav" aria-label="Điều hướng di động">
        <button
          type="button"
          className={`mbn-item ${tab === 'board' ? 'active' : ''}`}
          onClick={() => setTab('board')}
        >
          <ClipboardList size={20} />
          <span>Bảng tuần</span>
        </button>
        <button
          type="button"
          className={`mbn-item ${tab === 'stats' ? 'active' : ''}`}
          onClick={() => setTab('stats')}
        >
          <BarChart3 size={20} />
          <span>Thống kê</span>
        </button>
        <button
          type="button"
          className={`mbn-item ${tab === 'branch' ? 'active' : ''}`}
          onClick={() => setTab('branch')}
        >
          <Bell size={20} />
          <span>Chi đoàn</span>
          {pendingRequestsCount > 0 && <span className="mbn-badge">{pendingRequestsCount}</span>}
        </button>
        <button
          type="button"
          className={`mbn-item ${tab === 'roster' ? 'active' : ''}`}
          onClick={() => setTab('roster')}
        >
          <Users size={20} />
          <span>Lớp học</span>
        </button>
        <button
          type="button"
          className={`mbn-item ${tab === 'mine' ? 'active' : ''}`}
          onClick={() => setTab('mine')}
        >
          <Upload size={20} />
          <span>Cá nhân</span>
        </button>
        <button
          type="button"
          className={`mbn-item ${tab === 'settings' ? 'active' : ''}`}
          onClick={() => setTab('settings')}
        >
          <Settings size={20} />
          <span>Cài đặt</span>
        </button>
      </nav>

      <main className="page-main">
        {tab === 'board' && (
          <WeekBoardView
            weeks={weeks}
            selectedWeekId={selectedWeekId}
            onSelectWeek={setSelectedWeekId}
            board={board}
            loading={boardLoading}
            onRefresh={handleRefreshAll}
            onCreateWeek={() => setWeekModal({ mode: 'create' })}
            onEditWeek={(week) => setWeekModal({ mode: 'edit', week })}
            onOpenStudent={(id) => setProfileStudentId(id)}
            onOpenLightbox={(images, index) => setLightbox({ images, index })}
            notify={notify}
          />
        )}

        {tab === 'stats' && (
          <StatsView
            refreshKey={statsVersion}
            onOpenStudent={(id) => setProfileStudentId(id)}
            notify={notify}
          />
        )}

        {tab === 'branch' && (
          <BranchHubView
            user={user}
            onUserUpdated={onUserUpdated}
            onPendingCountChanged={setPendingRequestsCount}
            notify={notify}
          />
        )}

        {tab === 'roster' && (
          <RosterView
            className={className}
            students={students}
            totalWeeks={totalWeeks}
            currentUserId={user.id}
            onRefresh={handleRefreshAll}
            onOpenStudent={(id) => setProfileStudentId(id)}
            notify={notify}
          />
        )}

        {tab === 'mine' && (
          <MySubmissionsView
            user={user}
            className={className}
            focusToken={initialToken}
            turnstileSitekey={turnstileSitekey}
            embedded
            onUserUpdated={onUserUpdated}
            onSubmitted={handleRefreshAll}
            onOpenLightboxExternal={(images, index) => setLightbox({ images, index })}
            notify={notify}
          />
        )}

        {tab === 'settings' && (
          <SettingsView
            className={className}
            user={user}
            onClassNameUpdated={(nextName) => {
              onClassNameUpdated(nextName);
              if (selectedWeekId) loadBoard(selectedWeekId);
            }}
            onUserUpdated={onUserUpdated}
            notify={notify}
          />
        )}
      </main>

      {weekModal && (
        <WeekModal
          initialWeek={weekModal.mode === 'edit' ? weekModal.week : null}
          onClose={() => setWeekModal(null)}
          onSave={handleSaveWeek}
        />
      )}

      {profileStudentId && (
        <StudentProfileDrawer
          studentId={profileStudentId}
          onClose={() => setProfileStudentId(null)}
          onChanged={handleRefreshAll}
          onOpenLightbox={(images, index) => setLightbox({ images, index })}
          notify={notify}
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
}

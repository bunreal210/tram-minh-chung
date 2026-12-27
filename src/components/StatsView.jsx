import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  FileSpreadsheet,
  Minus,
  Search,
  X,
} from 'lucide-react';
import { api } from '../api';
import { formatDobVn, normalizeSearch, padStt } from '../utils';

export function StatsView({ refreshKey, onOpenStudent, notify }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showInactive, setShowInactive] = useState(false);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('stt'); // stt | missing | percent_desc

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getSummaryStats();
      setData(res);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = normalizeSearch(search);
    const filtered = data.rows.filter((r) => {
      if (!showInactive && r.student_status === 'inactive') return false;
      if (q) {
        const hay = normalizeSearch(`${padStt(r.stt)} ${r.stt} ${r.full_name} ${formatDobVn(r.dob)}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'missing') {
      return [...filtered].sort((a, b) => b.missingCount - a.missingCount || a.stt - b.stt);
    }
    if (sortBy === 'percent_desc') {
      return [...filtered].sort((a, b) => b.percent - a.percent || a.stt - b.stt);
    }
    return filtered;
  }, [data, showInactive, search, sortBy]);

  if (loading) {
    return (
      <div className="panel empty-state">
        <p>Đang tổng hợp dữ liệu các đợt...</p>
      </div>
    );
  }

  if (!data || !data.weeks.length) {
    return (
      <div className="panel empty-state" style={{ padding: '56px 20px' }}>
        <h3>Chưa có đợt nộp nào để thống kê</h3>
        <p>Hãy tạo ít nhất một đợt nộp ở tab Bảng tuần để xem ma trận tổng hợp theo tuần.</p>
      </div>
    );
  }

  const { overall, weeks } = data;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em' }}>
            Thống kê tổng hợp
          </h1>
          <p style={{ margin: '3px 0 0', fontSize: 14, color: 'var(--ink-secondary)' }}>
            Ma trận theo dõi nộp bài qua <strong className="tabular">{overall.totalWeeks}</strong> đợt của lớp {data.className}.
          </p>
        </div>

        <a
          href="/api/stats/export/excel"
          className="btn btn-primary"
          style={{ textDecoration: 'none' }}
        >
          <FileSpreadsheet size={16} /> Xuất Excel tổng hợp
        </a>
      </div>

      {/* KPI Strip */}
      <div className="stats-kpi-grid">
        <div className="kpi-tile">
          <div className="kpi-label">Tỷ lệ hoàn thành trung bình</div>
          <div className="kpi-value" style={{ color: 'var(--brand)' }}>{overall.avgPercent}%</div>
          <div className="kpi-sub">Trên {overall.activeTotal} học sinh đang học</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Nộp đủ tất cả đợt</div>
          <div className="kpi-value" style={{ color: 'var(--success)' }}>{overall.fullCount}</div>
          <div className="kpi-sub">Đạt 100% ({overall.totalWeeks}/{overall.totalWeeks} đợt)</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Thiếu từ 2 đợt trở lên</div>
          <div className="kpi-value" style={{ color: overall.chronicMissingCount > 0 ? 'var(--danger)' : 'var(--ink)' }}>
            {overall.chronicMissingCount}
          </div>
          <div className="kpi-sub">Cần nhắc nhở riêng</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Lượt cảnh báo trùng ảnh</div>
          <div className="kpi-value" style={{ color: overall.totalDuplicates > 0 ? 'var(--warning)' : 'var(--ink)' }}>
            {overall.totalDuplicates}
          </div>
          <div className="kpi-sub">Kiểm tra theo mã SHA-256</div>
        </div>
      </div>

      {/* Matrix Panel */}
      <section className="panel">
        <div className="table-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="filter-pills">
              <button
                type="button"
                className={`filter-pill ${!showInactive ? 'active' : ''}`}
                onClick={() => setShowInactive(false)}
              >
                Đang học <span className="tabular">{overall.activeTotal}</span>
              </button>
              {overall.inactiveCount > 0 && (
                <button
                  type="button"
                  className={`filter-pill ${showInactive ? 'active' : ''}`}
                  onClick={() => setShowInactive(true)}
                >
                  Tất cả <span className="tabular">{data.rows.length}</span>
                </button>
              )}
            </div>

            <select
              className="select"
              style={{ width: 'auto', minHeight: 34, fontSize: 13.5, padding: '4px 10px' }}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              aria-label="Sắp xếp theo"
            >
              <option value="stt">Sắp xếp: STT</option>
              <option value="missing">Thiếu nhiều nhất trước</option>
              <option value="percent_desc">Tỷ lệ cao → thấp</option>
            </select>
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

        <div className="matrix-scroll">
          <table className="ledger-table matrix-table">
            <thead>
              <tr>
                <th className="sticky-col sticky-stt" style={{ width: 52 }}>STT</th>
                <th className="sticky-col sticky-name">Họ và tên</th>
                {weeks.map((w) => (
                  <th key={w.id} style={{ textAlign: 'center', minWidth: 96 }} title={w.title}>
                    <div>{w.shortTitle}</div>
                    <div className="tabular" style={{ fontSize: 11, fontWeight: 500, color: 'var(--ink-muted)' }}>
                      {w.submittedCount}/{w.activeTotal} ({w.percent}%)
                    </div>
                  </th>
                ))}
                <th style={{ textAlign: 'center', width: 76 }}>Đã nộp</th>
                <th style={{ textAlign: 'center', width: 76 }}>Thiếu</th>
                <th style={{ textAlign: 'center', width: 84 }}>Tỷ lệ</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isInactive = r.student_status === 'inactive';
                return (
                  <tr key={r.student_id} className={isInactive ? 'row-inactive' : undefined}>
                    <td className="sticky-col sticky-stt tabular" style={{ color: 'var(--ink-muted)', fontWeight: 600 }}>
                      {padStt(r.stt)}
                    </td>
                    <td className="sticky-col sticky-name">
                      <button
                        type="button"
                        className="student-name-btn"
                        onClick={() => onOpenStudent(r.student_id)}
                      >
                        {r.full_name}
                      </button>
                      {(r.duplicate_name || r.dob) && (
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }} className="tabular">
                          {r.dob ? formatDobVn(r.dob) : ''}
                          {r.duplicate_name && (
                            <span style={{ color: 'var(--warning)', fontWeight: 600, marginLeft: r.dob ? 5 : 0 }}>
                              · Trùng tên
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    {weeks.map((w) => {
                      const cell = r.cells[w.id];
                      if (isInactive) {
                        return (
                          <td key={w.id} style={{ textAlign: 'center' }}>
                            <span className="matrix-dot matrix-na" title="Nghỉ học">
                              <Minus size={13} />
                            </span>
                          </td>
                        );
                      }
                      if (cell?.submitted) {
                        return (
                          <td key={w.id} style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              className={`matrix-dot ${cell.duplicate_photo ? 'matrix-dup' : 'matrix-ok'}`}
                              title={cell.duplicate_photo ? 'Đã nộp (có cảnh báo trùng ảnh) — bấm xem hồ sơ' : 'Đã nộp — bấm xem hồ sơ'}
                              onClick={() => onOpenStudent(r.student_id)}
                            >
                              {cell.duplicate_photo ? <AlertTriangle size={13} /> : <Check size={14} strokeWidth={2.6} />}
                            </button>
                          </td>
                        );
                      }
                      return (
                        <td key={w.id} style={{ textAlign: 'center' }}>
                          <button
                            type="button"
                            className="matrix-dot matrix-miss"
                            title="Chưa nộp — bấm xem hồ sơ"
                            onClick={() => onOpenStudent(r.student_id)}
                          >
                            <X size={13} strokeWidth={2.5} />
                          </button>
                        </td>
                      );
                    })}
                    <td className="tabular" style={{ textAlign: 'center', fontWeight: 600 }}>
                      {isInactive ? '—' : r.submittedCount}
                    </td>
                    <td className="tabular" style={{ textAlign: 'center', fontWeight: 600, color: !isInactive && r.missingCount > 0 ? 'var(--danger)' : 'var(--ink-muted)' }}>
                      {isInactive ? '—' : r.missingCount}
                    </td>
                    <td className="tabular" style={{ textAlign: 'center' }}>
                      {isInactive ? (
                        <span className="badge badge-muted">Nghỉ</span>
                      ) : (
                        <span
                          className={
                            r.percent === 100
                              ? 'badge badge-success'
                              : r.percent < 60
                                ? 'badge badge-danger'
                                : 'badge badge-brand'
                          }
                        >
                          {r.percent}%
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="matrix-legend">
          <span><span className="matrix-dot matrix-ok"><Check size={11} strokeWidth={2.6} /></span> Đã nộp</span>
          <span><span className="matrix-dot matrix-dup"><AlertTriangle size={11} /></span> Đã nộp (trùng ảnh)</span>
          <span><span className="matrix-dot matrix-miss"><X size={11} strokeWidth={2.5} /></span> Chưa nộp</span>
          <span><span className="matrix-dot matrix-na"><Minus size={11} /></span> Nghỉ học</span>
        </div>
      </section>
    </div>
  );
}

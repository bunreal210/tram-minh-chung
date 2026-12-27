import { useEffect } from 'react';
import { CheckCircle2, Download, X } from 'lucide-react';
import { formatDobVn, formatVnDateTime, padStt, parseSourceLabel } from '../utils';

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function ReceiptModal({ className, user, weekTitle, submission, onClose }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function downloadReceiptPng() {
    const canvas = document.createElement('canvas');
    canvas.width = 760;
    canvas.height = 680;
    const ctx = canvas.getContext('2d');

    // Background
    ctx.fillStyle = '#F4F7FB';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Card
    ctx.fillStyle = '#FFFFFF';
    drawRoundedRect(ctx, 40, 36, 680, 608, 24);
    ctx.fill();
    ctx.strokeStyle = '#DCE3EE';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Header bar
    ctx.save();
    drawRoundedRect(ctx, 40, 36, 680, 128, 24);
    ctx.clip();
    ctx.fillStyle = '#0052A5';
    ctx.fillRect(40, 36, 680, 128);
    ctx.restore();
    ctx.fillStyle = '#0052A5';
    ctx.fillRect(40, 140, 680, 24);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 28px "Be Vietnam Pro", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('BIÊN NHẬN NỘP MINH CHỨNG', 380, 96);
    ctx.font = '500 18px "Be Vietnam Pro", Arial, sans-serif';
    ctx.fillStyle = '#DCEBFF';
    ctx.fillText(`Trạm Minh Chứng (TMC) · YouthProof · Lớp ${className}`, 380, 130);

    // Green badge
    ctx.fillStyle = '#E8F6EE';
    drawRoundedRect(ctx, 250, 192, 260, 44, 22);
    ctx.fill();
    ctx.fillStyle = '#137A4B';
    ctx.font = 'bold 19px "Be Vietnam Pro", Arial, sans-serif';
    ctx.fillText('✓  ĐÃ XÁC NHẬN NỘP', 380, 221);

    // Detail rows
    const rows = [
      ['Đợt nộp', weekTitle],
      ['Học sinh', `${padStt(user.stt)}. ${user.full_name}`],
      ['Ngày sinh', user.dob ? formatDobVn(user.dob) : 'Chưa cập nhật'],
      ['Tài khoản', user.username],
      ['Giờ nộp', formatVnDateTime(submission.submitted_at)],
      ['Nguồn nộp', parseSourceLabel(submission.source)],
      ['Số lượng ảnh', `${submission.photos?.length || 0} ảnh`],
    ];

    ctx.textAlign = 'left';
    let y = 290;
    for (const [label, value] of rows) {
      ctx.fillStyle = '#64748B';
      ctx.font = '600 17px "Be Vietnam Pro", Arial, sans-serif';
      ctx.fillText(label, 84, y);
      ctx.fillStyle = '#0F1B2D';
      ctx.font = '700 18px "Be Vietnam Pro", Arial, sans-serif';
      ctx.textAlign = 'right';
      const clipped = String(value).length > 34 ? `${String(value).slice(0, 33)}…` : String(value);
      ctx.fillText(clipped, 676, y);
      ctx.textAlign = 'left';

      ctx.strokeStyle = '#EDF1F7';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(84, y + 14);
      ctx.lineTo(676, y + 14);
      ctx.stroke();
      y += 42;
    }

    // Code strip
    ctx.fillStyle = '#EAF2FC';
    drawRoundedRect(ctx, 84, 578, 592, 46, 12);
    ctx.fill();
    ctx.fillStyle = '#003B78';
    ctx.font = 'bold 17px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`MÃ BIÊN NHẬN: ${submission.receipt_code}`, 380, 608);

    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `Bien_nhan_${submission.receipt_code}.png`;
    a.click();
  }

  return (
    <div className="backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
        <div className="modal-header">
          <h2>Biên nhận nộp bài</h2>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Đóng">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 14 }}>
          <div className="receipt-card">
            <div className="receipt-banner">
              <CheckCircle2 size={26} />
              <div>
                <strong>Đã xác nhận nộp bài</strong>
                <div style={{ fontSize: 12.5, opacity: 0.9 }}>Lớp {className}</div>
              </div>
            </div>

            <div className="receipt-rows">
              <div className="receipt-row">
                <span>Đợt nộp</span>
                <strong>{weekTitle}</strong>
              </div>
              <div className="receipt-row">
                <span>Học sinh</span>
                <strong>{padStt(user.stt)}. {user.full_name}</strong>
              </div>
              <div className="receipt-row">
                <span>Ngày sinh</span>
                <strong className="tabular">{user.dob ? formatDobVn(user.dob) : '—'}</strong>
              </div>
              <div className="receipt-row">
                <span>Tài khoản</span>
                <strong className="tabular">{user.username}</strong>
              </div>
              <div className="receipt-row">
                <span>Giờ nộp</span>
                <strong className="tabular">{formatVnDateTime(submission.submitted_at)}</strong>
              </div>
              <div className="receipt-row">
                <span>Số ảnh</span>
                <strong className="tabular">{submission.photos?.length || 0} ảnh</strong>
              </div>
            </div>

            <div className="receipt-code">
              Mã biên nhận: <span>{submission.receipt_code}</span>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Đóng
          </button>
          <button type="button" className="btn btn-primary" onClick={downloadReceiptPng}>
            <Download size={15} /> Tải ảnh biên nhận
          </button>
        </div>
      </div>
    </div>
  );
}

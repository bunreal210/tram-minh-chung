export function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export function normalizeSearch(str) {
  return stripAccents(str)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function padStt(stt) {
  const n = Math.max(0, Number.parseInt(stt, 10) || 0);
  return String(n).padStart(2, '0');
}

export function formatDobVn(dobIso) {
  if (!dobIso) return '';
  const m = String(dobIso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return String(dobIso);
}

export function previewDefaultUsername(className, fullName, dobIso) {
  const clsPart = stripAccents(className || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const namePart = stripAccents(fullName || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  let dobPart = '';
  if (dobIso) {
    const m = String(dobIso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) dobPart = `${m[3]}${m[2]}`;
  }
  return `${clsPart}${namePart}${dobPart}`.slice(0, 60) || `${clsPart || 'hs'}`;
}

export function formatVnDateTime(isoStr) {
  if (!isoStr) return '';
  const date = new Date(isoStr);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour12: false,
  }).formatToParts(date);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  return `${map.hour}:${map.minute} ${map.day}/${map.month}/${map.year}`;
}

export function formatVnShortTime(isoStr) {
  if (!isoStr) return '';
  const date = new Date(isoStr);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  return `${map.hour}:${map.minute} ${map.day}/${map.month}`;
}

export function toDatetimeLocalValue(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function parseSourceLabel(source) {
  if (source === 'student') return 'Tự nộp';
  if (source === 'officer' || source === 'teacher_manual' || source === 'teacher_zalo') {
    return 'Cán bộ Đoàn gắn';
  }
  return 'Khác';
}

export function parseRoleLabel(role) {
  return role === 'officer' ? 'Cán bộ Đoàn' : 'Học sinh';
}

export async function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    document.execCommand('copy');
    return true;
  } finally {
    document.body.removeChild(textarea);
  }
}

export async function compressImageToJpeg(file, maxEdge = 1800, quality = 0.85) {
  if (!file || !file.type.startsWith('image/')) return file;
  if (file.type === 'image/heic' || file.type === 'image/heif') return file;

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxEdge || height > maxEdge) {
          const ratio = Math.min(maxEdge / width, maxEdge / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob) {
              resolve(file);
              return;
            }
            const baseName = (file.name || 'anh').replace(/\.[^.]+$/, '');
            const jpegFile = new File([blob], `${baseName}.jpg`, {
              type: 'image/jpeg',
              lastModified: Date.now(),
            });
            resolve(jpegFile);
          },
          'image/jpeg',
          quality
        );
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

export function buildMissingReminderText({ className, week, missingStudents, publicUrl }) {
  const lines = [];
  lines.push(`Nhắc nộp bài ${week.title} (Lớp ${className})`);
  if (week.deadline) {
    lines.push(`Hạn nộp: ${formatVnDateTime(week.deadline)}`);
  }
  lines.push(`Hiện còn ${missingStudents.length} bạn chưa nộp:`);
  missingStudents.forEach((s, idx) => {
    const dobPart = s.duplicate_name && s.dob ? ` (Ngày sinh: ${formatDobVn(s.dob)})` : '';
    lines.push(`${idx + 1}. ${s.full_name}${dobPart}`);
  });
  if (publicUrl) {
    lines.push('');
    lines.push(`Link nộp (đăng nhập bằng tài khoản riêng): ${publicUrl}`);
  }
  return lines.join('\n');
}

export function buildGroupShareText({ className, week, publicUrl }) {
  const lines = [];
  lines.push(`[Lớp ${className}] ${week.title}`);
  if (week.deadline) {
    lines.push(`Hạn nộp: ${formatVnDateTime(week.deadline)}`);
  }
  if (week.note) {
    lines.push(`Yêu cầu: ${week.note}`);
  }
  lines.push(`Link nộp bài: ${publicUrl}`);
  lines.push('Mọi người đăng nhập bằng tài khoản cá nhân để nộp và xem lại lịch sử bài đã nộp.');
  return lines.join('\n');
}

export async function sha256File(file) {
  if (!window.crypto?.subtle || !file) return null;
  try {
    const buf = await file.arrayBuffer();
    const digest = await window.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

export function formatCountdown(deadlineIso, nowMs = Date.now()) {
  if (!deadlineIso) return null;
  const target = new Date(deadlineIso).getTime();
  if (Number.isNaN(target)) return null;
  const diff = target - nowMs;
  if (diff <= 0) {
    return { expired: true, urgent: false, label: 'Đã hết hạn' };
  }
  const totalMinutes = Math.floor(diff / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;

  if (days >= 2) {
    return { expired: false, urgent: false, label: `Còn ${days} ngày ${hours} giờ` };
  }
  if (days === 1) {
    return { expired: false, urgent: false, label: `Còn 1 ngày ${hours} giờ` };
  }
  if (hours >= 1) {
    return { expired: false, urgent: hours < 6, label: `Còn ${hours} giờ ${mins} phút` };
  }
  return { expired: false, urgent: true, label: `Còn ${Math.max(1, mins)} phút` };
}

export function parseRequestTypeLabel(type) {
  if (type === 'extension') return 'Xin gia hạn / miễn';
  if (type === 'info_fix') return 'Báo sai thông tin';
  return 'Hỗ trợ khác';
}

export function parseRequestStatusMeta(status) {
  if (status === 'resolved') return { label: 'Đã xử lý', cls: 'badge-success' };
  if (status === 'rejected') return { label: 'Từ chối', cls: 'badge-danger' };
  return { label: 'Chờ xử lý', cls: 'badge-warning' };
}

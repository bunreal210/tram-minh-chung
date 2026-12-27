const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function normalizeSearch(str) {
  return stripAccents(str)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function padStt(stt) {
  const n = Math.max(0, Number.parseInt(stt, 10) || 0);
  return String(n).padStart(2, '0');
}

function slugifyDash(str) {
  return (
    stripAccents(str)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'dot-nop'
  );
}

function formatStudentFileBase(stt, fullName) {
  const cleanName = stripAccents(fullName)
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .replace(/\s+/g, '_');
  return `${padStt(stt)}_${cleanName || 'Hoc_Sinh'}`;
}

function getWeekFolderName(weekId, title) {
  return `${weekId}-${slugifyDash(title)}`;
}

function getStudentFolderName(stt, fullName) {
  return formatStudentFileBase(stt, fullName);
}

function generateToken(byteLength = 6) {
  return (
    crypto
      .randomBytes(byteLength)
      .toString('base64url')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 10)
      .toLowerCase() || crypto.randomBytes(6).toString('hex')
  );
}

function formatDobVn(dobIso) {
  if (!dobIso) return '';
  const m = String(dobIso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return String(dobIso);
}

function dobToDefaultPassword(dobIso) {
  if (!dobIso) return '123456';
  const m = String(dobIso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}${m[2]}${m[1]}`;
  return '123456';
}

function parseDobToIso(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const mo = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${mo}-${d}`;
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 1000 && raw < 80000) {
    // Excel serial date (epoch 1899-12-30)
    const utcMs = Math.round((raw - 25569) * 86400 * 1000);
    const dt = new Date(utcMs);
    if (!Number.isNaN(dt.getTime())) {
      const y = dt.getUTCFullYear();
      const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${mo}-${d}`;
    }
  }
  const s = String(raw).trim();
  if (!s) return null;

  // YYYY-MM-DD
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y >= 1900 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = Number(m[3]);
    if (y >= 1900 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return null;
}

function sanitizeUsername(raw) {
  return stripAccents(String(raw || ''))
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 64);
}

function buildDefaultUsernameBase(className, fullName, dobIso, stt) {
  const clsPart = stripAccents(className || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const namePart = stripAccents(fullName || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  let dobPart = '';
  if (dobIso) {
    const m = String(dobIso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) dobPart = `${m[3]}${m[2]}`; // DDMM (ngày tháng sinh)
  }
  const combined = `${clsPart}${namePart}${dobPart}`.slice(0, 60);
  return combined || `${clsPart || 'hs'}${padStt(stt)}`;
}

function generateUniqueUsername(stt, usedSet, preferred = '', { className = '', fullName = '', dob = null } = {}) {
  const cleanPref = sanitizeUsername(preferred);
  if (cleanPref && !usedSet.has(cleanPref)) {
    usedSet.add(cleanPref);
    return cleanPref;
  }
  const base = (className || fullName)
    ? buildDefaultUsernameBase(className, fullName, dob, stt)
    : `hs${padStt(stt)}`;
  if (!usedSet.has(base)) {
    usedSet.add(base);
    return base;
  }
  let idx = 2;
  while (usedSet.has(`${base}_${idx}`)) idx++;
  const candidate = `${base}_${idx}`;
  usedSet.add(candidate);
  return candidate;
}

function generateRandomPassword(length = 8) {
  // Unambiguous alphabet: omits 0, O, 1, l, I so students type easily on phones
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function formatVnDateTime(isoStr) {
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

function formatVnShortTime(isoStr) {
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

function isDeadlinePassed(deadlineIso) {
  if (!deadlineIso) return false;
  const d = new Date(deadlineIso);
  if (Number.isNaN(d.getTime())) return false;
  return Date.now() > d.getTime();
}

function safeJoin(baseDir, ...segments) {
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, ...segments);
  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid file path');
  }
  return target;
}

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function removeFileIfExists(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore cleanup errors
  }
}

function extFromMime(mime, originalName = '') {
  const m = String(mime || '').toLowerCase();
  if (m === 'image/jpeg' || m === 'image/jpg') return '.jpg';
  if (m === 'image/png') return '.png';
  if (m === 'image/webp') return '.webp';
  if (m === 'image/gif') return '.gif';
  if (m === 'image/heic' || m === 'image/heif') return '.heic';
  const ext = path.extname(originalName).toLowerCase();
  if (['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic'].includes(ext)) {
    return ext === '.jpeg' ? '.jpg' : ext;
  }
  return '.jpg';
}

function isValidImageMime(mime, originalName = '') {
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('image/')) return true;
  const ext = path.extname(originalName).toLowerCase();
  return ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif'].includes(ext);
}

function parseSourceLabel(source) {
  if (source === 'student') return 'Tự nộp';
  if (source === 'officer' || source === 'teacher_manual' || source === 'teacher_zalo') {
    return 'Cán bộ Đoàn gắn';
  }
  return 'Khác';
}

function parseRoleLabel(role) {
  return role === 'officer' ? 'Cán bộ Đoàn' : 'Học sinh';
}

module.exports = {
  stripAccents,
  normalizeSearch,
  padStt,
  slugifyDash,
  formatStudentFileBase,
  getWeekFolderName,
  getStudentFolderName,
  generateToken,
  formatDobVn,
  dobToDefaultPassword,
  parseDobToIso,
  sanitizeUsername,
  buildDefaultUsernameBase,
  generateUniqueUsername,
  generateRandomPassword,
  formatVnDateTime,
  formatVnShortTime,
  isDeadlinePassed,
  safeJoin,
  ensureDir,
  removeFileIfExists,
  extFromMime,
  isValidImageMime,
  parseSourceLabel,
  parseRoleLabel,
};

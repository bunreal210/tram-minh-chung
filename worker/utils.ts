export function stripAccents(str: unknown): string {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export function normalizeSearch(str: unknown): string {
  return stripAccents(str)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function padStt(stt: unknown): string {
  const n = Math.max(0, Number.parseInt(String(stt ?? 0), 10) || 0);
  return String(n).padStart(2, '0');
}

export function slugifyDash(str: unknown): string {
  return (
    stripAccents(str)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'dot-nop'
  );
}

export function formatStudentFileBase(stt: unknown, fullName: unknown): string {
  const cleanName = stripAccents(fullName)
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .replace(/\s+/g, '_');
  return `${padStt(stt)}_${cleanName || 'Hoc_Sinh'}`;
}

export function getWeekFolderName(weekId: number, title: string): string {
  return `${weekId}-${slugifyDash(title)}`;
}

export function getStudentFolderName(stt: number, fullName: string): string {
  return formatStudentFileBase(stt, fullName);
}

export function randomHex(byteLength = 6): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateToken(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => chars[b % chars.length])
    .join('');
}

export function formatDobVn(dobIso: string | null | undefined): string {
  if (!dobIso) return '';
  const m = String(dobIso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return String(dobIso);
}

export function dobToDefaultPassword(dobIso: string | null | undefined): string {
  if (!dobIso) return '123456';
  const m = String(dobIso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}${m[2]}${m[1]}`;
  return '123456';
}

export function parseDobToIso(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const mo = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${mo}-${d}`;
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 1000 && raw < 80000) {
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

  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y >= 1900 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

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

export function sanitizeUsername(raw: unknown): string {
  return stripAccents(String(raw ?? ''))
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 64);
}

export function buildDefaultUsernameBase(
  className: string,
  fullName: string,
  dobIso: string | null | undefined,
  stt: number
): string {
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
  const combined = `${clsPart}${namePart}${dobPart}`.slice(0, 60);
  return combined || `${clsPart || 'hs'}${padStt(stt)}`;
}

export function generateUniqueUsername(
  stt: number,
  usedSet: Set<string>,
  preferred = '',
  opts: { className?: string; fullName?: string; dob?: string | null } = {}
): string {
  const cleanPref = sanitizeUsername(preferred);
  if (cleanPref && !usedSet.has(cleanPref)) {
    usedSet.add(cleanPref);
    return cleanPref;
  }
  const base =
    opts.className || opts.fullName
      ? buildDefaultUsernameBase(opts.className || '', opts.fullName || '', opts.dob ?? null, stt)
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

export function generateRandomPassword(length = 8): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export function formatVnDateTime(isoStr: string | null | undefined): string {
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
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  return `${map.hour}:${map.minute} ${map.day}/${map.month}/${map.year}`;
}

export function isDeadlinePassed(deadlineIso: string | null | undefined): boolean {
  if (!deadlineIso) return false;
  const d = new Date(deadlineIso);
  if (Number.isNaN(d.getTime())) return false;
  return Date.now() > d.getTime();
}

export function extFromMime(mime: string | null | undefined, originalName = ''): string {
  const m = String(mime || '').toLowerCase();
  if (m === 'image/jpeg' || m === 'image/jpg') return '.jpg';
  if (m === 'image/png') return '.png';
  if (m === 'image/webp') return '.webp';
  if (m === 'image/gif') return '.gif';
  if (m === 'image/heic' || m === 'image/heif') return '.heic';
  const dotIdx = originalName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? originalName.slice(dotIdx).toLowerCase() : '';
  if (['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic'].includes(ext)) {
    return ext === '.jpeg' ? '.jpg' : ext;
  }
  return '.jpg';
}

export function isValidImageMime(mime: string | null | undefined, originalName = ''): boolean {
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('image/')) return true;
  const dotIdx = originalName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? originalName.slice(dotIdx).toLowerCase() : '';
  return ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif'].includes(ext);
}

export function parseSourceLabel(source: string): string {
  if (source === 'student') return 'Tự nộp';
  if (source === 'officer' || source === 'teacher_manual' || source === 'teacher_zalo') {
    return 'Cán bộ Đoàn gắn';
  }
  return 'Khác';
}

export function parseRoleLabel(role: string): string {
  return role === 'officer' ? 'Cán bộ Đoàn' : 'Học sinh';
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array | string): Promise<string> {
  const buf =
    typeof data === 'string'
      ? new TextEncoder().encode(data)
      : data instanceof Uint8Array
        ? data
        : new Uint8Array(data);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function encodeFileUrl(relPath: string): string {
  return `/api/files/${relPath.split('/').map(encodeURIComponent).join('/')}`;
}

export function sanitizeRelPath(raw: string): string | null {
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) return null;
  return cleaned;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

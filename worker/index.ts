import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import QRCode from 'qrcode';
import {
  SESSION_COOKIE,
  SESSION_TTL_SEC,
  hashPassword,
  verifyPassword,
  passwordStamp,
  createSessionCookie,
  parseSessionCookie,
} from './auth';
import {
  generateToken,
  getWeekFolderName,
  getStudentFolderName,
  padStt,
  dobToDefaultPassword,
  parseDobToIso,
  sanitizeUsername,
  generateUniqueUsername,
  generateRandomPassword,
  normalizeSearch,
  isDeadlinePassed,
  extFromMime,
  isValidImageMime,
  slugifyDash,
  formatVnDateTime,
  sha256Hex,
  randomHex,
  encodeFileUrl,
  sanitizeRelPath,
  bytesToBase64,
} from './utils';
import {
  buildExcelReport,
  buildSummaryExcelReport,
  buildAccountsExcel,
  buildCredentialsExcel,
  buildSampleRosterExcel,
  parseRosterArrayBuffer,
  buildPhotoZipBytes,
} from './exports';

export interface Env {
  DB: D1Database;
  R2: R2Bucket;
  ASSETS?: Fetcher;
  TURNSTILE_SECRET?: string;
  TURNSTILE_SITEKEY?: string;
  TURNSTILE_HOSTNAMES?: string;
}

async function verifyTurnstile(env: Env, token: unknown, expectedAction: string, clientIp: string): Promise<boolean> {
  const secret = env.TURNSTILE_SECRET;
  const expectedHostnames = new Set(
    (env.TURNSTILE_HOSTNAMES ?? '')
      .split(',')
      .map((hostname) => hostname.trim())
      .filter(Boolean)
  );

  if (!secret || typeof token !== 'string' || token.length === 0 || token.length > 2048 || expectedHostnames.size === 0) {
    return false;
  }

  let result: { success?: boolean; action?: string; hostname?: string };
  try {
    const body = new URLSearchParams({
      secret,
      response: token,
    });
    if (clientIp) body.set('remoteip', clientIp);

    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body,
    });
    if (!r.ok) return false;
    result = (await r.json()) as { success?: boolean; action?: string; hostname?: string };
  } catch {
    return false;
  }

  return Boolean(
    result.success === true &&
      result.action === expectedAction &&
      typeof result.hostname === 'string' &&
      expectedHostnames.has(result.hostname)
  );
}

type Variables = {
  user: any;
};

const app = new Hono<{ Bindings: Env; Variables: Variables }>();

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function toPublicUser(row: any) {
  return {
    id: row.id,
    stt: row.stt,
    full_name: row.full_name,
    dob: row.dob || null,
    status: row.status,
    username: row.username,
    role: row.role,
    contact: row.contact || '',
    passwordIsDefault: Boolean(row.password_is_default),
  };
}

async function getSetting(db: D1Database, key: string, fallback = ''): Promise<string> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
  return row ? row.value : fallback;
}

async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    )
    .bind(key, String(value))
    .run();
}

async function getClassConfig(db: D1Database): Promise<{ className: string; sessionSecret: string }> {
  let secret = await getSetting(db, 'session_secret', '');
  if (!secret) {
    secret = randomHex(32);
    await setSetting(db, 'session_secret', secret);
  }
  const className = await getSetting(db, 'class_name', '11A1');
  return { className, sessionSecret: secret };
}

async function makeReceiptCode(weekId: number, studentId: number, submittedAt: string): Promise<string> {
  const sig = (await sha256Hex(`receipt:${weekId}:${studentId}:${submittedAt}`)).slice(0, 6).toUpperCase();
  return `DOAN-W${weekId}-S${padStt(studentId)}-${sig}`;
}

function computeDuplicateNameSet(rows: Array<{ full_name: string }>): Set<string> {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const k = normalizeSearch(r.full_name);
    if (!k) continue;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const dups = new Set<string>();
  for (const [k, c] of counts.entries()) {
    if (c > 1) dups.add(k);
  }
  return dups;
}

function getSamplePhotoUrl(week: { token: string; sample_photo_path?: string | null }): string | null {
  if (!week || !week.sample_photo_path) return null;
  return `/api/public/weeks/${encodeURIComponent(week.token)}/sample-photo`;
}

function getBaseUrl(c: Context): string {
  const u = new URL(c.req.url);
  const proto = c.req.header('x-forwarded-proto') || u.protocol.replace(':', '');
  const host = c.req.header('x-forwarded-host') || u.host;
  return `${proto}://${host}`;
}

async function setAuthCookie(c: Context<{ Bindings: Env }>, secret: string, user: { id: number; password_hash: string }) {
  const val = await createSessionCookie(secret, user);
  const isHttps = new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https';
  setCookie(c, SESSION_COOKIE, val, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SEC,
    secure: isHttps,
  });
}

async function getAuthenticatedUser(c: Context<{ Bindings: Env }>): Promise<any | null> {
  const raw = getCookie(c, SESSION_COOKIE);
  if (!raw) return null;
  const cfg = await getClassConfig(c.env.DB);
  const payload = await parseSessionCookie(raw, cfg.sessionSecret);
  if (!payload) return null;
  const user = await c.env.DB.prepare('SELECT * FROM students WHERE id = ?').bind(Number(payload.uid)).first<any>();
  if (!user) return null;
  if ((await passwordStamp(user.password_hash)) !== payload.pw) return null;
  return user;
}

async function requireAuth(c: Context<{ Bindings: Env; Variables: Variables }>, next: () => Promise<void>) {
  const user = await getAuthenticatedUser(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập để tiếp tục.' }, 401);
  if (user.status === 'inactive') {
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ error: 'Tài khoản này đã được đánh dấu nghỉ học.' }, 403);
  }
  c.set('user', user);
  await next();
}

async function requireOfficer(c: Context<{ Bindings: Env; Variables: Variables }>, next: () => Promise<void>) {
  const user = await getAuthenticatedUser(c);
  if (!user) return c.json({ error: 'Vui lòng đăng nhập để tiếp tục.' }, 401);
  if (user.status === 'inactive') {
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ error: 'Tài khoản này đã được đánh dấu nghỉ học.' }, 403);
  }
  if (user.role !== 'officer') {
    return c.json({ error: 'Chỉ Cán bộ Đoàn mới có quyền thực hiện thao tác này.' }, 403);
  }
  c.set('user', user);
  await next();
}

async function buildDuplicatePhotoMap(db: D1Database, weekId: number): Promise<Map<number, any[]>> {
  const { results: photos } = await db
    .prepare(
      `SELECT p.student_id, p.sha256, s.stt, s.full_name, s.dob
       FROM submission_photos p
       JOIN students s ON s.id = p.student_id
       WHERE p.week_id = ? AND p.sha256 IS NOT NULL AND p.sha256 != ''`
    )
    .bind(weekId)
    .all<any>();

  const byHash = new Map<string, Map<number, any>>();
  for (const p of photos) {
    if (!byHash.has(p.sha256)) byHash.set(p.sha256, new Map());
    byHash.get(p.sha256)!.set(p.student_id, {
      student_id: p.student_id,
      stt: p.stt,
      full_name: p.full_name,
      dob: p.dob || null,
    });
  }

  const dupByStudent = new Map<number, Map<number, any>>();
  for (const studentMap of byHash.values()) {
    if (studentMap.size < 2) continue;
    const allInGroup = Array.from(studentMap.values());
    for (const st of allInGroup) {
      if (!dupByStudent.has(st.student_id)) dupByStudent.set(st.student_id, new Map());
      for (const other of allInGroup) {
        if (other.student_id !== st.student_id) {
          dupByStudent.get(st.student_id)!.set(other.student_id, other);
        }
      }
    }
  }

  const result = new Map<number, any[]>();
  for (const [sid, othersMap] of dupByStudent.entries()) {
    result.set(sid, Array.from(othersMap.values()).sort((a, b) => a.stt - b.stt));
  }
  return result;
}

async function getWeekBoardData(db: D1Database, weekId: number) {
  const week = await db.prepare('SELECT * FROM weeks WHERE id = ?').bind(weekId).first<any>();
  if (!week) return null;

  const [studentsRes, subsRes, photosRes, dupPhotoMap] = await Promise.all([
    db
      .prepare('SELECT id, stt, full_name, dob, status, username, role, password_is_default FROM students ORDER BY stt ASC, id ASC')
      .all<any>(),
    db.prepare('SELECT * FROM submissions WHERE week_id = ?').bind(weekId).all<any>(),
    db.prepare('SELECT * FROM submission_photos WHERE week_id = ? ORDER BY id ASC').bind(weekId).all<any>(),
    buildDuplicatePhotoMap(db, weekId),
  ]);

  const students = studentsRes.results;
  const dupSet = computeDuplicateNameSet(students);

  const subByStudent = new Map<number, any>();
  for (const s of subsRes.results) subByStudent.set(s.student_id, s);

  const photosBySub = new Map<number, any[]>();
  for (const p of photosRes.results) {
    if (!photosBySub.has(p.submission_id)) photosBySub.set(p.submission_id, []);
    photosBySub.get(p.submission_id)!.push({
      id: p.id,
      url: encodeFileUrl(p.rel_path),
      rel_path: p.rel_path,
      original_name: p.original_name,
      mime_type: p.mime_type,
      size_bytes: p.size_bytes,
      sha256: p.sha256 || null,
      created_at: p.created_at,
    });
  }

  let activeTotal = 0;
  let submittedCount = 0;
  let inactiveCount = 0;
  let duplicatePhotoCount = 0;

  const rows = students.map((st) => {
    const sub = subByStudent.get(st.id) || null;
    const dupWith = dupPhotoMap.get(st.id) || [];
    const hasDupPhoto = Boolean(sub && dupWith.length > 0);
    if (st.status === 'inactive') inactiveCount++;
    else {
      activeTotal++;
      if (sub) {
        submittedCount++;
        if (hasDupPhoto) duplicatePhotoCount++;
      }
    }
    return {
      student_id: st.id,
      stt: st.stt,
      full_name: st.full_name,
      dob: st.dob || null,
      duplicate_name: dupSet.has(normalizeSearch(st.full_name)),
      role: st.role,
      username: st.username,
      student_status: st.status,
      submission: sub
        ? {
            id: sub.id,
            submitted_at: sub.submitted_at,
            updated_at: sub.updated_at,
            source: sub.source,
            note: sub.note,
            duplicate_photo: hasDupPhoto,
            duplicate_with: dupWith,
            photos: photosBySub.get(sub.id) || [],
          }
        : null,
    };
  });

  const missingCount = Math.max(0, activeTotal - submittedCount);
  const percent = activeTotal > 0 ? Math.round((submittedCount / activeTotal) * 100) : 0;

  return {
    week: {
      ...week,
      is_open: Boolean(week.is_open),
      is_expired: isDeadlinePassed(week.deadline),
      sample_photo_url: getSamplePhotoUrl(week),
    },
    stats: { activeTotal, submittedCount, missingCount, inactiveCount, duplicatePhotoCount, percent },
    rows,
  };
}

async function getStudentHistory(db: D1Database, studentId: number, includeDuplicateInfo = false) {
  const [weeksRes, subsRes, photosRes, activeRow] = await Promise.all([
    db.prepare('SELECT * FROM weeks ORDER BY id DESC').all<any>(),
    db.prepare('SELECT * FROM submissions WHERE student_id = ?').bind(studentId).all<any>(),
    db.prepare('SELECT * FROM submission_photos WHERE student_id = ? ORDER BY id ASC').bind(studentId).all<any>(),
    db.prepare("SELECT COUNT(*) AS c FROM students WHERE status = 'active'").first<{ c: number }>(),
  ]);

  const activeTotal = activeRow?.c ?? 0;
  const subByWeek = new Map<number, any>();
  for (const s of subsRes.results) subByWeek.set(s.week_id, s);

  const photosBySub = new Map<number, any[]>();
  for (const p of photosRes.results) {
    if (!photosBySub.has(p.submission_id)) photosBySub.set(p.submission_id, []);
    photosBySub.get(p.submission_id)!.push({
      id: p.id,
      url: encodeFileUrl(p.rel_path),
      original_name: p.original_name,
      sha256: p.sha256 || null,
      created_at: p.created_at,
    });
  }

  return Promise.all(
    weeksRes.results.map(async (w) => {
      const sub = subByWeek.get(w.id) || null;
      const expired = isDeadlinePassed(w.deadline);
      let dupWith: any[] = [];
      if (includeDuplicateInfo && sub) {
        const dupMap = await buildDuplicatePhotoMap(db, w.id);
        dupWith = dupMap.get(studentId) || [];
      }

      const [cntRow, earlyRes] = await Promise.all([
        db
          .prepare(
            `SELECT COUNT(*) AS c FROM submissions s
             JOIN students st ON st.id = s.student_id
             WHERE s.week_id = ? AND st.status = 'active'`
          )
          .bind(w.id)
          .first<{ c: number }>(),
        db
          .prepare(
            `SELECT st.stt, st.full_name, s.submitted_at
             FROM submissions s
             JOIN students st ON st.id = s.student_id
             WHERE s.week_id = ? AND st.status = 'active'
             ORDER BY s.submitted_at ASC
             LIMIT 3`
          )
          .bind(w.id)
          .all<any>(),
      ]);

      const weekSubmittedCount = cntRow?.c ?? 0;
      const isEarly =
        Boolean(sub && w.deadline) &&
        new Date(w.deadline).getTime() - new Date(sub.submitted_at).getTime() >= 24 * 60 * 60 * 1000;

      return {
        week_id: w.id,
        week_title: w.title,
        token: w.token,
        deadline: w.deadline,
        note: w.note,
        sample_photo_url: getSamplePhotoUrl(w),
        is_open: Boolean(w.is_open),
        is_expired: expired,
        canSubmit: Boolean(w.is_open) && !expired,
        class_progress: {
          activeTotal,
          submittedCount: weekSubmittedCount,
          percent: activeTotal > 0 ? Math.round((weekSubmittedCount / activeTotal) * 100) : 0,
        },
        top_early: earlyRes.results,
        submission: sub
          ? {
              id: sub.id,
              submitted_at: sub.submitted_at,
              updated_at: sub.updated_at,
              source: sub.source,
              note: sub.note,
              receipt_code: await makeReceiptCode(w.id, studentId, sub.submitted_at),
              is_early: isEarly,
              duplicate_photo: includeDuplicateInfo ? dupWith.length > 0 : false,
              duplicate_with: includeDuplicateInfo ? dupWith : [],
              photos: photosBySub.get(sub.id) || [],
            }
          : null,
      };
    })
  );
}

function computePersonalStats(history: any[]) {
  const totalWeeks = history.length;
  const submittedCount = history.filter((h) => Boolean(h.submission)).length;
  const missingCount = Math.max(0, totalWeeks - submittedCount);
  const percent = totalWeeks > 0 ? Math.round((submittedCount / totalWeeks) * 100) : 0;
  const earlyCount = history.filter((h) => h.submission?.is_early).length;
  const unsubmittedOpenCount = history.filter((h) => h.canSubmit && !h.submission).length;

  const chrono = [...history].reverse();
  let bestStreak = 0;
  let running = 0;
  for (const h of chrono) {
    if (h.submission) {
      running++;
      if (running > bestStreak) bestStreak = running;
    } else running = 0;
  }

  let currentStreak = 0;
  let started = false;
  for (const h of history) {
    if (h.submission) {
      currentStreak++;
      started = true;
    } else if (!started && h.canSubmit) continue;
    else break;
  }

  const badges: any[] = [];
  if (totalWeeks > 0 && submittedCount === totalWeeks) {
    badges.push({ id: 'perfect', label: 'Đủ 100%', tone: 'success' });
  }
  if (bestStreak >= 3) {
    badges.push({ id: 'streak3', label: `Chuỗi ${bestStreak} đợt`, tone: 'brand' });
  }
  if (earlyCount >= 1) {
    badges.push({ id: 'early', label: `Nộp sớm (${earlyCount})`, tone: 'warning' });
  }

  const previousHashes: Record<string, { week_id: number; week_title: string }> = {};
  for (const h of history) {
    if (h.submission?.photos) {
      for (const p of h.submission.photos) {
        if (p.sha256 && !previousHashes[p.sha256]) {
          previousHashes[p.sha256] = { week_id: h.week_id, week_title: h.week_title };
        }
      }
    }
  }

  return { totalWeeks, submittedCount, missingCount, percent, currentStreak, bestStreak, earlyCount, unsubmittedOpenCount, badges, previousHashes };
}

async function getSummaryStats(db: D1Database) {
  const [weeksRes, studentsRes, subsRes] = await Promise.all([
    db.prepare('SELECT * FROM weeks ORDER BY id ASC').all<any>(),
    db.prepare('SELECT id, stt, full_name, dob, status, username, role FROM students ORDER BY stt ASC, id ASC').all<any>(),
    db.prepare('SELECT week_id, student_id, submitted_at, source, note FROM submissions').all<any>(),
  ]);

  const weeksRaw = weeksRes.results;
  const students = studentsRes.results;
  const dupNameSet = computeDuplicateNameSet(students);

  const dupPhotoByWeek = new Map<number, Map<number, any[]>>();
  await Promise.all(
    weeksRaw.map(async (w) => {
      dupPhotoByWeek.set(w.id, await buildDuplicatePhotoMap(db, w.id));
    })
  );

  const subMap = new Map<string, any>();
  for (const s of subsRes.results) subMap.set(`${s.week_id}:${s.student_id}`, s);

  const activeStudents = students.filter((s) => s.status === 'active');
  const activeTotal = activeStudents.length;

  const weeks = weeksRaw.map((w) => {
    let submittedCount = 0;
    let duplicateCount = 0;
    const dupMap = dupPhotoByWeek.get(w.id)!;
    for (const st of activeStudents) {
      if (subMap.has(`${w.id}:${st.id}`)) {
        submittedCount++;
        if (dupMap.has(st.id)) duplicateCount++;
      }
    }
    const percent = activeTotal > 0 ? Math.round((submittedCount / activeTotal) * 100) : 0;
    const shortTitle = w.title.length > 16 ? `${w.title.slice(0, 15).trim()}…` : w.title;
    return {
      id: w.id,
      title: w.title,
      shortTitle,
      deadline: w.deadline,
      is_open: Boolean(w.is_open),
      submittedCount,
      missingCount: Math.max(0, activeTotal - submittedCount),
      duplicateCount,
      activeTotal,
      percent,
    };
  });

  const rows = students.map((st) => {
    const cells: Record<number, any> = {};
    let submittedCount = 0;
    let duplicateWeeksCount = 0;
    for (const w of weeksRaw) {
      const sub = subMap.get(`${w.id}:${st.id}`) || null;
      const dupWith = dupPhotoByWeek.get(w.id)!.get(st.id) || [];
      if (sub) {
        submittedCount++;
        if (dupWith.length > 0) duplicateWeeksCount++;
      }
      cells[w.id] = sub
        ? { submitted: true, submitted_at: sub.submitted_at, source: sub.source, note: sub.note, duplicate_photo: dupWith.length > 0 }
        : { submitted: false };
    }
    const totalWeeks = weeksRaw.length;
    const missingCount = Math.max(0, totalWeeks - submittedCount);
    const percent = totalWeeks > 0 ? Math.round((submittedCount / totalWeeks) * 100) : 0;
    return {
      student_id: st.id,
      stt: st.stt,
      full_name: st.full_name,
      dob: st.dob || null,
      duplicate_name: dupNameSet.has(normalizeSearch(st.full_name)),
      role: st.role,
      student_status: st.status,
      cells,
      submittedCount,
      missingCount,
      duplicateWeeksCount,
      totalWeeks,
      percent,
    };
  });

  const activeRows = rows.filter((r) => r.student_status === 'active');
  const avgPercent =
    activeRows.length > 0 && weeksRaw.length > 0
      ? Math.round(activeRows.reduce((sum, r) => sum + r.percent, 0) / activeRows.length)
      : 0;
  const fullCount = activeRows.filter((r) => weeksRaw.length > 0 && r.missingCount === 0).length;
  const chronicMissingCount = activeRows.filter((r) => r.missingCount >= 2).length;
  const totalDuplicates = weeks.reduce((sum, w) => sum + w.duplicateCount, 0);

  return {
    weeks,
    rows,
    overall: {
      activeTotal,
      inactiveCount: students.length - activeTotal,
      totalWeeks: weeksRaw.length,
      avgPercent,
      fullCount,
      chronicMissingCount,
      totalDuplicates,
    },
  };
}

async function deleteSubmissionFiles(env: Env, submissionId: number) {
  const { results } = await env.DB.prepare('SELECT rel_path FROM submission_photos WHERE submission_id = ?').bind(submissionId).all<{ rel_path: string }>();
  for (const p of results) {
    await env.R2.delete(p.rel_path).catch(() => {});
  }
  await env.DB.prepare('DELETE FROM submission_photos WHERE submission_id = ?').bind(submissionId).run();
}

async function upsertSubmissionWithFiles(
  env: Env,
  { week, student, files, source, note, mode = 'replace' }: { week: any; student: any; files: File[]; source: string; note?: string; mode?: string }
): Promise<number> {
  const now = new Date().toISOString();
  const weekFolder = getWeekFolderName(week.id, week.title);
  const studentFolder = getStudentFolderName(student.stt, student.full_name);

  const existing = await env.DB.prepare('SELECT * FROM submissions WHERE week_id = ? AND student_id = ?')
    .bind(week.id, student.id)
    .first<any>();

  let submissionId: number;
  if (existing) {
    if (mode === 'replace') await deleteSubmissionFiles(env, existing.id);
    const nextNote = note !== undefined ? String(note) : existing.note;
    await env.DB.prepare('UPDATE submissions SET submitted_at = ?, updated_at = ?, source = ?, note = ? WHERE id = ?')
      .bind(now, now, source, nextNote, existing.id)
      .run();
    submissionId = existing.id;
  } else {
    const info = await env.DB.prepare(
      'INSERT INTO submissions (week_id, student_id, submitted_at, source, note, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(week.id, student.id, now, source, String(note || ''), now)
      .run();
    submissionId = Number(info.meta.last_row_id);
  }

  for (const f of files) {
    const buf = await f.arrayBuffer();
    if (buf.byteLength > MAX_IMAGE_BYTES) throw new Error('File quá lớn (tối đa 15MB mỗi ảnh).');
    if (!isValidImageMime(f.type, f.name)) throw new Error('Chỉ chấp nhận file ảnh (JPG, PNG, WEBP, HEIC).');
    const ext = extFromMime(f.type, f.name);
    const relPath = `${weekFolder}/${studentFolder}/${Date.now()}_${randomHex(4)}${ext}`;
    const mimeType = f.type || 'image/jpeg';
    const hash = await sha256Hex(buf);
    await env.R2.put(relPath, buf, { httpMetadata: { contentType: mimeType } });
    await env.DB.prepare(
      `INSERT INTO submission_photos
       (submission_id, week_id, student_id, rel_path, original_name, mime_type, size_bytes, sha256, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(submissionId, week.id, student.id, relPath, f.name || '', mimeType, buf.byteLength, hash, now)
      .run();
  }

  return submissionId;
}

async function generateQrDataUrl(url: string): Promise<string> {
  try {
    const svg = await QRCode.toString(url, {
      type: 'svg',
      width: 360,
      margin: 2,
      color: { dark: '#003B78', light: '#FFFFFF' },
    });
    return `data:image/svg+xml;base64,${bytesToBase64(new TextEncoder().encode(svg))}`;
  } catch {
    return '';
  }
}

function xlsxResponse(bytes: Uint8Array, filename: string): Response {
  return new Response(bytes, {
    headers: {
      'Content-Type': XLSX_MIME,
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}

// ---------- AUTH ----------

app.get('/api/auth/me', async (c) => {
  const cfg = await getClassConfig(c.env.DB);
  const turnstileSitekey = c.env.TURNSTILE_SITEKEY || '';
  const user = await getAuthenticatedUser(c);
  if (!user || user.status === 'inactive') {
    return c.json({ authenticated: false, className: cfg.className, turnstileSitekey });
  }
  let pendingRequestsCount = 0;
  if (user.role === 'officer') {
    const row = await c.env.DB.prepare("SELECT COUNT(*) AS c FROM student_requests WHERE status = 'pending'").first<{ c: number }>();
    pendingRequestsCount = row?.c ?? 0;
  }
  return c.json({
    authenticated: true,
    className: cfg.className,
    turnstileSitekey,
    user: toPublicUser(user),
    pendingRequestsCount,
  });
});

app.post('/api/auth/login', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const clientIp = c.req.header('cf-connecting-ip') || '';
  const turnstileOk = await verifyTurnstile(c.env, body['cf-turnstile-response'], 'login', clientIp);
  if (!turnstileOk) {
    return c.json({ error: 'Xác thực chống bot chưa hợp lệ hoặc đã hết hạn. Vui lòng thử lại.' }, 403);
  }
  const cleanUser = sanitizeUsername(body.username);
  const password = String(body.password || '');
  if (!cleanUser || !password) return c.json({ error: 'Vui lòng nhập tên đăng nhập và mật khẩu.' }, 400);

  const user = await c.env.DB.prepare('SELECT * FROM students WHERE lower(username) = ?').bind(cleanUser).first<any>();
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return c.json({ error: 'Tên đăng nhập hoặc mật khẩu chưa đúng.' }, 401);
  }
  if (user.status === 'inactive') {
    return c.json({ error: 'Tài khoản này đã được đánh dấu nghỉ học.' }, 403);
  }

  const cfg = await getClassConfig(c.env.DB);
  await setAuthCookie(c, cfg.sessionSecret, user);
  return c.json({ ok: true, className: cfg.className, user: toPublicUser(user) });
});

app.post('/api/auth/logout', (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

app.put('/api/auth/password', requireAuth, async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => ({}));
  if (!(await verifyPassword(String(body.currentPassword || ''), user.password_hash))) {
    return c.json({ error: 'Mật khẩu hiện tại không đúng.' }, 400);
  }
  const newPassword = String(body.newPassword || '');
  if (newPassword.length < 4) return c.json({ error: 'Mật khẩu mới cần ít nhất 4 ký tự.' }, 400);

  const newHash = await hashPassword(newPassword);
  await c.env.DB.prepare('UPDATE students SET password_hash = ?, password_is_default = 0 WHERE id = ?')
    .bind(newHash, user.id)
    .run();
  const updated = await c.env.DB.prepare('SELECT * FROM students WHERE id = ?').bind(user.id).first<any>();
  const cfg = await getClassConfig(c.env.DB);
  await setAuthCookie(c, cfg.sessionSecret, updated);
  return c.json({ ok: true, user: toPublicUser(updated) });
});

// ---------- SELF-SERVICE ----------

app.get('/api/me/submissions', requireAuth, async (c) => {
  const user = c.get('user');
  const cfg = await getClassConfig(c.env.DB);
  const history = await getStudentHistory(c.env.DB, user.id, false);
  const personalStats = computePersonalStats(history);
  return c.json({ className: cfg.className, user: toPublicUser(user), history, personalStats });
});

app.get('/api/me/weeks/:token', requireAuth, async (c) => {
  const user = c.get('user');
  const token = c.req.param('token');
  const week = await c.env.DB.prepare('SELECT * FROM weeks WHERE token = ?').bind(token).first<any>();
  if (!week) return c.json({ error: 'Link nộp bài không tồn tại hoặc đã thay đổi.' }, 404);
  const history = await getStudentHistory(c.env.DB, user.id, false);
  const cfg = await getClassConfig(c.env.DB);
  return c.json({ className: cfg.className, user: toPublicUser(user), week: history.find((h) => h.week_id === week.id) });
});

app.post('/api/me/weeks/:token/submit', requireAuth, async (c) => {
  const user = c.get('user');
  const token = c.req.param('token');
  const week = await c.env.DB.prepare('SELECT * FROM weeks WHERE token = ?').bind(token).first<any>();
  if (!week) return c.json({ error: 'Link nộp bài không tồn tại.' }, 404);
  if (!week.is_open) return c.json({ error: 'Đợt nộp này đã khóa. Hãy liên hệ Cán bộ Đoàn nếu bạn cần nộp muộn.' }, 403);
  if (isDeadlinePassed(week.deadline)) return c.json({ error: 'Đợt nộp này đã hết hạn. Hãy liên hệ Cán bộ Đoàn nếu bạn cần nộp muộn.' }, 403);

  const form = await c.req.formData();
  const files = form.getAll('photos').filter((v): v is File => v instanceof File && v.size > 0);
  if (!files.length) return c.json({ error: 'Vui lòng chọn hoặc chụp ít nhất 1 ảnh minh chứng.' }, 400);
  if (files.length > 5) return c.json({ error: 'Mỗi lần nộp tối đa 5 ảnh.' }, 400);

  const note = String(form.get('note') || '').trim().slice(0, 200);
  const existing = await c.env.DB.prepare('SELECT id FROM submissions WHERE week_id = ? AND student_id = ?')
    .bind(week.id, user.id)
    .first<any>();

  try {
    const submissionId = await upsertSubmissionWithFiles(c.env, { week, student: user, files, source: 'student', note, mode: 'replace' });
    const sub = await c.env.DB.prepare('SELECT * FROM submissions WHERE id = ?').bind(submissionId).first<any>();
    const { results: photoRows } = await c.env.DB.prepare(
      'SELECT id, rel_path, original_name, created_at FROM submission_photos WHERE submission_id = ? ORDER BY id ASC'
    )
      .bind(submissionId)
      .all<any>();
    return c.json({
      ok: true,
      replaced: Boolean(existing),
      submission: {
        id: sub.id,
        submitted_at: sub.submitted_at,
        submitted_label: formatVnDateTime(sub.submitted_at),
        source: sub.source,
        note: sub.note,
        receipt_code: await makeReceiptCode(week.id, user.id, sub.submitted_at),
        photos: photoRows.map((p) => ({
          id: p.id,
          url: encodeFileUrl(p.rel_path),
          original_name: p.original_name,
          created_at: p.created_at,
        })),
      },
    });
  } catch (err: any) {
    return c.json({ error: err.message || 'Lỗi tải ảnh lên.' }, 400);
  }
});

app.delete('/api/me/weeks/:token/submission', requireAuth, async (c) => {
  const user = c.get('user');
  const token = c.req.param('token');
  const week = await c.env.DB.prepare('SELECT * FROM weeks WHERE token = ?').bind(token).first<any>();
  if (!week) return c.json({ error: 'Không tìm thấy đợt nộp.' }, 404);
  if (!week.is_open || isDeadlinePassed(week.deadline)) {
    return c.json({ error: 'Đã khóa hoặc hết hạn nộp nên không thể tự rút bài. Hãy gửi yêu cầu cho Cán bộ Đoàn nếu cần hỗ trợ.' }, 403);
  }
  const existing = await c.env.DB.prepare('SELECT id FROM submissions WHERE week_id = ? AND student_id = ?')
    .bind(week.id, user.id)
    .first<any>();
  if (!existing) return c.json({ error: 'Bạn chưa có bài nộp trong đợt này.' }, 404);
  await deleteSubmissionFiles(c.env, existing.id);
  await c.env.DB.prepare('DELETE FROM submissions WHERE id = ?').bind(existing.id).run();
  return c.json({ ok: true });
});

app.put('/api/me/contact', requireOfficer, async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => ({}));
  const contact = String(body.contact || '').trim().slice(0, 160);
  await c.env.DB.prepare('UPDATE students SET contact = ? WHERE id = ?').bind(contact, user.id).run();
  const updated = await c.env.DB.prepare('SELECT * FROM students WHERE id = ?').bind(user.id).first<any>();
  return c.json({ ok: true, user: toPublicUser(updated) });
});

// ---------- PUBLIC WEEK META & SAMPLE PHOTO ----------

app.get('/api/public/weeks/:token', async (c) => {
  const token = c.req.param('token');
  const week = await c.env.DB.prepare('SELECT * FROM weeks WHERE token = ?').bind(token).first<any>();
  if (!week) return c.json({ error: 'Link nộp bài không tồn tại hoặc đã thay đổi.' }, 404);
  const cfg = await getClassConfig(c.env.DB);
  const expired = isDeadlinePassed(week.deadline);
  return c.json({
    className: cfg.className,
    week: {
      title: week.title,
      deadline: week.deadline,
      note: week.note,
      sample_photo_url: getSamplePhotoUrl(week),
      is_open: Boolean(week.is_open),
      is_expired: expired,
      canSubmit: Boolean(week.is_open) && !expired,
    },
  });
});

app.get('/api/public/weeks/:token/sample-photo', async (c) => {
  const token = c.req.param('token');
  const week = await c.env.DB.prepare('SELECT sample_photo_path FROM weeks WHERE token = ?').bind(token).first<any>();
  if (!week?.sample_photo_path) return c.text('Not found', 404);
  const obj = await c.env.R2.get(week.sample_photo_path);
  if (!obj) return c.text('Not found', 404);
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg',
      'Cache-Control': 'public, max-age=600',
    },
  });
});

// ---------- PROTECTED FILE SERVING ----------

app.get('/api/files/*', requireAuth, async (c) => {
  const user = c.get('user');
  const rawAfter = c.req.path.replace(/^\/api\/files\//, '');
  const relPath = sanitizeRelPath(
    rawAfter
      .split('/')
      .map((s) => {
        try {
          return decodeURIComponent(s);
        } catch {
          return s;
        }
      })
      .join('/')
  );
  if (!relPath) return c.text('Invalid path', 400);

  if (user.role !== 'officer') {
    const owned = await c.env.DB.prepare('SELECT id FROM submission_photos WHERE rel_path = ? AND student_id = ?')
      .bind(relPath, user.id)
      .first<any>();
    if (!owned) return c.text('Forbidden', 403);
  }

  const obj = await c.env.R2.get(relPath);
  if (!obj) return c.text('Not found', 404);
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg',
      'Cache-Control': 'private, max-age=3600',
    },
  });
});

// ---------- ANNOUNCEMENTS, OFFICERS, REQUESTS ----------

app.get('/api/officers', requireAuth, async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, stt, full_name, role, contact FROM students WHERE role = 'officer' AND status = 'active' ORDER BY stt ASC, id ASC"
  ).all<any>();
  return c.json({ officers: results });
});

app.get('/api/announcements', requireAuth, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.title, a.content, a.is_pinned, a.created_at, s.full_name AS author_name
     FROM announcements a
     LEFT JOIN students s ON s.id = a.author_id
     ORDER BY a.is_pinned DESC, a.id DESC`
  ).all<any>();
  return c.json({ items: results.map((r) => ({ ...r, is_pinned: Boolean(r.is_pinned) })) });
});

app.post('/api/announcements', requireOfficer, async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => ({}));
  const title = String(body.title || '').trim();
  const content = String(body.content || '').trim();
  if (!title || !content) return c.json({ error: 'Vui lòng nhập tiêu đề và nội dung thông báo.' }, 400);
  const info = await c.env.DB.prepare(
    'INSERT INTO announcements (title, content, is_pinned, author_id, created_at) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(title.slice(0, 140), content.slice(0, 1000), body.is_pinned ? 1 : 0, user.id, new Date().toISOString())
    .run();
  return c.json({ ok: true, id: Number(info.meta.last_row_id) }, 201);
});

app.put('/api/announcements/:id', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await c.env.DB.prepare('SELECT * FROM announcements WHERE id = ?').bind(id).first<any>();
  if (!existing) return c.json({ error: 'Không tìm thấy thông báo.' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const nextTitle = body.title !== undefined ? String(body.title).trim() : existing.title;
  const nextContent = body.content !== undefined ? String(body.content).trim() : existing.content;
  const nextPinned = body.is_pinned !== undefined ? (body.is_pinned ? 1 : 0) : existing.is_pinned;
  if (!nextTitle || !nextContent) return c.json({ error: 'Tiêu đề và nội dung không được để trống.' }, 400);
  await c.env.DB.prepare('UPDATE announcements SET title = ?, content = ?, is_pinned = ? WHERE id = ?')
    .bind(nextTitle.slice(0, 140), nextContent.slice(0, 1000), nextPinned, id)
    .run();
  return c.json({ ok: true });
});

app.delete('/api/announcements/:id', requireOfficer, async (c) => {
  await c.env.DB.prepare('DELETE FROM announcements WHERE id = ?').bind(Number(c.req.param('id'))).run();
  return c.json({ ok: true });
});

app.get('/api/me/requests', requireAuth, async (c) => {
  const user = c.get('user');
  const { results } = await c.env.DB.prepare(
    `SELECT r.*, w.title AS week_title
     FROM student_requests r
     LEFT JOIN weeks w ON w.id = r.week_id
     WHERE r.student_id = ?
     ORDER BY r.id DESC`
  )
    .bind(user.id)
    .all<any>();
  return c.json({ items: results });
});

app.post('/api/me/requests', requireAuth, async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => ({}));
  const clientIp = c.req.header('cf-connecting-ip') || '';
  const turnstileOk = await verifyTurnstile(c.env, body['cf-turnstile-response'], 'request', clientIp);
  if (!turnstileOk) {
    return c.json({ error: 'Xác thực chống bot chưa hợp lệ hoặc đã hết hạn. Vui lòng thử lại.' }, 403);
  }
  const type = ['extension', 'info_fix', 'other'].includes(body.type) ? body.type : 'other';
  const message = String(body.message || '').trim().slice(0, 600);
  const weekId = body.weekId ? Number(body.weekId) : null;
  if (!message) return c.json({ error: 'Vui lòng nhập nội dung lý do / yêu cầu.' }, 400);
  if (weekId) {
    const w = await c.env.DB.prepare('SELECT id FROM weeks WHERE id = ?').bind(weekId).first<any>();
    if (!w) return c.json({ error: 'Đợt nộp không hợp lệ.' }, 400);
  }
  const now = new Date().toISOString();
  const info = await c.env.DB.prepare(
    `INSERT INTO student_requests (student_id, week_id, type, message, status, officer_reply, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'pending', '', ?, ?)`
  )
    .bind(user.id, weekId, type, message, now, now)
    .run();
  return c.json({ ok: true, id: Number(info.meta.last_row_id) }, 201);
});

app.delete('/api/me/requests/:id', requireAuth, async (c) => {
  const user = c.get('user');
  const info = await c.env.DB.prepare("DELETE FROM student_requests WHERE id = ? AND student_id = ? AND status = 'pending'")
    .bind(Number(c.req.param('id')), user.id)
    .run();
  if (!info.meta.changes) return c.json({ error: 'Không thể xóa yêu cầu đã được xử lý.' }, 404);
  return c.json({ ok: true });
});

app.get('/api/requests', requireOfficer, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT r.*, s.stt, s.full_name, s.dob, s.username, w.title AS week_title
     FROM student_requests r
     JOIN students s ON s.id = r.student_id
     LEFT JOIN weeks w ON w.id = r.week_id
     ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.id DESC`
  ).all<any>();
  return c.json({ items: results, pendingCount: results.filter((r) => r.status === 'pending').length });
});

app.put('/api/requests/:id', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await c.env.DB.prepare('SELECT * FROM student_requests WHERE id = ?').bind(id).first<any>();
  if (!existing) return c.json({ error: 'Không tìm thấy yêu cầu.' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const nextStatus = ['pending', 'resolved', 'rejected'].includes(body.status) ? body.status : existing.status;
  const nextReply = body.officer_reply !== undefined ? String(body.officer_reply).trim().slice(0, 500) : existing.officer_reply;
  await c.env.DB.prepare('UPDATE student_requests SET status = ?, officer_reply = ?, updated_at = ? WHERE id = ?')
    .bind(nextStatus, nextReply, new Date().toISOString(), id)
    .run();
  return c.json({ ok: true });
});

// ---------- SETTINGS ----------

app.get('/api/settings', requireOfficer, async (c) => {
  const cfg = await getClassConfig(c.env.DB);
  return c.json({ className: cfg.className });
});

app.put('/api/settings', requireOfficer, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const className = String(body.className || '').trim();
  if (!className) return c.json({ error: 'Tên lớp không được để trống.' }, 400);
  await setSetting(c.env.DB, 'class_name', className);
  return c.json({ ok: true, className });
});

// ---------- STUDENTS ----------

app.get('/api/students', requireOfficer, async (c) => {
  const [stRes, wCnt] = await Promise.all([
    c.env.DB.prepare(
      `SELECT s.id, s.stt, s.full_name, s.dob, s.status, s.username, s.role, s.password_is_default, s.created_at,
        (SELECT COUNT(*) FROM submissions sub WHERE sub.student_id = s.id) AS submitted_weeks
       FROM students s
       ORDER BY s.stt ASC, s.id ASC`
    ).all<any>(),
    c.env.DB.prepare('SELECT COUNT(*) AS c FROM weeks').first<{ c: number }>(),
  ]);
  const dupSet = computeDuplicateNameSet(stRes.results);
  return c.json({
    students: stRes.results.map((s) => ({
      ...s,
      passwordIsDefault: Boolean(s.password_is_default),
      duplicate_name: dupSet.has(normalizeSearch(s.full_name)),
    })),
    totalWeeks: wCnt?.c ?? 0,
  });
});

app.post('/api/students', requireOfficer, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const cleanName = String(body.fullName || '').trim().replace(/\s+/g, ' ');
  if (!cleanName) return c.json({ error: 'Vui lòng nhập họ tên học sinh.' }, 400);
  const maxRow = await c.env.DB.prepare('SELECT COALESCE(MAX(stt), 0) AS m FROM students').first<{ m: number }>();
  const nextStt = Number.isFinite(Number(body.stt)) && Number(body.stt) > 0 ? Number(body.stt) : (maxRow?.m ?? 0) + 1;
  const dobIso = body.dob ? parseDobToIso(body.dob) : null;
  if (body.dob && !dobIso) return c.json({ error: 'Ngày sinh không hợp lệ.' }, 400);

  const { results: userRows } = await c.env.DB.prepare('SELECT username FROM students WHERE username IS NOT NULL').all<{ username: string }>();
  const existingUsers = new Set(userRows.map((r) => r.username.toLowerCase()));
  if (body.username) {
    const cleanPref = sanitizeUsername(body.username);
    if (!cleanPref) return c.json({ error: 'Tên đăng nhập không hợp lệ.' }, 400);
    if (existingUsers.has(cleanPref)) return c.json({ error: `Tên đăng nhập "${cleanPref}" đã tồn tại.` }, 400);
  }
  const cfg = await getClassConfig(c.env.DB);
  const finalUsername = generateUniqueUsername(nextStt, existingUsers, body.username || '', {
    className: cfg.className,
    fullName: cleanName,
    dob: dobIso,
  });
  const initialPassword = body.password && String(body.password).length >= 4 ? String(body.password) : dobToDefaultPassword(dobIso);
  const nextRole = body.role === 'officer' ? 'officer' : 'student';
  const nextStatus = body.status === 'inactive' ? 'inactive' : 'active';
  const pwHash = await hashPassword(initialPassword);

  const info = await c.env.DB.prepare(
    `INSERT INTO students (stt, full_name, dob, status, username, password_hash, password_is_default, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(nextStt, cleanName, dobIso, nextStatus, finalUsername, pwHash, body.password ? 0 : 1, nextRole, new Date().toISOString())
    .run();
  const student = await c.env.DB.prepare('SELECT * FROM students WHERE id = ?').bind(Number(info.meta.last_row_id)).first<any>();
  return c.json({ student: toPublicUser(student), initialPassword }, 201);
});

app.put('/api/students/:id', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await c.env.DB.prepare('SELECT * FROM students WHERE id = ?').bind(id).first<any>();
  if (!existing) return c.json({ error: 'Không tìm thấy học sinh.' }, 404);
  const body = await c.req.json().catch(() => ({}));

  const nextStt = body.stt !== undefined && Number.isFinite(Number(body.stt)) && Number(body.stt) > 0 ? Number(body.stt) : existing.stt;
  const nextName = body.fullName !== undefined ? String(body.fullName || '').trim().replace(/\s+/g, ' ') : existing.full_name;
  if (!nextName) return c.json({ error: 'Họ tên không được để trống.' }, 400);

  let nextDob = existing.dob;
  if (body.dob !== undefined) {
    if (!body.dob) nextDob = null;
    else {
      const parsed = parseDobToIso(body.dob);
      if (!parsed) return c.json({ error: 'Ngày sinh không hợp lệ.' }, 400);
      nextDob = parsed;
    }
  }

  let nextUsername = existing.username;
  if (body.username !== undefined) {
    const clean = sanitizeUsername(body.username);
    if (!clean) return c.json({ error: 'Tên đăng nhập không hợp lệ.' }, 400);
    const clash = await c.env.DB.prepare('SELECT id FROM students WHERE lower(username) = ? AND id != ?').bind(clean, id).first<any>();
    if (clash) return c.json({ error: `Tên đăng nhập "${clean}" đã được dùng.` }, 400);
    nextUsername = clean;
  }

  const nextStatus = body.status === 'inactive' || body.status === 'active' ? body.status : existing.status;
  const nextRole = body.role === 'officer' || body.role === 'student' ? body.role : existing.role;

  if (existing.role === 'officer' && existing.status === 'active' && (nextRole !== 'officer' || nextStatus !== 'active')) {
    const other = await c.env.DB.prepare("SELECT COUNT(*) AS c FROM students WHERE role = 'officer' AND status = 'active' AND id != ?")
      .bind(id)
      .first<{ c: number }>();
    if ((other?.c ?? 0) === 0) return c.json({ error: 'Lớp phải có ít nhất 1 Cán bộ Đoàn đang học.' }, 400);
  }

  await c.env.DB.prepare('UPDATE students SET stt = ?, full_name = ?, dob = ?, status = ?, username = ?, role = ? WHERE id = ?')
    .bind(nextStt, nextName, nextDob, nextStatus, nextUsername, nextRole, id)
    .run();
  const updated = await c.env.DB.prepare('SELECT * FROM students WHERE id = ?').bind(id).first<any>();
  return c.json({ student: toPublicUser(updated) });
});

app.post('/api/students/:id/reset-password', requireOfficer, async (c) => {
  const user = c.get('user');
  const id = Number(c.req.param('id'));
  const existing = await c.env.DB.prepare('SELECT * FROM students WHERE id = ?').bind(id).first<any>();
  if (!existing) return c.json({ error: 'Không tìm thấy học sinh.' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const customPw = body.newPassword ? String(body.newPassword).trim() : '';
  if (customPw && customPw.length < 4) return c.json({ error: 'Mật khẩu mới cần ít nhất 4 ký tự.' }, 400);
  const resetTo = customPw || (existing.username === 'canbodoan' ? '123456' : dobToDefaultPassword(existing.dob));
  const newHash = await hashPassword(resetTo);
  await c.env.DB.prepare('UPDATE students SET password_hash = ?, password_is_default = ? WHERE id = ?')
    .bind(newHash, customPw ? 0 : 1, id)
    .run();
  if (id === user.id) {
    const updated = await c.env.DB.prepare('SELECT * FROM students WHERE id = ?').bind(id).first<any>();
    const cfg = await getClassConfig(c.env.DB);
    await setAuthCookie(c, cfg.sessionSecret, updated);
  }
  return c.json({ ok: true, resetPassword: resetTo });
});

app.delete('/api/students/:id', requireOfficer, async (c) => {
  const user = c.get('user');
  const id = Number(c.req.param('id'));
  if (id === user.id) return c.json({ error: 'Không thể xóa tài khoản bạn đang đăng nhập.' }, 400);
  const target = await c.env.DB.prepare('SELECT role, status FROM students WHERE id = ?').bind(id).first<any>();
  if (!target) return c.json({ error: 'Không tìm thấy học sinh.' }, 404);
  if (target.role === 'officer' && target.status === 'active') {
    const other = await c.env.DB.prepare("SELECT COUNT(*) AS c FROM students WHERE role = 'officer' AND status = 'active' AND id != ?")
      .bind(id)
      .first<{ c: number }>();
    if ((other?.c ?? 0) === 0) return c.json({ error: 'Phải giữ lại ít nhất 1 Cán bộ Đoàn.' }, 400);
  }
  const { results: photos } = await c.env.DB.prepare('SELECT rel_path FROM submission_photos WHERE student_id = ?').bind(id).all<{ rel_path: string }>();
  for (const p of photos) await c.env.R2.delete(p.rel_path).catch(() => {});
  await c.env.DB.prepare('DELETE FROM students WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

app.get('/api/students/:id/profile', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const student = await c.env.DB.prepare('SELECT * FROM students WHERE id = ?').bind(id).first<any>();
  if (!student) return c.json({ error: 'Không tìm thấy học sinh.' }, 404);
  const [history, namesRes] = await Promise.all([
    getStudentHistory(c.env.DB, id, true),
    c.env.DB.prepare('SELECT full_name FROM students').all<{ full_name: string }>(),
  ]);
  const dupSet = computeDuplicateNameSet(namesRes.results);
  return c.json({ student: { ...toPublicUser(student), duplicate_name: dupSet.has(normalizeSearch(student.full_name)) }, history });
});

app.get('/api/students/template/excel', requireOfficer, async () => {
  const bytes = await buildSampleRosterExcel();
  return xlsxResponse(bytes, 'Mau_danh_sach_lop.xlsx');
});

app.get('/api/students/export/accounts', requireOfficer, async (c) => {
  const cfg = await getClassConfig(c.env.DB);
  const { results: students } = await c.env.DB.prepare('SELECT * FROM students ORDER BY stt ASC, id ASC').all<any>();
  const bytes = await buildAccountsExcel({ className: cfg.className, students });
  return xlsxResponse(bytes, `Tai_khoan_${slugifyDash(cfg.className)}.xlsx`);
});

app.post('/api/students/export/credentials', requireOfficer, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (!Array.isArray(body.accounts) || !body.accounts.length) {
    return c.json({ error: 'Không có dữ liệu tài khoản để xuất.' }, 400);
  }
  const cfg = await getClassConfig(c.env.DB);
  const bytes = await buildCredentialsExcel({
    className: cfg.className,
    accounts: body.accounts,
    titleText: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : undefined,
  });
  return xlsxResponse(bytes, `Tai_khoan_mat_khau_${slugifyDash(cfg.className)}.xlsx`);
});

app.post('/api/students/import/preview', requireOfficer, async (c) => {
  const form = await c.req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) return c.json({ error: 'Vui lòng chọn file Excel hoặc CSV.' }, 400);
  try {
    const students = parseRosterArrayBuffer(await file.arrayBuffer());
    if (!students.length) {
      return c.json({ error: 'Không tìm thấy dòng học sinh nào. Hãy kiểm tra file có cột STT và Họ và tên.' }, 400);
    }
    return c.json({ students, count: students.length });
  } catch (err: any) {
    return c.json({ error: `Không đọc được file: ${err.message}` }, 400);
  }
});

app.post('/api/students/import/confirm', requireOfficer, async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => ({}));
  const students = body.students;
  const mode = body.mode;
  const passwordMode = body.passwordMode || 'random';
  const cleanCustom = String(body.customPassword || '');

  if (!Array.isArray(students) || !students.length) return c.json({ error: 'Danh sách nhập trống.' }, 400);
  if (!['random', 'custom', 'dob'].includes(passwordMode)) return c.json({ error: 'Chế độ mật khẩu không hợp lệ.' }, 400);
  if (passwordMode === 'custom' && cleanCustom.length < 4) return c.json({ error: 'Mật khẩu hàng loạt cần ít nhất 4 ký tự.' }, 400);

  const cfg = await getClassConfig(c.env.DB);
  const now = new Date().toISOString();
  const usedUsernames = new Set<string>();

  if (mode === 'replace') {
    const { results: photos } = await c.env.DB.prepare('SELECT rel_path FROM submission_photos WHERE student_id != ?').bind(user.id).all<{ rel_path: string }>();
    for (const p of photos) await c.env.R2.delete(p.rel_path).catch(() => {});
    await c.env.DB.prepare('DELETE FROM students WHERE id != ?').bind(user.id).run();
    usedUsernames.add(String(user.username).toLowerCase());
  } else {
    const { results } = await c.env.DB.prepare('SELECT username FROM students WHERE username IS NOT NULL').all<{ username: string }>();
    for (const r of results) usedUsernames.add(r.username.toLowerCase());
  }

  let maxStt = 0;
  if (mode !== 'replace') {
    const m = await c.env.DB.prepare('SELECT COALESCE(MAX(stt), 0) AS m FROM students').first<{ m: number }>();
    maxStt = m?.m ?? 0;
  }

  const credentials: any[] = [];
  for (const item of students) {
    const name = String(item.fullName || item.full_name || '').trim().replace(/\s+/g, ' ');
    if (!name) continue;
    const parsedStt = Number.parseInt(item.stt, 10);
    maxStt++;
    const stt = mode === 'replace' && Number.isFinite(parsedStt) && parsedStt > 0 ? parsedStt : maxStt;
    const dobIso = item.dob ? parseDobToIso(item.dob) : null;
    const role = item.role === 'officer' ? 'officer' : 'student';
    const username = generateUniqueUsername(stt, usedUsernames, item.username || '', { className: cfg.className, fullName: name, dob: dobIso });
    const plainPw = passwordMode === 'random' ? generateRandomPassword(8) : passwordMode === 'custom' ? cleanCustom : dobToDefaultPassword(dobIso);
    const pwHash = await hashPassword(plainPw);
    const info = await c.env.DB.prepare(
      `INSERT INTO students (stt, full_name, dob, status, username, password_hash, password_is_default, role, created_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?)`
    )
      .bind(stt, name, dobIso, username, pwHash, passwordMode === 'custom' ? 0 : 1, role, now)
      .run();
    credentials.push({ id: Number(info.meta.last_row_id), stt, full_name: name, dob: dobIso, role, username, password: plainPw });
  }

  return c.json({ ok: true, added: credentials.length, credentials });
});

app.post('/api/students/bulk-passwords', requireOfficer, async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => ({}));
  const scope = body.scope || 'students';
  const passwordMode = body.passwordMode || 'random';
  const cleanCustom = String(body.customPassword || '');
  const regenerateUsernames = Boolean(body.regenerateUsernames);

  if (!['random', 'custom', 'dob'].includes(passwordMode)) return c.json({ error: 'Chế độ tạo mật khẩu không hợp lệ.' }, 400);
  if (passwordMode === 'custom' && cleanCustom.length < 4) return c.json({ error: 'Mật khẩu hàng loạt cần ít nhất 4 ký tự.' }, 400);

  let whereSql = "status = 'active' AND id != ?";
  if (scope === 'students') whereSql = "role = 'student' AND status = 'active' AND id != ?";
  else if (scope === 'default_only') whereSql = 'password_is_default = 1 AND id != ?';

  const { results: targets } = await c.env.DB.prepare(`SELECT * FROM students WHERE ${whereSql} ORDER BY stt ASC, id ASC`).bind(user.id).all<any>();
  if (!targets.length) return c.json({ error: 'Không có tài khoản nào phù hợp với phạm vi đã chọn.' }, 400);

  const cfg = await getClassConfig(c.env.DB);
  const usedUsernames = new Set<string>();
  if (regenerateUsernames) {
    const targetIds = new Set(targets.map((t) => t.id));
    const { results } = await c.env.DB.prepare('SELECT id, username FROM students WHERE username IS NOT NULL').all<any>();
    for (const r of results) {
      if (!targetIds.has(r.id)) usedUsernames.add(r.username.toLowerCase());
    }
  }

  const credentials: any[] = [];
  for (const st of targets) {
    const nextUsername = regenerateUsernames
      ? generateUniqueUsername(st.stt, usedUsernames, '', { className: cfg.className, fullName: st.full_name, dob: st.dob })
      : st.username;
    const plainPw = passwordMode === 'random' ? generateRandomPassword(8) : passwordMode === 'custom' ? cleanCustom : dobToDefaultPassword(st.dob);
    const pwHash = await hashPassword(plainPw);
    await c.env.DB.prepare('UPDATE students SET username = ?, password_hash = ?, password_is_default = ? WHERE id = ?')
      .bind(nextUsername, pwHash, passwordMode === 'custom' ? 0 : 1, st.id)
      .run();
    credentials.push({ id: st.id, stt: st.stt, full_name: st.full_name, dob: st.dob || null, role: st.role, username: nextUsername, password: plainPw });
  }

  return c.json({ ok: true, count: credentials.length, credentials });
});

// ---------- WEEKS ----------

app.get('/api/weeks', requireOfficer, async (c) => {
  const [weeksRes, activeRow] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM weeks ORDER BY id DESC').all<any>(),
    c.env.DB.prepare("SELECT COUNT(*) AS c FROM students WHERE status = 'active'").first<{ c: number }>(),
  ]);
  const activeCount = activeRow?.c ?? 0;
  const enriched = await Promise.all(
    weeksRes.results.map(async (w) => {
      const subRow = await c.env.DB.prepare(
        `SELECT COUNT(*) AS c FROM submissions sub
         JOIN students s ON s.id = sub.student_id
         WHERE sub.week_id = ? AND s.status = 'active'`
      )
        .bind(w.id)
        .first<{ c: number }>();
      const submittedCount = subRow?.c ?? 0;
      return {
        ...w,
        is_open: Boolean(w.is_open),
        is_expired: isDeadlinePassed(w.deadline),
        sample_photo_url: getSamplePhotoUrl(w),
        activeTotal: activeCount,
        submittedCount,
        missingCount: Math.max(0, activeCount - submittedCount),
        percent: activeCount > 0 ? Math.round((submittedCount / activeCount) * 100) : 0,
      };
    })
  );
  return c.json({ weeks: enriched });
});

app.post('/api/weeks', requireOfficer, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const cleanTitle = String(body.title || '').trim();
  if (!cleanTitle) return c.json({ error: 'Vui lòng nhập tên đợt nộp.' }, 400);

  let token = generateToken();
  while (await c.env.DB.prepare('SELECT id FROM weeks WHERE token = ?').bind(token).first()) {
    token = generateToken();
  }
  const deadlineVal = body.deadline ? new Date(body.deadline).toISOString() : null;
  if (body.deadline && Number.isNaN(new Date(body.deadline).getTime())) return c.json({ error: 'Hạn nộp không hợp lệ.' }, 400);

  const info = await c.env.DB.prepare(
    'INSERT INTO weeks (title, deadline, note, is_open, token, created_at) VALUES (?, ?, ?, 1, ?, ?)'
  )
    .bind(cleanTitle, deadlineVal, String(body.note || '').trim(), token, new Date().toISOString())
    .run();
  const week = await c.env.DB.prepare('SELECT * FROM weeks WHERE id = ?').bind(Number(info.meta.last_row_id)).first<any>();
  return c.json({ week: { ...week, is_open: Boolean(week.is_open) } }, 201);
});

app.put('/api/weeks/:id', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await c.env.DB.prepare('SELECT * FROM weeks WHERE id = ?').bind(id).first<any>();
  if (!existing) return c.json({ error: 'Không tìm thấy đợt nộp.' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const nextTitle = body.title !== undefined ? String(body.title).trim() : existing.title;
  if (!nextTitle) return c.json({ error: 'Tên đợt nộp không được để trống.' }, 400);
  const nextNote = body.note !== undefined ? String(body.note).trim() : existing.note;
  const nextIsOpen = body.is_open !== undefined ? (body.is_open ? 1 : 0) : existing.is_open;
  let nextDeadline = existing.deadline;
  if (body.deadline !== undefined) {
    if (!body.deadline) nextDeadline = null;
    else {
      const parsed = new Date(body.deadline);
      if (Number.isNaN(parsed.getTime())) return c.json({ error: 'Hạn nộp không hợp lệ.' }, 400);
      nextDeadline = parsed.toISOString();
    }
  }
  await c.env.DB.prepare('UPDATE weeks SET title = ?, deadline = ?, note = ?, is_open = ? WHERE id = ?')
    .bind(nextTitle, nextDeadline, nextNote, nextIsOpen, id)
    .run();
  const updated = await c.env.DB.prepare('SELECT * FROM weeks WHERE id = ?').bind(id).first<any>();
  return c.json({ week: { ...updated, is_open: Boolean(updated.is_open) } });
});

app.post('/api/weeks/:id/regenerate-token', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await c.env.DB.prepare('SELECT id FROM weeks WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'Không tìm thấy đợt nộp.' }, 404);
  let token = generateToken();
  while (await c.env.DB.prepare('SELECT id FROM weeks WHERE token = ?').bind(token).first()) {
    token = generateToken();
  }
  await c.env.DB.prepare('UPDATE weeks SET token = ? WHERE id = ?').bind(token, id).run();
  return c.json({ ok: true, token });
});

app.delete('/api/weeks/:id', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const weekRow = await c.env.DB.prepare('SELECT sample_photo_path FROM weeks WHERE id = ?').bind(id).first<any>();
  if (weekRow?.sample_photo_path) await c.env.R2.delete(weekRow.sample_photo_path).catch(() => {});
  const { results: photos } = await c.env.DB.prepare('SELECT rel_path FROM submission_photos WHERE week_id = ?').bind(id).all<{ rel_path: string }>();
  for (const p of photos) await c.env.R2.delete(p.rel_path).catch(() => {});
  const info = await c.env.DB.prepare('DELETE FROM weeks WHERE id = ?').bind(id).run();
  if (!info.meta.changes) return c.json({ error: 'Không tìm thấy đợt nộp.' }, 404);
  return c.json({ ok: true });
});

app.post('/api/weeks/:id/sample-photo', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const week = await c.env.DB.prepare('SELECT * FROM weeks WHERE id = ?').bind(id).first<any>();
  if (!week) return c.json({ error: 'Không tìm thấy đợt nộp.' }, 404);
  const form = await c.req.formData();
  const file = form.get('photo');
  if (!(file instanceof File) || !file.size) return c.json({ error: 'Vui lòng chọn ảnh mẫu.' }, 400);
  if (!isValidImageMime(file.type, file.name)) return c.json({ error: 'Chỉ chấp nhận file ảnh.' }, 400);
  const buf = await file.arrayBuffer();
  if (buf.byteLength > MAX_IMAGE_BYTES) return c.json({ error: 'Ảnh mẫu quá lớn (tối đa 15MB).' }, 400);

  if (week.sample_photo_path) await c.env.R2.delete(week.sample_photo_path).catch(() => {});
  const ext = extFromMime(file.type, file.name);
  const relPath = `samples/${Date.now()}_${randomHex(4)}${ext}`;
  const mimeType = file.type || 'image/jpeg';
  await c.env.R2.put(relPath, buf, { httpMetadata: { contentType: mimeType } });
  await c.env.DB.prepare('UPDATE weeks SET sample_photo_path = ? WHERE id = ?').bind(relPath, id).run();
  return c.json({ ok: true, sample_photo_url: getSamplePhotoUrl({ token: week.token, sample_photo_path: relPath }) });
});

app.delete('/api/weeks/:id/sample-photo', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const week = await c.env.DB.prepare('SELECT sample_photo_path FROM weeks WHERE id = ?').bind(id).first<any>();
  if (!week) return c.json({ error: 'Không tìm thấy đợt nộp.' }, 404);
  if (week.sample_photo_path) await c.env.R2.delete(week.sample_photo_path).catch(() => {});
  await c.env.DB.prepare('UPDATE weeks SET sample_photo_path = NULL WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

app.get('/api/weeks/:id/board', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const data = await getWeekBoardData(c.env.DB, id);
  if (!data) return c.json({ error: 'Không tìm thấy đợt nộp.' }, 404);
  const cfg = await getClassConfig(c.env.DB);
  const publicUrl = `${getBaseUrl(c)}/nop/${data.week.token}`;
  const qrDataUrl = await generateQrDataUrl(publicUrl);
  return c.json({ ...data, className: cfg.className, publicUrl, qrDataUrl });
});

// Officer manual upload/replace
app.post('/api/weeks/:weekId/students/:studentId/submission', requireOfficer, async (c) => {
  const weekId = Number(c.req.param('weekId'));
  const studentId = Number(c.req.param('studentId'));
  const [week, student] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM weeks WHERE id = ?').bind(weekId).first<any>(),
    c.env.DB.prepare('SELECT * FROM students WHERE id = ?').bind(studentId).first<any>(),
  ]);
  if (!week) return c.json({ error: 'Không tìm thấy đợt nộp.' }, 404);
  if (!student) return c.json({ error: 'Không tìm thấy học sinh.' }, 404);
  const form = await c.req.formData();
  const files = form.getAll('photos').filter((v): v is File => v instanceof File && v.size > 0);
  if (!files.length) return c.json({ error: 'Vui lòng chọn ít nhất 1 ảnh.' }, 400);
  const mode = form.get('mode') === 'append' ? 'append' : 'replace';
  const noteVal = form.get('note');
  const note = typeof noteVal === 'string' ? noteVal : undefined;
  try {
    const submissionId = await upsertSubmissionWithFiles(c.env, { week, student, files, source: 'officer', note, mode });
    return c.json({ ok: true, submissionId });
  } catch (err: any) {
    return c.json({ error: err.message || 'Lỗi tải ảnh.' }, 400);
  }
});

app.put('/api/submissions/:id', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await c.env.DB.prepare('SELECT * FROM submissions WHERE id = ?').bind(id).first<any>();
  if (!existing) return c.json({ error: 'Không tìm thấy bài nộp.' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const note = body.note !== undefined ? String(body.note).trim() : existing.note;
  await c.env.DB.prepare('UPDATE submissions SET note = ?, updated_at = ? WHERE id = ?')
    .bind(note, new Date().toISOString(), id)
    .run();
  return c.json({ ok: true, note });
});

app.delete('/api/submissions/:id', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const existing = await c.env.DB.prepare('SELECT id FROM submissions WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'Không tìm thấy bài nộp.' }, 404);
  await deleteSubmissionFiles(c.env, id);
  await c.env.DB.prepare('DELETE FROM submissions WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

app.delete('/api/submission-photos/:photoId', requireOfficer, async (c) => {
  const photoId = Number(c.req.param('photoId'));
  const photo = await c.env.DB.prepare('SELECT * FROM submission_photos WHERE id = ?').bind(photoId).first<any>();
  if (!photo) return c.json({ error: 'Không tìm thấy ảnh.' }, 404);
  await c.env.R2.delete(photo.rel_path).catch(() => {});
  await c.env.DB.prepare('DELETE FROM submission_photos WHERE id = ?').bind(photoId).run();
  const rem = await c.env.DB.prepare('SELECT COUNT(*) AS c FROM submission_photos WHERE submission_id = ?')
    .bind(photo.submission_id)
    .first<{ c: number }>();
  if ((rem?.c ?? 0) === 0) {
    await c.env.DB.prepare('DELETE FROM submissions WHERE id = ?').bind(photo.submission_id).run();
  }
  return c.json({ ok: true, submissionDeleted: (rem?.c ?? 0) === 0 });
});

// ---------- STATS & EXPORTS ----------

app.get('/api/stats/summary', requireOfficer, async (c) => {
  const cfg = await getClassConfig(c.env.DB);
  return c.json({ className: cfg.className, ...(await getSummaryStats(c.env.DB)) });
});

app.get('/api/stats/export/excel', requireOfficer, async (c) => {
  const cfg = await getClassConfig(c.env.DB);
  const data = await getSummaryStats(c.env.DB);
  const bytes = await buildSummaryExcelReport({
    className: cfg.className,
    weeks: data.weeks,
    rows: data.rows,
    overall: data.overall,
  });
  return xlsxResponse(bytes, `Tong_hop_${slugifyDash(cfg.className)}.xlsx`);
});

app.get('/api/weeks/:id/export/excel', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const data = await getWeekBoardData(c.env.DB, id);
  if (!data) return c.json({ error: 'Không tìm thấy đợt nộp.' }, 404);
  const cfg = await getClassConfig(c.env.DB);
  const bytes = await buildExcelReport({
    className: cfg.className,
    week: data.week,
    rosterRows: data.rows,
    stats: data.stats,
  });
  return xlsxResponse(bytes, `Bao_cao_${slugifyDash(cfg.className)}_${slugifyDash(data.week.title)}.xlsx`);
});

app.get('/api/weeks/:id/export/zip', requireOfficer, async (c) => {
  const id = Number(c.req.param('id'));
  const data = await getWeekBoardData(c.env.DB, id);
  if (!data) return c.json({ error: 'Không tìm thấy đợt nộp.' }, 404);
  const cfg = await getClassConfig(c.env.DB);
  const submittedEntries = data.rows
    .filter((r) => r.student_status === 'active' && r.submission && r.submission.photos.length > 0)
    .map((r) => ({ stt: r.stt, full_name: r.full_name, photos: r.submission!.photos }));
  const { filename, bytes } = await buildPhotoZipBytes({
    className: cfg.className,
    weekTitle: data.week.title,
    r2: c.env.R2,
    entries: submittedEntries,
  });
  return new Response(bytes, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
});

// Fallback for unknown /api routes
app.all('/api/*', (c) => c.json({ error: 'Không tìm thấy API.' }, 404));

// Non-API routes fall through to static assets (handled automatically by Workers Static Assets)
app.all('*', async (c) => {
  if (c.env.ASSETS) return c.env.ASSETS.fetch(c.req.raw);
  return c.text('Not found', 404);
});

export default app;

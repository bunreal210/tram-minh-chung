const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const QRCode = require('qrcode');

const { db, UPLOADS_DIR, SAMPLES_DIR, setSetting, getClassConfig } = require('./db');
const {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  hashPassword,
  verifyPassword,
  passwordStamp,
  createSessionCookie,
  parseSessionCookie,
} = require('./auth');
const {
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
  safeJoin,
  ensureDir,
  removeFileIfExists,
  extFromMime,
  isValidImageMime,
  slugifyDash,
  formatVnDateTime,
} = require('./utils');
const {
  buildExcelReport,
  buildSummaryExcelReport,
  buildAccountsExcel,
  buildCredentialsExcel,
  buildSampleRosterExcel,
  parseRosterBuffer,
  streamPhotoZip,
} = require('./exports');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '5mb' }));
app.use(cookieParser());

const imageUploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, cb) => {
    if (isValidImageMime(file.mimetype, file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Chỉ chấp nhận file ảnh (JPG, PNG, WEBP, HEIC).'));
    }
  },
});

const excelUploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

function toPublicUser(row) {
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

function makeReceiptCode(weekId, studentId, submittedAt) {
  const sig = crypto
    .createHash('sha256')
    .update(`receipt:${weekId}:${studentId}:${submittedAt}`)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
  return `DOAN-W${weekId}-S${padStt(studentId)}-${sig}`;
}

function getAuthenticatedUser(req) {
  const cfg = getClassConfig();
  const raw = req.cookies[SESSION_COOKIE];
  const payload = parseSessionCookie(raw, cfg.sessionSecret);
  if (!payload) return null;
  const user = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(payload.uid));
  if (!user) return null;
  if (passwordStamp(user.password_hash) !== payload.pw) return null;
  return user;
}

function requireAuth(req, res, next) {
  const user = getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục.' });
  }
  if (user.status === 'inactive') {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return res.status(403).json({ error: 'Tài khoản này đã được đánh dấu nghỉ học.' });
  }
  req.user = user;
  next();
}

function requireOfficer(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== 'officer') {
      return res.status(403).json({ error: 'Chỉ Cán bộ Đoàn mới có quyền thực hiện thao tác này.' });
    }
    next();
  });
}

function getBaseUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function computeDuplicateNameSet(rows) {
  const counts = new Map();
  for (const r of rows) {
    const k = normalizeSearch(r.full_name);
    if (!k) continue;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const dups = new Set();
  for (const [k, c] of counts.entries()) {
    if (c > 1) dups.add(k);
  }
  return dups;
}

function buildDuplicatePhotoMap(weekId) {
  // Returns Map<student_id, Array<{ student_id, stt, full_name, dob }>> for students sharing identical SHA-256 photo in a week
  const photos = db
    .prepare(
      `SELECT p.student_id, p.sha256, s.stt, s.full_name, s.dob
       FROM submission_photos p
       JOIN students s ON s.id = p.student_id
       WHERE p.week_id = ? AND p.sha256 IS NOT NULL AND p.sha256 != ''`
    )
    .all(weekId);

  const byHash = new Map();
  for (const p of photos) {
    if (!byHash.has(p.sha256)) byHash.set(p.sha256, new Map());
    byHash.get(p.sha256).set(p.student_id, {
      student_id: p.student_id,
      stt: p.stt,
      full_name: p.full_name,
      dob: p.dob || null,
    });
  }

  const dupByStudent = new Map();
  for (const studentMap of byHash.values()) {
    if (studentMap.size < 2) continue;
    const allInGroup = Array.from(studentMap.values());
    for (const st of allInGroup) {
      if (!dupByStudent.has(st.student_id)) dupByStudent.set(st.student_id, new Map());
      for (const other of allInGroup) {
        if (other.student_id !== st.student_id) {
          dupByStudent.get(st.student_id).set(other.student_id, other);
        }
      }
    }
  }

  const result = new Map();
  for (const [sid, othersMap] of dupByStudent.entries()) {
    const sorted = Array.from(othersMap.values()).sort((a, b) => a.stt - b.stt);
    result.set(sid, sorted);
  }
  return result;
}

function getSamplePhotoUrl(week) {
  if (!week || !week.sample_photo_path) return null;
  return `/api/public/weeks/${encodeURIComponent(week.token)}/sample-photo`;
}

function getWeekBoardData(weekId) {
  const week = db.prepare('SELECT * FROM weeks WHERE id = ?').get(weekId);
  if (!week) return null;

  const students = db
    .prepare(
      'SELECT id, stt, full_name, dob, status, username, role, password_is_default FROM students ORDER BY stt ASC, id ASC'
    )
    .all();

  const dupSet = computeDuplicateNameSet(students);
  const dupPhotoMap = buildDuplicatePhotoMap(weekId);

  const submissions = db
    .prepare('SELECT * FROM submissions WHERE week_id = ?')
    .all(weekId);

  const photos = db
    .prepare('SELECT * FROM submission_photos WHERE week_id = ? ORDER BY id ASC')
    .all(weekId);

  const subByStudent = new Map();
  for (const s of submissions) subByStudent.set(s.student_id, s);

  const photosBySub = new Map();
  for (const p of photos) {
    if (!photosBySub.has(p.submission_id)) photosBySub.set(p.submission_id, []);
    photosBySub.get(p.submission_id).push({
      id: p.id,
      url: `/api/files/${p.rel_path.split('/').map(encodeURIComponent).join('/')}`,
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
    if (st.status === 'inactive') {
      inactiveCount++;
    } else {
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
    stats: {
      activeTotal,
      submittedCount,
      missingCount,
      inactiveCount,
      duplicatePhotoCount,
      percent,
    },
    rows,
  };
}

function getStudentHistory(studentId, includeDuplicateInfo = false) {
  const weeks = db.prepare('SELECT * FROM weeks ORDER BY id DESC').all();
  const subs = db.prepare('SELECT * FROM submissions WHERE student_id = ?').all(studentId);
  const photos = db
    .prepare('SELECT * FROM submission_photos WHERE student_id = ? ORDER BY id ASC')
    .all(studentId);

  const activeTotal = db
    .prepare("SELECT COUNT(*) AS c FROM students WHERE status = 'active'")
    .get().c;

  const subByWeek = new Map();
  for (const s of subs) subByWeek.set(s.week_id, s);

  const photosBySub = new Map();
  for (const p of photos) {
    if (!photosBySub.has(p.submission_id)) photosBySub.set(p.submission_id, []);
    photosBySub.get(p.submission_id).push({
      id: p.id,
      url: `/api/files/${p.rel_path.split('/').map(encodeURIComponent).join('/')}`,
      original_name: p.original_name,
      sha256: p.sha256 || null,
      created_at: p.created_at,
    });
  }

  return weeks.map((w) => {
    const sub = subByWeek.get(w.id) || null;
    const expired = isDeadlinePassed(w.deadline);
    let dupWith = [];
    if (includeDuplicateInfo && sub) {
      const dupMap = buildDuplicatePhotoMap(w.id);
      dupWith = dupMap.get(studentId) || [];
    }

    const weekSubmittedCount = db
      .prepare(
        `SELECT COUNT(*) AS c FROM submissions s
         JOIN students st ON st.id = s.student_id
         WHERE s.week_id = ? AND st.status = 'active'`
      )
      .get(w.id).c;

    const topEarly = db
      .prepare(
        `SELECT st.stt, st.full_name, s.submitted_at
         FROM submissions s
         JOIN students st ON st.id = s.student_id
         WHERE s.week_id = ? AND st.status = 'active'
         ORDER BY s.submitted_at ASC
         LIMIT 3`
      )
      .all(w.id)
      .map((r) => ({ stt: r.stt, full_name: r.full_name, submitted_at: r.submitted_at }));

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
      top_early: topEarly,
      submission: sub
        ? {
            id: sub.id,
            submitted_at: sub.submitted_at,
            updated_at: sub.updated_at,
            source: sub.source,
            note: sub.note,
            receipt_code: makeReceiptCode(w.id, studentId, sub.submitted_at),
            is_early: isEarly,
            duplicate_photo: includeDuplicateInfo ? dupWith.length > 0 : false,
            duplicate_with: includeDuplicateInfo ? dupWith : [],
            photos: photosBySub.get(sub.id) || [],
          }
        : null,
    };
  });
}

function computePersonalStats(history) {
  const totalWeeks = history.length;
  const submittedCount = history.filter((h) => Boolean(h.submission)).length;
  const missingCount = Math.max(0, totalWeeks - submittedCount);
  const percent = totalWeeks > 0 ? Math.round((submittedCount / totalWeeks) * 100) : 0;
  const earlyCount = history.filter((h) => h.submission?.is_early).length;
  const unsubmittedOpenCount = history.filter((h) => h.canSubmit && !h.submission).length;

  // Chronological order (oldest -> newest) for streak calculation
  const chrono = [...history].reverse();
  let bestStreak = 0;
  let running = 0;
  for (const h of chrono) {
    if (h.submission) {
      running++;
      if (running > bestStreak) bestStreak = running;
    } else {
      running = 0;
    }
  }
  // Current streak counting backwards from most recent week (allowing open unsubmitted current week to not break streak yet)
  let currentStreak = 0;
  let started = false;
  for (const h of history) {
    if (h.submission) {
      currentStreak++;
      started = true;
    } else if (!started && h.canSubmit) {
      continue;
    } else {
      break;
    }
  }

  const badges = [];
  if (totalWeeks > 0 && submittedCount === totalWeeks) {
    badges.push({ id: 'perfect', label: 'Đủ 100%', tone: 'success' });
  }
  if (bestStreak >= 3) {
    badges.push({ id: 'streak3', label: `Chuỗi ${bestStreak} đợt`, tone: 'brand' });
  }
  if (earlyCount >= 1) {
    badges.push({ id: 'early', label: `Nộp sớm (${earlyCount})`, tone: 'warning' });
  }

  const previousHashes = {};
  for (const h of history) {
    if (h.submission?.photos) {
      for (const p of h.submission.photos) {
        if (p.sha256 && !previousHashes[p.sha256]) {
          previousHashes[p.sha256] = {
            week_id: h.week_id,
            week_title: h.week_title,
          };
        }
      }
    }
  }

  return {
    totalWeeks,
    submittedCount,
    missingCount,
    percent,
    currentStreak,
    bestStreak,
    earlyCount,
    unsubmittedOpenCount,
    badges,
    previousHashes,
  };
}

function getSummaryStats() {
  const weeksRaw = db.prepare('SELECT * FROM weeks ORDER BY id ASC').all();
  const students = db
    .prepare('SELECT id, stt, full_name, dob, status, username, role FROM students ORDER BY stt ASC, id ASC')
    .all();
  const dupNameSet = computeDuplicateNameSet(students);

  const dupPhotoByWeek = new Map();
  for (const w of weeksRaw) {
    dupPhotoByWeek.set(w.id, buildDuplicatePhotoMap(w.id));
  }

  const subs = db.prepare('SELECT week_id, student_id, submitted_at, source, note FROM submissions').all();
  const subMap = new Map();
  for (const s of subs) {
    subMap.set(`${s.week_id}:${s.student_id}`, s);
  }

  const activeStudents = students.filter((s) => s.status === 'active');
  const activeTotal = activeStudents.length;

  const weeks = weeksRaw.map((w) => {
    let submittedCount = 0;
    let duplicateCount = 0;
    const dupMap = dupPhotoByWeek.get(w.id);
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
    const cells = {};
    let submittedCount = 0;
    let duplicateWeeksCount = 0;
    for (const w of weeksRaw) {
      const sub = subMap.get(`${w.id}:${st.id}`) || null;
      const dupWith = dupPhotoByWeek.get(w.id).get(st.id) || [];
      if (sub) {
        submittedCount++;
        if (dupWith.length > 0) duplicateWeeksCount++;
      }
      cells[w.id] = sub
        ? {
            submitted: true,
            submitted_at: sub.submitted_at,
            source: sub.source,
            note: sub.note,
            duplicate_photo: dupWith.length > 0,
          }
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

function savePhotoBufferToDisk({ buffer, originalName, mimeType, targetDir }) {
  ensureDir(targetDir);
  const ext = extFromMime(mimeType, originalName);
  const fileName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
  const fullPath = safeJoin(targetDir, fileName);
  fs.writeFileSync(fullPath, buffer);
  const relPath = path.relative(UPLOADS_DIR, fullPath).replace(/\\/g, '/');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return {
    fileName,
    fullPath,
    relPath,
    sha256,
    sizeBytes: buffer.length,
    mimeType: mimeType || 'image/jpeg',
  };
}

function deleteSubmissionPhotoFiles(submissionId) {
  const oldPhotos = db
    .prepare('SELECT id, rel_path FROM submission_photos WHERE submission_id = ?')
    .all(submissionId);
  for (const p of oldPhotos) {
    try {
      removeFileIfExists(safeJoin(UPLOADS_DIR, p.rel_path));
    } catch {
      // ignore
    }
  }
  db.prepare('DELETE FROM submission_photos WHERE submission_id = ?').run(submissionId);
}

function upsertSubmissionWithBuffers({ week, student, files, source, note, mode = 'replace' }) {
  const now = new Date().toISOString();
  const weekFolder = getWeekFolderName(week.id, week.title);
  const studentFolder = getStudentFolderName(student.stt, student.full_name);
  const targetDir = safeJoin(UPLOADS_DIR, weekFolder, studentFolder);

  const existing = db
    .prepare('SELECT * FROM submissions WHERE week_id = ? AND student_id = ?')
    .get(week.id, student.id);

  let submissionId;
  if (existing) {
    if (mode === 'replace') {
      deleteSubmissionPhotoFiles(existing.id);
    }
    const nextNote = note !== undefined ? String(note) : existing.note;
    db.prepare(
      'UPDATE submissions SET submitted_at = ?, updated_at = ?, source = ?, note = ? WHERE id = ?'
    ).run(now, now, source, nextNote, existing.id);
    submissionId = existing.id;
  } else {
    const info = db
      .prepare(
        'INSERT INTO submissions (week_id, student_id, submitted_at, source, note, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(week.id, student.id, now, source, String(note || ''), now);
    submissionId = Number(info.lastInsertRowid);
  }

  const insertPhoto = db.prepare(
    `INSERT INTO submission_photos
     (submission_id, week_id, student_id, rel_path, original_name, mime_type, size_bytes, sha256, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const f of files) {
    const saved = savePhotoBufferToDisk({
      buffer: f.buffer,
      originalName: f.originalname,
      mimeType: f.mimetype,
      targetDir,
    });
    insertPhoto.run(
      submissionId,
      week.id,
      student.id,
      saved.relPath,
      f.originalname || '',
      saved.mimeType,
      saved.sizeBytes,
      saved.sha256,
      now
    );
  }

  return submissionId;
}

// ---------- AUTH ROUTES ----------

app.get('/api/auth/me', (req, res) => {
  const cfg = getClassConfig();
  const user = getAuthenticatedUser(req);
  if (!user || user.status === 'inactive') {
    return res.json({ authenticated: false, className: cfg.className });
  }
  const pendingRequestsCount =
    user.role === 'officer'
      ? db.prepare("SELECT COUNT(*) AS c FROM student_requests WHERE status = 'pending'").get().c
      : 0;
  return res.json({
    authenticated: true,
    className: cfg.className,
    user: toPublicUser(user),
    pendingRequestsCount,
  });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const cleanUser = sanitizeUsername(username);
  if (!cleanUser || !password) {
    return res.status(400).json({ error: 'Vui lòng nhập tên đăng nhập và mật khẩu.' });
  }
  const user = db.prepare('SELECT * FROM students WHERE lower(username) = ?').get(cleanUser);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu chưa đúng.' });
  }
  if (user.status === 'inactive') {
    return res.status(403).json({ error: 'Tài khoản này đã được đánh dấu nghỉ học.' });
  }

  const cfg = getClassConfig();
  const cookieValue = createSessionCookie(cfg.sessionSecret, user);
  res.cookie(SESSION_COOKIE, cookieValue, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  res.json({
    ok: true,
    className: cfg.className,
    user: toPublicUser(user),
  });
});

app.post('/api/auth/logout', (_req, res) => {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

app.put('/api/auth/password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!verifyPassword(currentPassword, req.user.password_hash)) {
    return res.status(400).json({ error: 'Mật khẩu hiện tại không đúng.' });
  }
  if (!newPassword || String(newPassword).length < 4) {
    return res.status(400).json({ error: 'Mật khẩu mới cần ít nhất 4 ký tự.' });
  }

  const newHash = hashPassword(newPassword);
  db.prepare('UPDATE students SET password_hash = ?, password_is_default = 0 WHERE id = ?').run(
    newHash,
    req.user.id
  );
  const updated = db.prepare('SELECT * FROM students WHERE id = ?').get(req.user.id);
  const cfg = getClassConfig();
  res.cookie(SESSION_COOKIE, createSessionCookie(cfg.sessionSecret, updated), {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  res.json({ ok: true, user: toPublicUser(updated) });
});

// ---------- SELF-SERVICE (STUDENT + OFFICER PERSONAL SUBMISSIONS) ----------

app.get('/api/me/submissions', requireAuth, (req, res) => {
  const cfg = getClassConfig();
  const history = getStudentHistory(req.user.id, false);
  const personalStats = computePersonalStats(history);
  res.json({
    className: cfg.className,
    user: toPublicUser(req.user),
    history,
    personalStats,
  });
});

app.put('/api/me/contact', requireOfficer, (req, res) => {
  const contact = String(req.body?.contact || '').trim().slice(0, 160);
  db.prepare('UPDATE students SET contact = ? WHERE id = ?').run(contact, req.user.id);
  const updated = db.prepare('SELECT * FROM students WHERE id = ?').get(req.user.id);
  res.json({ ok: true, user: toPublicUser(updated) });
});

app.delete('/api/me/weeks/:token/submission', requireAuth, (req, res) => {
  const { token } = req.params;
  const week = db.prepare('SELECT * FROM weeks WHERE token = ?').get(token);
  if (!week) return res.status(404).json({ error: 'Không tìm thấy đợt nộp.' });
  if (!week.is_open || isDeadlinePassed(week.deadline)) {
    return res.status(403).json({
      error: 'Đã khóa hoặc hết hạn nộp nên không thể tự rút bài. Hãy gửi yêu cầu cho Cán bộ Đoàn nếu cần hỗ trợ.',
    });
  }
  const existing = db
    .prepare('SELECT id FROM submissions WHERE week_id = ? AND student_id = ?')
    .get(week.id, req.user.id);
  if (!existing) {
    return res.status(404).json({ error: 'Bạn chưa có bài nộp trong đợt này.' });
  }
  deleteSubmissionPhotoFiles(existing.id);
  db.prepare('DELETE FROM submissions WHERE id = ?').run(existing.id);
  res.json({ ok: true });
});

app.get('/api/me/weeks/:token', requireAuth, (req, res) => {
  const { token } = req.params;
  const week = db.prepare('SELECT * FROM weeks WHERE token = ?').get(token);
  if (!week) {
    return res.status(404).json({ error: 'Link nộp bài không tồn tại hoặc đã thay đổi.' });
  }
  const historyItem = getStudentHistory(req.user.id).find((h) => h.week_id === week.id);
  const cfg = getClassConfig();
  res.json({
    className: cfg.className,
    user: toPublicUser(req.user),
    week: historyItem,
  });
});

app.post(
  '/api/me/weeks/:token/submit',
  requireAuth,
  imageUploadMemory.array('photos', 5),
  (req, res) => {
    const { token } = req.params;
    const week = db.prepare('SELECT * FROM weeks WHERE token = ?').get(token);
    if (!week) return res.status(404).json({ error: 'Link nộp bài không tồn tại.' });

    if (!week.is_open) {
      return res.status(403).json({
        error: 'Đợt nộp này đã khóa. Hãy liên hệ Cán bộ Đoàn nếu bạn cần nộp muộn.',
      });
    }
    if (isDeadlinePassed(week.deadline)) {
      return res.status(403).json({
        error: 'Đợt nộp này đã hết hạn. Hãy liên hệ Cán bộ Đoàn nếu bạn cần nộp muộn.',
      });
    }
    if (!req.files || !req.files.length) {
      return res.status(400).json({ error: 'Vui lòng chọn hoặc chụp ít nhất 1 ảnh minh chứng.' });
    }

    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 200) : '';
    const existing = db
      .prepare('SELECT id FROM submissions WHERE week_id = ? AND student_id = ?')
      .get(week.id, req.user.id);

    const submissionId = upsertSubmissionWithBuffers({
      week,
      student: req.user,
      files: req.files,
      source: 'student',
      note,
      mode: 'replace',
    });

    const sub = db.prepare('SELECT * FROM submissions WHERE id = ?').get(submissionId);
    const photos = db
      .prepare('SELECT id, rel_path, original_name, created_at FROM submission_photos WHERE submission_id = ? ORDER BY id ASC')
      .all(submissionId)
      .map((p) => ({
        id: p.id,
        url: `/api/files/${p.rel_path.split('/').map(encodeURIComponent).join('/')}`,
        original_name: p.original_name,
        created_at: p.created_at,
      }));

    res.json({
      ok: true,
      replaced: Boolean(existing),
      submission: {
        id: sub.id,
        submitted_at: sub.submitted_at,
        submitted_label: formatVnDateTime(sub.submitted_at),
        source: sub.source,
        note: sub.note,
        receipt_code: makeReceiptCode(week.id, req.user.id, sub.submitted_at),
        photos,
      },
    });
  }
);

// Public metadata only (no student names or submissions leaked) for login screen at /nop/:token
app.get('/api/public/weeks/:token', (req, res) => {
  const { token } = req.params;
  const week = db.prepare('SELECT * FROM weeks WHERE token = ?').get(token);
  if (!week) {
    return res.status(404).json({ error: 'Link nộp bài không tồn tại hoặc đã thay đổi.' });
  }
  const cfg = getClassConfig();
  const expired = isDeadlinePassed(week.deadline);
  res.json({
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

app.get('/api/public/weeks/:token/sample-photo', (req, res) => {
  const { token } = req.params;
  const week = db.prepare('SELECT sample_photo_path FROM weeks WHERE token = ?').get(token);
  if (!week || !week.sample_photo_path) {
    return res.status(404).send('Not found');
  }
  try {
    const absPath = safeJoin(UPLOADS_DIR, week.sample_photo_path);
    if (!fs.existsSync(absPath)) return res.status(404).send('Not found');
    res.setHeader('Cache-Control', 'public, max-age=600');
    return res.sendFile(absPath);
  } catch {
    return res.status(400).send('Invalid path');
  }
});

// ---------- PROTECTED FILE SERVING ----------

app.get('/api/files/{*filePath}', requireAuth, (req, res) => {
  const rawParts = Array.isArray(req.params.filePath)
    ? req.params.filePath
    : String(req.params.filePath || '').split('/');
  const relPath = rawParts.map((s) => decodeURIComponent(s)).join('/');

  // Officers can view all files; students can ONLY view their own submitted photos
  if (req.user.role !== 'officer') {
    const owned = db
      .prepare('SELECT id FROM submission_photos WHERE rel_path = ? AND student_id = ?')
      .get(relPath, req.user.id);
    if (!owned) {
      return res.status(403).send('Forbidden');
    }
  }

  try {
    const absPath = safeJoin(UPLOADS_DIR, relPath);
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      return res.status(404).send('Not found');
    }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.sendFile(absPath);
  } catch {
    return res.status(400).send('Invalid path');
  }
});

// ---------- SETTINGS (OFFICER ONLY) ----------

app.get('/api/settings', requireOfficer, (_req, res) => {
  const cfg = getClassConfig();
  res.json({ className: cfg.className });
});

app.put('/api/settings', requireOfficer, (req, res) => {
  const { className } = req.body || {};
  if (typeof className !== 'string' || !className.trim()) {
    return res.status(400).json({ error: 'Tên lớp không được để trống.' });
  }
  setSetting('class_name', className.trim());
  const cfg = getClassConfig();
  res.json({ ok: true, className: cfg.className });
});

// ---------- STUDENTS / ACCOUNTS (OFFICER ONLY) ----------

app.get('/api/students', requireOfficer, (_req, res) => {
  const rawStudents = db
    .prepare(
      `SELECT s.id, s.stt, s.full_name, s.dob, s.status, s.username, s.role, s.password_is_default, s.created_at,
        (SELECT COUNT(*) FROM submissions sub WHERE sub.student_id = s.id) AS submitted_weeks
       FROM students s
       ORDER BY s.stt ASC, s.id ASC`
    )
    .all();

  const dupSet = computeDuplicateNameSet(rawStudents);
  const students = rawStudents.map((s) => ({
    ...s,
    passwordIsDefault: Boolean(s.password_is_default),
    duplicate_name: dupSet.has(normalizeSearch(s.full_name)),
  }));
  const totalWeeks = db.prepare('SELECT COUNT(*) AS c FROM weeks').get().c;
  res.json({ students, totalWeeks });
});

app.post('/api/students', requireOfficer, (req, res) => {
  const { stt, fullName, dob, status, role, username, password } = req.body || {};
  const cleanName = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (!cleanName) return res.status(400).json({ error: 'Vui lòng nhập họ tên học sinh.' });

  const maxRow = db.prepare('SELECT COALESCE(MAX(stt), 0) AS m FROM students').get();
  const nextStt = Number.isFinite(Number(stt)) && Number(stt) > 0 ? Number(stt) : maxRow.m + 1;
  const dobIso = dob ? parseDobToIso(dob) : null;
  if (dob && !dobIso) {
    return res.status(400).json({ error: 'Ngày sinh không hợp lệ.' });
  }

  const existingUsers = new Set(
    db.prepare('SELECT username FROM students WHERE username IS NOT NULL').all().map((r) => r.username.toLowerCase())
  );
  if (username) {
    const cleanPref = sanitizeUsername(username);
    if (!cleanPref) {
      return res.status(400).json({ error: 'Tên đăng nhập chỉ nên dùng chữ không dấu, số, dấu chấm hoặc gạch dưới.' });
    }
    if (existingUsers.has(cleanPref)) {
      return res.status(400).json({ error: `Tên đăng nhập "${cleanPref}" đã tồn tại.` });
    }
  }
  const cfg = getClassConfig();
  const finalUsername = generateUniqueUsername(nextStt, existingUsers, username || '', {
    className: cfg.className,
    fullName: cleanName,
    dob: dobIso,
  });
  const initialPassword =
    password && String(password).length >= 4 ? String(password) : dobToDefaultPassword(dobIso);
  const nextRole = role === 'officer' ? 'officer' : 'student';
  const nextStatus = status === 'inactive' ? 'inactive' : 'active';

  const info = db
    .prepare(
      `INSERT INTO students (stt, full_name, dob, status, username, password_hash, password_is_default, role, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      nextStt,
      cleanName,
      dobIso,
      nextStatus,
      finalUsername,
      hashPassword(initialPassword),
      password ? 0 : 1,
      nextRole,
      new Date().toISOString()
    );

  const student = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(info.lastInsertRowid));
  res.status(201).json({
    student: toPublicUser(student),
    initialPassword,
  });
});

app.put('/api/students/:id', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy học sinh.' });

  const nextStt =
    req.body.stt !== undefined && Number.isFinite(Number(req.body.stt)) && Number(req.body.stt) > 0
      ? Number(req.body.stt)
      : existing.stt;
  const nextName =
    req.body.fullName !== undefined
      ? String(req.body.fullName || '').trim().replace(/\s+/g, ' ')
      : existing.full_name;
  if (!nextName) return res.status(400).json({ error: 'Họ tên không được để trống.' });

  let nextDob = existing.dob;
  if (req.body.dob !== undefined) {
    if (!req.body.dob) {
      nextDob = null;
    } else {
      const parsed = parseDobToIso(req.body.dob);
      if (!parsed) return res.status(400).json({ error: 'Ngày sinh không hợp lệ.' });
      nextDob = parsed;
    }
  }

  let nextUsername = existing.username;
  if (req.body.username !== undefined) {
    const clean = sanitizeUsername(req.body.username);
    if (!clean) return res.status(400).json({ error: 'Tên đăng nhập không hợp lệ.' });
    const clash = db
      .prepare('SELECT id FROM students WHERE lower(username) = ? AND id != ?')
      .get(clean, id);
    if (clash) return res.status(400).json({ error: `Tên đăng nhập "${clean}" đã được dùng.` });
    nextUsername = clean;
  }

  const nextStatus =
    req.body.status === 'inactive' || req.body.status === 'active'
      ? req.body.status
      : existing.status;

  const nextRole =
    req.body.role === 'officer' || req.body.role === 'student' ? req.body.role : existing.role;

  // Guard: keep at least one active officer
  if (
    existing.role === 'officer' &&
    existing.status === 'active' &&
    (nextRole !== 'officer' || nextStatus !== 'active')
  ) {
    const otherOfficers = db
      .prepare("SELECT COUNT(*) AS c FROM students WHERE role = 'officer' AND status = 'active' AND id != ?")
      .get(id).c;
    if (otherOfficers === 0) {
      return res.status(400).json({
        error: 'Lớp phải có ít nhất 1 Cán bộ Đoàn đang học.',
      });
    }
  }

  db.prepare(
    'UPDATE students SET stt = ?, full_name = ?, dob = ?, status = ?, username = ?, role = ? WHERE id = ?'
  ).run(nextStt, nextName, nextDob, nextStatus, nextUsername, nextRole, id);

  const updated = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
  res.json({ student: toPublicUser(updated) });
});

app.post('/api/students/:id/reset-password', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy học sinh.' });

  const customPw = req.body?.newPassword ? String(req.body.newPassword).trim() : '';
  if (customPw && customPw.length < 4) {
    return res.status(400).json({ error: 'Mật khẩu mới cần ít nhất 4 ký tự.' });
  }
  const resetTo = customPw || (existing.username === 'canbodoan' ? '123456' : dobToDefaultPassword(existing.dob));
  const newHash = hashPassword(resetTo);
  db.prepare('UPDATE students SET password_hash = ?, password_is_default = ? WHERE id = ?').run(
    newHash,
    customPw ? 0 : 1,
    id
  );

  // Keep officer logged in if resetting their own account
  if (id === req.user.id) {
    const updated = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
    const cfg = getClassConfig();
    res.cookie(SESSION_COOKIE, createSessionCookie(cfg.sessionSecret, updated), {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: SESSION_TTL_MS,
      path: '/',
    });
  }

  res.json({ ok: true, resetPassword: resetTo });
});

app.delete('/api/students/:id', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) {
    return res.status(400).json({ error: 'Không thể xóa tài khoản bạn đang đăng nhập.' });
  }
  const target = db.prepare('SELECT role, status FROM students WHERE id = ?').get(id);
  if (!target) return res.status(404).json({ error: 'Không tìm thấy học sinh.' });
  if (target.role === 'officer' && target.status === 'active') {
    const otherOfficers = db
      .prepare("SELECT COUNT(*) AS c FROM students WHERE role = 'officer' AND status = 'active' AND id != ?")
      .get(id).c;
    if (otherOfficers === 0) {
      return res.status(400).json({ error: 'Phải giữ lại ít nhất 1 Cán bộ Đoàn.' });
    }
  }

  const photos = db.prepare('SELECT rel_path FROM submission_photos WHERE student_id = ?').all(id);
  for (const p of photos) {
    try {
      removeFileIfExists(safeJoin(UPLOADS_DIR, p.rel_path));
    } catch {
      // ignore
    }
  }
  db.prepare('DELETE FROM students WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.get('/api/students/:id/profile', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  const student = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
  if (!student) return res.status(404).json({ error: 'Không tìm thấy học sinh.' });

  const history = getStudentHistory(id, true);
  const allNames = db.prepare('SELECT full_name FROM students').all();
  const dupSet = computeDuplicateNameSet(allNames);

  res.json({
    student: {
      ...toPublicUser(student),
      duplicate_name: dupSet.has(normalizeSearch(student.full_name)),
    },
    history,
  });
});

app.get('/api/students/template/excel', requireOfficer, async (_req, res) => {
  try {
    const buf = await buildSampleRosterExcel();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_danh_sach_lop.xlsx"');
    res.send(Buffer.from(buf));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Không tạo được file mẫu.' });
  }
});

app.get('/api/students/export/accounts', requireOfficer, async (_req, res) => {
  try {
    const cfg = getClassConfig();
    const students = db.prepare('SELECT * FROM students ORDER BY stt ASC, id ASC').all();
    const buf = await buildAccountsExcel({ className: cfg.className, students });
    const fileName = `Tai_khoan_${slugifyDash(cfg.className)}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(Buffer.from(buf));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Không xuất được danh sách tài khoản.' });
  }
});

app.post(
  '/api/students/import/preview',
  requireOfficer,
  excelUploadMemory.single('file'),
  (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Vui lòng chọn file Excel hoặc CSV.' });
    try {
      const students = parseRosterBuffer(req.file.buffer);
      if (!students.length) {
        return res.status(400).json({
          error: 'Không tìm thấy dòng học sinh nào. Hãy kiểm tra file có cột STT và Họ và tên.',
        });
      }
      res.json({ students, count: students.length });
    } catch (err) {
      res.status(400).json({ error: `Không đọc được file: ${err.message}` });
    }
  }
);

app.post('/api/students/export/credentials', requireOfficer, async (req, res) => {
  const { accounts, title } = req.body || {};
  if (!Array.isArray(accounts) || !accounts.length) {
    return res.status(400).json({ error: 'Không có dữ liệu tài khoản để xuất.' });
  }
  try {
    const cfg = getClassConfig();
    const buf = await buildCredentialsExcel({
      className: cfg.className,
      accounts,
      titleText: typeof title === 'string' && title.trim() ? title.trim() : undefined,
    });
    const fileName = `Tai_khoan_mat_khau_${slugifyDash(cfg.className)}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(Buffer.from(buf));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Không xuất được file Excel mật khẩu.' });
  }
});

app.post('/api/students/bulk-passwords', requireOfficer, (req, res) => {
  const { scope = 'students', passwordMode = 'random', customPassword = '', regenerateUsernames = false } = req.body || {};

  if (!['random', 'custom', 'dob'].includes(passwordMode)) {
    return res.status(400).json({ error: 'Chế độ tạo mật khẩu không hợp lệ.' });
  }
  const cleanCustom = String(customPassword || '');
  if (passwordMode === 'custom' && cleanCustom.length < 4) {
    return res.status(400).json({ error: 'Mật khẩu hàng loạt cần ít nhất 4 ký tự.' });
  }

  let whereSql = 'id != ?';
  if (scope === 'students') {
    whereSql = "role = 'student' AND status = 'active' AND id != ?";
  } else if (scope === 'default_only') {
    whereSql = 'password_is_default = 1 AND id != ?';
  } else {
    whereSql = "status = 'active' AND id != ?";
  }

  const targets = db
    .prepare(`SELECT * FROM students WHERE ${whereSql} ORDER BY stt ASC, id ASC`)
    .all(req.user.id);

  if (!targets.length) {
    return res.status(400).json({ error: 'Không có tài khoản nào phù hợp với phạm vi đã chọn.' });
  }

  const cfg = getClassConfig();
  const usedUsernames = new Set();
  if (regenerateUsernames) {
    const targetIds = new Set(targets.map((t) => t.id));
    for (const r of db.prepare('SELECT id, username FROM students WHERE username IS NOT NULL').all()) {
      if (!targetIds.has(r.id)) usedUsernames.add(r.username.toLowerCase());
    }
  }

  const credentials = [];
  db.exec('BEGIN TRANSACTION;');
  try {
    const updateStmt = db.prepare(
      'UPDATE students SET username = ?, password_hash = ?, password_is_default = ? WHERE id = ?'
    );
    for (const st of targets) {
      const nextUsername = regenerateUsernames
        ? generateUniqueUsername(st.stt, usedUsernames, '', {
            className: cfg.className,
            fullName: st.full_name,
            dob: st.dob,
          })
        : st.username;

      let plainPw;
      if (passwordMode === 'random') {
        plainPw = generateRandomPassword(8);
      } else if (passwordMode === 'custom') {
        plainPw = cleanCustom;
      } else {
        plainPw = dobToDefaultPassword(st.dob);
      }

      const isDefaultFlag = passwordMode === 'custom' ? 0 : 1;
      updateStmt.run(nextUsername, hashPassword(plainPw), isDefaultFlag, st.id);
      credentials.push({
        id: st.id,
        stt: st.stt,
        full_name: st.full_name,
        dob: st.dob || null,
        role: st.role,
        username: nextUsername,
        password: plainPw,
      });
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    return res.status(500).json({ error: `Lỗi cập nhật mật khẩu hàng loạt: ${err.message}` });
  }

  res.json({ ok: true, count: credentials.length, credentials });
});

app.post('/api/students/import/confirm', requireOfficer, (req, res) => {
  const { students, mode, passwordMode = 'random', customPassword = '' } = req.body || {};
  if (!Array.isArray(students) || !students.length) {
    return res.status(400).json({ error: 'Danh sách nhập trống.' });
  }
  if (!['random', 'custom', 'dob'].includes(passwordMode)) {
    return res.status(400).json({ error: 'Chế độ mật khẩu không hợp lệ.' });
  }
  const cleanCustom = String(customPassword || '');
  if (passwordMode === 'custom' && cleanCustom.length < 4) {
    return res.status(400).json({ error: 'Mật khẩu hàng loạt cần ít nhất 4 ký tự.' });
  }

  const cfg = getClassConfig();
  const now = new Date().toISOString();
  const credentials = [];

  db.exec('BEGIN TRANSACTION;');
  try {
    const usedUsernames = new Set();

    if (mode === 'replace') {
      const allPhotos = db
        .prepare('SELECT rel_path FROM submission_photos WHERE student_id != ?')
        .all(req.user.id);
      for (const p of allPhotos) {
        try {
          removeFileIfExists(safeJoin(UPLOADS_DIR, p.rel_path));
        } catch {
          // ignore
        }
      }
      db.prepare('DELETE FROM students WHERE id != ?').run(req.user.id);
      usedUsernames.add(String(req.user.username).toLowerCase());
    } else {
      for (const r of db.prepare('SELECT username FROM students WHERE username IS NOT NULL').all()) {
        usedUsernames.add(r.username.toLowerCase());
      }
    }

    const insert = db.prepare(
      `INSERT INTO students (stt, full_name, dob, status, username, password_hash, password_is_default, role, created_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?)`
    );
    let maxStt =
      mode === 'replace'
        ? 0
        : db.prepare('SELECT COALESCE(MAX(stt), 0) AS m FROM students').get().m;

    let added = 0;
    for (const item of students) {
      const name = String(item.fullName || item.full_name || '').trim().replace(/\s+/g, ' ');
      if (!name) continue;

      const parsedStt = Number.parseInt(item.stt, 10);
      let stt;
      if (mode === 'replace') {
        maxStt++;
        stt = Number.isFinite(parsedStt) && parsedStt > 0 ? parsedStt : maxStt;
      } else {
        maxStt++;
        stt = maxStt;
      }

      const dobIso = item.dob ? parseDobToIso(item.dob) : null;
      const role = item.role === 'officer' ? 'officer' : 'student';
      const username = generateUniqueUsername(stt, usedUsernames, item.username || '', {
        className: cfg.className,
        fullName: name,
        dob: dobIso,
      });

      let plainPw;
      if (passwordMode === 'random') {
        plainPw = generateRandomPassword(8);
      } else if (passwordMode === 'custom') {
        plainPw = cleanCustom;
      } else {
        plainPw = dobToDefaultPassword(dobIso);
      }
      const isDefaultFlag = passwordMode === 'custom' ? 0 : 1;

      const info = insert.run(
        stt,
        name,
        dobIso,
        username,
        hashPassword(plainPw),
        isDefaultFlag,
        role,
        now
      );
      credentials.push({
        id: Number(info.lastInsertRowid),
        stt,
        full_name: name,
        dob: dobIso,
        role,
        username,
        password: plainPw,
      });
      added++;
    }
    db.exec('COMMIT;');
    res.json({ ok: true, added, credentials });
  } catch (err) {
    db.exec('ROLLBACK;');
    res.status(500).json({ error: `Lỗi nhập danh sách: ${err.message}` });
  }
});

// ---------- WEEKS (OFFICER ONLY) ----------

app.get('/api/weeks', requireOfficer, (_req, res) => {
  const weeks = db.prepare('SELECT * FROM weeks ORDER BY id DESC').all();
  const activeCount = db
    .prepare("SELECT COUNT(*) AS c FROM students WHERE status = 'active'")
    .get().c;
  const enriched = weeks.map((w) => {
    const submittedCount = db
      .prepare(
        `SELECT COUNT(*) AS c FROM submissions sub
         JOIN students s ON s.id = sub.student_id
         WHERE sub.week_id = ? AND s.status = 'active'`
      )
      .get(w.id).c;
    return {
      ...w,
      is_open: Boolean(w.is_open),
      is_expired: isDeadlinePassed(w.deadline),
      activeTotal: activeCount,
      submittedCount,
      missingCount: Math.max(0, activeCount - submittedCount),
      percent: activeCount > 0 ? Math.round((submittedCount / activeCount) * 100) : 0,
    };
  });
  res.json({ weeks: enriched });
});

app.post('/api/weeks', requireOfficer, (req, res) => {
  const { title, deadline, note } = req.body || {};
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) return res.status(400).json({ error: 'Vui lòng nhập tên đợt nộp.' });

  let token = generateToken();
  while (db.prepare('SELECT id FROM weeks WHERE token = ?').get(token)) {
    token = generateToken();
  }

  const deadlineVal = deadline ? new Date(deadline).toISOString() : null;
  if (deadline && Number.isNaN(new Date(deadline).getTime())) {
    return res.status(400).json({ error: 'Hạn nộp không hợp lệ.' });
  }

  const info = db
    .prepare(
      'INSERT INTO weeks (title, deadline, note, is_open, token, created_at) VALUES (?, ?, ?, 1, ?, ?)'
    )
    .run(cleanTitle, deadlineVal, String(note || '').trim(), token, new Date().toISOString());

  const week = db.prepare('SELECT * FROM weeks WHERE id = ?').get(Number(info.lastInsertRowid));
  res.status(201).json({ week: { ...week, is_open: Boolean(week.is_open) } });
});

app.put('/api/weeks/:id', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM weeks WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy đợt nộp.' });

  const nextTitle = req.body.title !== undefined ? String(req.body.title).trim() : existing.title;
  if (!nextTitle) return res.status(400).json({ error: 'Tên đợt nộp không được để trống.' });
  const nextNote = req.body.note !== undefined ? String(req.body.note).trim() : existing.note;
  const nextIsOpen =
    req.body.is_open !== undefined ? (req.body.is_open ? 1 : 0) : existing.is_open;
  let nextDeadline = existing.deadline;
  if (req.body.deadline !== undefined) {
    if (!req.body.deadline) {
      nextDeadline = null;
    } else {
      const parsed = new Date(req.body.deadline);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ error: 'Hạn nộp không hợp lệ.' });
      }
      nextDeadline = parsed.toISOString();
    }
  }

  db.prepare('UPDATE weeks SET title = ?, deadline = ?, note = ?, is_open = ? WHERE id = ?').run(
    nextTitle,
    nextDeadline,
    nextNote,
    nextIsOpen,
    id
  );
  const updated = db.prepare('SELECT * FROM weeks WHERE id = ?').get(id);
  res.json({ week: { ...updated, is_open: Boolean(updated.is_open) } });
});

app.post('/api/weeks/:id/regenerate-token', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id FROM weeks WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy đợt nộp.' });

  let token = generateToken();
  while (db.prepare('SELECT id FROM weeks WHERE token = ?').get(token)) {
    token = generateToken();
  }
  db.prepare('UPDATE weeks SET token = ? WHERE id = ?').run(token, id);
  res.json({ ok: true, token });
});

app.delete('/api/weeks/:id', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  const weekRow = db.prepare('SELECT sample_photo_path FROM weeks WHERE id = ?').get(id);
  if (weekRow?.sample_photo_path) {
    try {
      removeFileIfExists(safeJoin(UPLOADS_DIR, weekRow.sample_photo_path));
    } catch {
      // ignore
    }
  }
  const photos = db.prepare('SELECT rel_path FROM submission_photos WHERE week_id = ?').all(id);
  for (const p of photos) {
    try {
      removeFileIfExists(safeJoin(UPLOADS_DIR, p.rel_path));
    } catch {
      // ignore
    }
  }
  const info = db.prepare('DELETE FROM weeks WHERE id = ?').run(id);
  if (!info.changes) return res.status(404).json({ error: 'Không tìm thấy đợt nộp.' });
  res.json({ ok: true });
});

app.post(
  '/api/weeks/:id/sample-photo',
  requireOfficer,
  imageUploadMemory.single('photo'),
  (req, res) => {
    const id = Number(req.params.id);
    const week = db.prepare('SELECT * FROM weeks WHERE id = ?').get(id);
    if (!week) return res.status(404).json({ error: 'Không tìm thấy đợt nộp.' });
    if (!req.file) return res.status(400).json({ error: 'Vui lòng chọn ảnh mẫu.' });

    if (week.sample_photo_path) {
      try {
        removeFileIfExists(safeJoin(UPLOADS_DIR, week.sample_photo_path));
      } catch {
        // ignore
      }
    }

    const saved = savePhotoBufferToDisk({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      targetDir: SAMPLES_DIR,
    });

    db.prepare('UPDATE weeks SET sample_photo_path = ? WHERE id = ?').run(saved.relPath, id);
    res.json({
      ok: true,
      sample_photo_url: getSamplePhotoUrl({ token: week.token, sample_photo_path: saved.relPath }),
    });
  }
);

app.delete('/api/weeks/:id/sample-photo', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  const week = db.prepare('SELECT * FROM weeks WHERE id = ?').get(id);
  if (!week) return res.status(404).json({ error: 'Không tìm thấy đợt nộp.' });
  if (week.sample_photo_path) {
    try {
      removeFileIfExists(safeJoin(UPLOADS_DIR, week.sample_photo_path));
    } catch {
      // ignore
    }
  }
  db.prepare('UPDATE weeks SET sample_photo_path = NULL WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.get('/api/weeks/:id/board', requireOfficer, async (req, res) => {
  const id = Number(req.params.id);
  const data = getWeekBoardData(id);
  if (!data) return res.status(404).json({ error: 'Không tìm thấy đợt nộp.' });

  const cfg = getClassConfig();
  const baseUrl = getBaseUrl(req);
  const publicUrl = `${baseUrl}/nop/${data.week.token}`;
  let qrDataUrl = '';
  try {
    qrDataUrl = await QRCode.toDataURL(publicUrl, {
      width: 360,
      margin: 2,
      color: { dark: '#003B78', light: '#FFFFFF' },
    });
  } catch {
    qrDataUrl = '';
  }

  res.json({
    ...data,
    className: cfg.className,
    publicUrl,
    qrDataUrl,
  });
});

// Officer manual upload / replace for a student in a week
app.post(
  '/api/weeks/:weekId/students/:studentId/submission',
  requireOfficer,
  imageUploadMemory.array('photos', 10),
  (req, res) => {
    const weekId = Number(req.params.weekId);
    const studentId = Number(req.params.studentId);
    const week = db.prepare('SELECT * FROM weeks WHERE id = ?').get(weekId);
    if (!week) return res.status(404).json({ error: 'Không tìm thấy đợt nộp.' });
    const student = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
    if (!student) return res.status(404).json({ error: 'Không tìm thấy học sinh.' });
    if (!req.files || !req.files.length) {
      return res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 ảnh.' });
    }

    const mode = req.body.mode === 'append' ? 'append' : 'replace';
    const note = req.body.note !== undefined ? req.body.note : undefined;
    const submissionId = upsertSubmissionWithBuffers({
      week,
      student,
      files: req.files,
      source: 'officer',
      note,
      mode,
    });
    res.json({ ok: true, submissionId });
  }
);

app.put('/api/submissions/:id', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM submissions WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy bài nộp.' });

  const note = req.body.note !== undefined ? String(req.body.note).trim() : existing.note;
  db.prepare('UPDATE submissions SET note = ?, updated_at = ? WHERE id = ?').run(
    note,
    new Date().toISOString(),
    id
  );
  res.json({ ok: true, note });
});

app.delete('/api/submissions/:id', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM submissions WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy bài nộp.' });
  deleteSubmissionPhotoFiles(id);
  db.prepare('DELETE FROM submissions WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.delete('/api/submission-photos/:photoId', requireOfficer, (req, res) => {
  const photoId = Number(req.params.photoId);
  const photo = db.prepare('SELECT * FROM submission_photos WHERE id = ?').get(photoId);
  if (!photo) return res.status(404).json({ error: 'Không tìm thấy ảnh.' });
  try {
    removeFileIfExists(safeJoin(UPLOADS_DIR, photo.rel_path));
  } catch {
    // ignore
  }
  db.prepare('DELETE FROM submission_photos WHERE id = ?').run(photoId);
  const remaining = db
    .prepare('SELECT COUNT(*) AS c FROM submission_photos WHERE submission_id = ?')
    .get(photo.submission_id).c;
  if (remaining === 0) {
    db.prepare('DELETE FROM submissions WHERE id = ?').run(photo.submission_id);
  }
  res.json({ ok: true, submissionDeleted: remaining === 0 });
});

// ---------- ANNOUNCEMENTS, OFFICERS & STUDENT REQUESTS ----------

app.get('/api/officers', requireAuth, (_req, res) => {
  const officers = db
    .prepare(
      "SELECT id, stt, full_name, role, contact FROM students WHERE role = 'officer' AND status = 'active' ORDER BY stt ASC, id ASC"
    )
    .all();
  res.json({ officers });
});

app.get('/api/announcements', requireAuth, (_req, res) => {
  const items = db
    .prepare(
      `SELECT a.id, a.title, a.content, a.is_pinned, a.created_at,
              s.full_name AS author_name
       FROM announcements a
       LEFT JOIN students s ON s.id = a.author_id
       ORDER BY a.is_pinned DESC, a.id DESC`
    )
    .all()
    .map((r) => ({ ...r, is_pinned: Boolean(r.is_pinned) }));
  res.json({ items });
});

app.post('/api/announcements', requireOfficer, (req, res) => {
  const title = String(req.body?.title || '').trim();
  const content = String(req.body?.content || '').trim();
  const isPinned = req.body?.is_pinned ? 1 : 0;
  if (!title || !content) {
    return res.status(400).json({ error: 'Vui lòng nhập tiêu đề và nội dung thông báo.' });
  }
  const info = db
    .prepare(
      'INSERT INTO announcements (title, content, is_pinned, author_id, created_at) VALUES (?, ?, ?, ?, ?)'
    )
    .run(title.slice(0, 140), content.slice(0, 1000), isPinned, req.user.id, new Date().toISOString());
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});

app.put('/api/announcements/:id', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy thông báo.' });

  const nextTitle = req.body.title !== undefined ? String(req.body.title).trim() : existing.title;
  const nextContent = req.body.content !== undefined ? String(req.body.content).trim() : existing.content;
  const nextPinned = req.body.is_pinned !== undefined ? (req.body.is_pinned ? 1 : 0) : existing.is_pinned;
  if (!nextTitle || !nextContent) {
    return res.status(400).json({ error: 'Tiêu đề và nội dung không được để trống.' });
  }
  db.prepare('UPDATE announcements SET title = ?, content = ?, is_pinned = ? WHERE id = ?').run(
    nextTitle.slice(0, 140),
    nextContent.slice(0, 1000),
    nextPinned,
    id
  );
  res.json({ ok: true });
});

app.delete('/api/announcements/:id', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.get('/api/me/requests', requireAuth, (req, res) => {
  const items = db
    .prepare(
      `SELECT r.*, w.title AS week_title
       FROM student_requests r
       LEFT JOIN weeks w ON w.id = r.week_id
       WHERE r.student_id = ?
       ORDER BY r.id DESC`
    )
    .all(req.user.id);
  res.json({ items });
});

app.post('/api/me/requests', requireAuth, (req, res) => {
  const type = ['extension', 'info_fix', 'other'].includes(req.body?.type) ? req.body.type : 'other';
  const message = String(req.body?.message || '').trim().slice(0, 600);
  const weekId = req.body?.weekId ? Number(req.body.weekId) : null;
  if (!message) {
    return res.status(400).json({ error: 'Vui lòng nhập nội dung lý do / yêu cầu.' });
  }
  if (weekId && !db.prepare('SELECT id FROM weeks WHERE id = ?').get(weekId)) {
    return res.status(400).json({ error: 'Đợt nộp không hợp lệ.' });
  }
  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO student_requests (student_id, week_id, type, message, status, officer_reply, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'pending', '', ?, ?)`
    )
    .run(req.user.id, weekId, type, message, now, now);
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});

app.delete('/api/me/requests/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const info = db
    .prepare("DELETE FROM student_requests WHERE id = ? AND student_id = ? AND status = 'pending'")
    .run(id, req.user.id);
  if (!info.changes) return res.status(404).json({ error: 'Không thể xóa yêu cầu đã được xử lý.' });
  res.json({ ok: true });
});

app.get('/api/requests', requireOfficer, (_req, res) => {
  const items = db
    .prepare(
      `SELECT r.*, s.stt, s.full_name, s.dob, s.username, w.title AS week_title
       FROM student_requests r
       JOIN students s ON s.id = r.student_id
       LEFT JOIN weeks w ON w.id = r.week_id
       ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.id DESC`
    )
    .all();
  const pendingCount = items.filter((r) => r.status === 'pending').length;
  res.json({ items, pendingCount });
});

app.put('/api/requests/:id', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM student_requests WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy yêu cầu.' });
  const nextStatus = ['pending', 'resolved', 'rejected'].includes(req.body?.status)
    ? req.body.status
    : existing.status;
  const nextReply =
    req.body?.officer_reply !== undefined
      ? String(req.body.officer_reply).trim().slice(0, 500)
      : existing.officer_reply;
  db.prepare(
    'UPDATE student_requests SET status = ?, officer_reply = ?, updated_at = ? WHERE id = ?'
  ).run(nextStatus, nextReply, new Date().toISOString(), id);
  res.json({ ok: true });
});

// ---------- SUMMARY STATISTICS (OFFICER ONLY) ----------

app.get('/api/stats/summary', requireOfficer, (_req, res) => {
  const cfg = getClassConfig();
  res.json({
    className: cfg.className,
    ...getSummaryStats(),
  });
});

app.get('/api/stats/export/excel', requireOfficer, async (_req, res) => {
  const cfg = getClassConfig();
  const data = getSummaryStats();
  try {
    const buffer = await buildSummaryExcelReport({
      className: cfg.className,
      weeks: data.weeks,
      rows: data.rows,
      overall: data.overall,
    });
    const fileName = `Tong_hop_${slugifyDash(cfg.className)}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(Buffer.from(buffer));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Không thể xuất file Excel tổng hợp.' });
  }
});

// ---------- EXPORTS (OFFICER ONLY) ----------

app.get('/api/weeks/:id/export/excel', requireOfficer, async (req, res) => {
  const id = Number(req.params.id);
  const data = getWeekBoardData(id);
  if (!data) return res.status(404).json({ error: 'Không tìm thấy đợt nộp.' });
  const cfg = getClassConfig();

  try {
    const buffer = await buildExcelReport({
      className: cfg.className,
      week: data.week,
      rosterRows: data.rows,
      stats: data.stats,
    });
    const fileName = `Bao_cao_${slugifyDash(cfg.className)}_${slugifyDash(data.week.title)}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(Buffer.from(buffer));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Không thể xuất file Excel.' });
  }
});

app.get('/api/weeks/:id/export/zip', requireOfficer, (req, res) => {
  const id = Number(req.params.id);
  const data = getWeekBoardData(id);
  if (!data) return res.status(404).json({ error: 'Không tìm thấy đợt nộp.' });
  const cfg = getClassConfig();

  const submittedEntries = data.rows
    .filter((r) => r.student_status === 'active' && r.submission && r.submission.photos.length > 0)
    .map((r) => ({
      stt: r.stt,
      full_name: r.full_name,
      photos: r.submission.photos,
    }));

  streamPhotoZip(res, {
    className: cfg.className,
    week: data.week,
    uploadsDir: UPLOADS_DIR,
    entries: submittedEntries,
  });
});

// Error handler
app.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File quá lớn (tối đa 15MB mỗi ảnh).' });
    }
    return res.status(400).json({ error: `Lỗi tải file: ${err.message}` });
  }
  if (err) {
    console.error('Server error:', err);
    return res.status(400).json({ error: err.message || 'Có lỗi xảy ra.' });
  }
  next();
});

// Static SPA serving
const distDir = path.resolve(__dirname, '..', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`\n  Trạm Minh Chứng (TMC) — YouthProof đang chạy tại: http://localhost:${PORT}`);
  console.log(`  Tài khoản Cán bộ Đoàn mặc định: canbodoan / 123456\n`);
});

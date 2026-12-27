const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const path = require('node:path');
const {
  ensureDir,
  generateToken,
  dobToDefaultPassword,
  generateUniqueUsername,
} = require('./utils');
const { hashPassword } = require('./auth');

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const SAMPLES_DIR = path.join(UPLOADS_DIR, 'samples');
const DB_PATH = path.join(DATA_DIR, 'doan.sqlite');

ensureDir(DATA_DIR);
ensureDir(UPLOADS_DIR);
ensureDir(SAMPLES_DIR);

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function getTableColumns(tableName) {
  return db
    .prepare(`PRAGMA table_info(${tableName})`)
    .all()
    .map((c) => c.name);
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stt INTEGER NOT NULL,
      full_name TEXT NOT NULL,
      dob TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      username TEXT UNIQUE,
      password_hash TEXT NOT NULL DEFAULT '',
      password_is_default INTEGER NOT NULL DEFAULT 1,
      role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('officer', 'student')),
      contact TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      author_id INTEGER,
      created_at TEXT NOT NULL,
      FOREIGN KEY (author_id) REFERENCES students(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS student_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      week_id INTEGER,
      type TEXT NOT NULL DEFAULT 'other' CHECK (type IN ('extension', 'info_fix', 'other')),
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'rejected')),
      officer_reply TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (week_id) REFERENCES weeks(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS weeks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      deadline TEXT,
      note TEXT NOT NULL DEFAULT '',
      sample_photo_path TEXT,
      is_open INTEGER NOT NULL DEFAULT 1,
      token TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      week_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      submitted_at TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'student',
      note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE (week_id, student_id),
      FOREIGN KEY (week_id) REFERENCES weeks(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS submission_photos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      submission_id INTEGER NOT NULL,
      week_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      rel_path TEXT NOT NULL,
      original_name TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      sha256 TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE CASCADE,
      FOREIGN KEY (week_id) REFERENCES weeks(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    );

    DROP TABLE IF EXISTS zalo_queue_items;

    CREATE INDEX IF NOT EXISTS idx_submissions_week ON submissions(week_id);
    CREATE INDEX IF NOT EXISTS idx_submissions_student ON submissions(student_id);
    CREATE INDEX IF NOT EXISTS idx_photos_submission ON submission_photos(submission_id);
    CREATE INDEX IF NOT EXISTS idx_students_stt ON students(stt);
  `);

  // Idempotent migration for existing older DBs
  const weekCols = getTableColumns('weeks');
  if (!weekCols.includes('sample_photo_path')) {
    db.exec('ALTER TABLE weeks ADD COLUMN sample_photo_path TEXT;');
  }
  const photoCols = getTableColumns('submission_photos');
  if (!photoCols.includes('sha256')) {
    db.exec('ALTER TABLE submission_photos ADD COLUMN sha256 TEXT;');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_photos_sha256 ON submission_photos(week_id, sha256);');

  // Backfill SHA-256 hashes for any existing photos missing them
  const fs = require('node:fs');
  const unhashed = db.prepare("SELECT id, rel_path FROM submission_photos WHERE sha256 IS NULL OR sha256 = ''").all();
  for (const p of unhashed) {
    try {
      const abs = path.resolve(UPLOADS_DIR, p.rel_path);
      if (abs.startsWith(path.resolve(UPLOADS_DIR) + path.sep) && fs.existsSync(abs)) {
        const hash = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
        db.prepare('UPDATE submission_photos SET sha256 = ? WHERE id = ?').run(hash, p.id);
      }
    } catch {
      // ignore unreadable legacy file
    }
  }

  const cols = getTableColumns('students');
  if (!cols.includes('dob')) {
    db.exec('ALTER TABLE students ADD COLUMN dob TEXT;');
  }
  if (!cols.includes('username')) {
    db.exec('ALTER TABLE students ADD COLUMN username TEXT;');
  }
  if (!cols.includes('password_hash')) {
    db.exec("ALTER TABLE students ADD COLUMN password_hash TEXT NOT NULL DEFAULT '';");
  }
  if (!cols.includes('password_is_default')) {
    db.exec('ALTER TABLE students ADD COLUMN password_is_default INTEGER NOT NULL DEFAULT 1;');
  }
  if (!cols.includes('role')) {
    db.exec("ALTER TABLE students ADD COLUMN role TEXT NOT NULL DEFAULT 'student';");
  }
  if (!cols.includes('contact')) {
    db.exec("ALTER TABLE students ADD COLUMN contact TEXT NOT NULL DEFAULT '';");
  }

  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_students_username ON students(username);');

  // Ensure every existing student row has a username & password_hash
  const rows = db.prepare('SELECT id, stt, dob, username, password_hash, role FROM students ORDER BY stt ASC, id ASC').all();
  const used = new Set(rows.map((r) => r.username).filter(Boolean));
  let hasOfficer = rows.some((r) => r.role === 'officer');

  for (const r of rows) {
    let changed = false;
    let nextUsername = r.username;
    let nextHash = r.password_hash;
    let nextRole = r.role || 'student';

    if (!nextUsername) {
      nextUsername = generateUniqueUsername(r.stt, used, !hasOfficer ? 'canbodoan' : '');
      changed = true;
    }
    if (!nextHash) {
      const defPw = !hasOfficer ? '123456' : dobToDefaultPassword(r.dob);
      nextHash = hashPassword(defPw);
      changed = true;
    }
    if (!hasOfficer) {
      nextRole = 'officer';
      hasOfficer = true;
      changed = true;
    }
    if (changed) {
      db.prepare('UPDATE students SET username = ?, password_hash = ?, role = ? WHERE id = ?').run(
        nextUsername,
        nextHash,
        nextRole,
        r.id
      );
    }
  }
}

function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, String(value));
}

function getClassConfig() {
  return {
    className: getSetting('class_name', '11A1'),
    sessionSecret: getSetting('session_secret', ''),
  };
}

function seedDefaultsIfEmpty() {
  if (!getSetting('session_secret')) {
    setSetting('session_secret', crypto.randomBytes(32).toString('hex'));
  }
  if (!getSetting('class_name')) {
    setSetting('class_name', '11A1');
  }

  const seeded = getSetting('v2_demo_seeded', '0');
  const studentCount = db.prepare('SELECT COUNT(*) AS c FROM students').get().c;
  const weekCount = db.prepare('SELECT COUNT(*) AS c FROM weeks').get().c;

  if (seeded === '0' && studentCount === 0 && weekCount === 0) {
    const now = new Date().toISOString();
    // Includes 2 students sharing the exact same full name "Lê Thu Cúc" with different DOBs
    const sampleStudents = [
      [1, 'Nguyễn Minh Anh', '2009-03-12', 'active', 'canbodoan', '123456', 'officer'],
      [2, 'Trần Gia Bảo', '2009-07-24', 'active', 'hs02', '24072009', 'student'],
      [3, 'Lê Thu Cúc', '2009-05-14', 'active', 'hs03', '14052009', 'student'],
      [4, 'Lê Thu Cúc', '2009-11-22', 'active', 'hs04', '22112009', 'student'],
      [5, 'Phạm Hoàng Dũng', '2009-01-08', 'active', 'hs05', '08012009', 'student'],
      [6, 'Vũ Ngọc Hà', '2009-09-19', 'active', 'hs06', '19092009', 'student'],
      [7, 'Đỗ Đức Huy', '2009-04-03', 'active', 'hs07', '03042009', 'student'],
      [8, 'Hoàng Nam Khánh', '2009-08-30', 'inactive', 'hs08', '30082009', 'student'],
      [9, 'Bùi Khánh Linh', '2009-06-15', 'active', 'hs09', '15062009', 'student'],
      [10, 'Ngô Thảo My', '2009-10-02', 'active', 'hs10', '02102009', 'student'],
      [11, 'Đặng Tuấn Kiệt', '2009-12-28', 'active', 'hs11', '28122009', 'student'],
      [12, 'Nguyễn Phương Nhi', '2009-02-17', 'active', 'hs12', '17022009', 'student'],
    ];

    const insertStudent = db.prepare(
      `INSERT INTO students (stt, full_name, dob, status, username, password_hash, password_is_default, role, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
    );
    for (const [stt, name, dob, status, username, plainPw, role] of sampleStudents) {
      insertStudent.run(stt, name, dob, status, username, hashPassword(plainPw), role, now);
    }

    const nextSunday = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
    nextSunday.setHours(21, 0, 0, 0);
    db.prepare(
      'INSERT INTO weeks (title, deadline, note, is_open, token, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      'Tuần 12 — App Thanh niên',
      nextSunday.toISOString(),
      'Chụp màn hình phần Hồ sơ đã hiện dấu tích hoàn thành bài học Tuần 12.',
      1,
      generateToken(),
      now
    );

    setSetting('v2_demo_seeded', '1');
  }

  // Seed 1 helpful sample announcement and officer contact once on fresh setup
  if (getSetting('v4_branch_seeded', '0') === '0') {
    const annCount = db.prepare('SELECT COUNT(*) AS c FROM announcements').get().c;
    const firstOfficer = db.prepare("SELECT id, contact FROM students WHERE role = 'officer' ORDER BY stt ASC LIMIT 1").get();
    if (firstOfficer && !firstOfficer.contact) {
      db.prepare('UPDATE students SET contact = ? WHERE id = ?').run('Bí thư Chi đoàn — nhắn trực tiếp trên nhóm Zalo lớp', firstOfficer.id);
    }
    if (annCount === 0) {
      db.prepare(
        'INSERT INTO announcements (title, content, is_pinned, author_id, created_at) VALUES (?, ?, 1, ?, ?)'
      ).run(
        'Lưu ý chụp ảnh minh chứng App Thanh niên',
        'Khi nộp bài, mọi người chụp rõ phần họ tên và dấu hoàn thành bài học theo đúng ảnh mẫu của tuần. Nếu quên mật khẩu hoặc sai ngày sinh, gửi yêu cầu ở mục Chi đoàn để Cán bộ Đoàn hỗ trợ.',
        firstOfficer ? firstOfficer.id : null,
        new Date().toISOString()
      );
    }
    setSetting('v4_branch_seeded', '1');
  }
}

initSchema();
seedDefaultsIfEmpty();

module.exports = {
  db,
  DATA_DIR,
  UPLOADS_DIR,
  SAMPLES_DIR,
  DB_PATH,
  getSetting,
  setSetting,
  getClassConfig,
};

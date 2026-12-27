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

CREATE INDEX IF NOT EXISTS idx_submissions_week ON submissions(week_id);
CREATE INDEX IF NOT EXISTS idx_submissions_student ON submissions(student_id);
CREATE INDEX IF NOT EXISTS idx_photos_submission ON submission_photos(submission_id);
CREATE INDEX IF NOT EXISTS idx_photos_sha256 ON submission_photos(week_id, sha256);
CREATE INDEX IF NOT EXISTS idx_students_stt ON students(stt);
CREATE UNIQUE INDEX IF NOT EXISTS idx_students_username ON students(username);

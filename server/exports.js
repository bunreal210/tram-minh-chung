const ExcelJS = require('exceljs');
const XLSX = require('xlsx');
const archiver = require('archiver');
const fs = require('node:fs');
const path = require('node:path');
const {
  formatStudentFileBase,
  formatVnDateTime,
  formatDobVn,
  parseDobToIso,
  dobToDefaultPassword,
  parseSourceLabel,
  parseRoleLabel,
  slugifyDash,
  stripAccents,
  safeJoin,
} = require('./utils');

async function buildExcelReport({ className, week, rosterRows, stats }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Trạm Minh Chứng (TMC)';
  wb.created = new Date();

  const ws = wb.addWorksheet('Báo cáo nộp bài', {
    views: [{ state: 'frozen', ySplit: 5 }],
  });

  ws.columns = [
    { key: 'stt', width: 8 },
    { key: 'full_name', width: 28 },
    { key: 'dob', width: 15 },
    { key: 'status', width: 14 },
    { key: 'submitted_at', width: 20 },
    { key: 'source', width: 20 },
    { key: 'note', width: 28 },
  ];

  // Row 1: Title banner
  ws.mergeCells('A1:G1');
  const titleCell = ws.getCell('A1');
  titleCell.value = 'BÁO CÁO NỘP BÀI THANH NIÊN';
  titleCell.font = { name: 'Arial', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0052A5' } };
  ws.getRow(1).height = 30;

  // Row 2: Class & Week metadata
  ws.mergeCells('A2:B2');
  ws.getCell('A2').value = `Lớp: ${className}`;
  ws.getCell('A2').font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FF0F1B2D' } };
  ws.mergeCells('C2:E2');
  ws.getCell('C2').value = `Đợt nộp: ${week.title}`;
  ws.getCell('C2').font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FF0F1B2D' } };
  ws.mergeCells('F2:G2');
  ws.getCell('F2').value = week.deadline ? `Hạn nộp: ${formatVnDateTime(week.deadline)}` : 'Hạn nộp: Chưa đặt';
  ws.getCell('F2').font = { name: 'Arial', size: 11, color: { argb: 'FF475569' } };
  ws.getRow(2).height = 22;

  // Row 3: Summary KPI strip
  const summaryValues = [
    ['A3', `Sĩ số: ${stats.activeTotal}`],
    ['B3', `Đã nộp: ${stats.submittedCount} học sinh`],
    ['C3', `Chưa nộp: ${stats.missingCount}`],
    ['D3', `Tỷ lệ: ${stats.percent}%`],
    ['E3', `Nghỉ học: ${stats.inactiveCount}`],
    ['F3', `Xuất lúc:`],
    ['G3', formatVnDateTime(new Date().toISOString())],
  ];
  for (const [ref, text] of summaryValues) {
    const cell = ws.getCell(ref);
    cell.value = text;
    cell.font = {
      name: 'Arial',
      size: 10,
      bold: ref === 'D3',
      color: { argb: ref === 'D3' ? 'FF0052A5' : 'FF334155' },
    };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F7FB' } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: ref === 'A3' || ref === 'B3' ? 'left' : ref === 'F3' ? 'right' : 'center',
    };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFDCE3EE' } },
      bottom: { style: 'thin', color: { argb: 'FFDCE3EE' } },
    };
  }
  ws.getRow(3).height = 22;
  ws.getRow(4).height = 8;

  // Row 5: Table headers
  const headers = ['STT', 'Họ và tên', 'Ngày sinh', 'Trạng thái', 'Giờ nộp', 'Nguồn', 'Ghi chú'];
  const headerRow = ws.getRow(5);
  headerRow.values = headers;
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF003B78' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF2FC' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF93B4DC' } },
      bottom: { style: 'medium', color: { argb: 'FF0052A5' } },
      left: { style: 'thin', color: { argb: 'FFDCE3EE' } },
      right: { style: 'thin', color: { argb: 'FFDCE3EE' } },
    };
  });

  // Data rows
  for (const r of rosterRows) {
    let statusLabel = 'Chưa nộp';
    let statusColor = 'FFB83B2A';
    let statusFill = 'FFFCEEEB';
    if (r.student_status === 'inactive') {
      statusLabel = 'Nghỉ';
      statusColor = 'FF64748B';
      statusFill = 'FFF1F5F9';
    } else if (r.submission) {
      statusLabel = 'Đã nộp';
      statusColor = 'FF137A4B';
      statusFill = 'FFE8F6EE';
    }

    let noteText = r.submission ? r.submission.note || '' : '';
    if (r.submission?.duplicate_photo && r.submission.duplicate_with?.length) {
      const dupTag = `Trùng ảnh với STT ${r.submission.duplicate_with.map((d) => String(d.stt).padStart(2, '0')).join(', ')}`;
      noteText = noteText ? `${noteText} · ${dupTag}` : dupTag;
    }

    const row = ws.addRow({
      stt: r.stt,
      full_name: r.full_name,
      dob: formatDobVn(r.dob),
      status: statusLabel,
      submitted_at: r.submission ? formatVnDateTime(r.submission.submitted_at) : '',
      source: r.submission ? parseSourceLabel(r.submission.source) : '',
      note: noteText,
    });
    row.height = 20;

    row.eachCell({ includeEmpty: true }, (cell, colNum) => {
      cell.font = { name: 'Arial', size: 10, color: { argb: 'FF0F1B2D' } };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      if (colNum === 1 || colNum === 3 || colNum === 5) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else if (colNum === 4) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: statusColor } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: statusFill } };
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      }
    });
  }

  return wb.xlsx.writeBuffer();
}

async function buildAccountsExcel({ className, students }) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Tài khoản lớp');
  ws.columns = [
    { key: 'stt', width: 8 },
    { key: 'full_name', width: 28 },
    { key: 'dob', width: 15 },
    { key: 'role', width: 16 },
    { key: 'username', width: 18 },
    { key: 'default_pw', width: 22 },
    { key: 'status', width: 14 },
  ];

  ws.mergeCells('A1:G1');
  const titleCell = ws.getCell('A1');
  titleCell.value = `DANH SÁCH TÀI KHOẢN NỘP BÀI — LỚP ${className.toUpperCase()}`;
  titleCell.font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0052A5' } };
  ws.getRow(1).height = 28;

  ws.mergeCells('A2:G2');
  const noteCell = ws.getCell('A2');
  noteCell.value =
    'Mật khẩu mặc định là ngày sinh dạng DDMMYYYY (hoặc 123456 nếu chưa có ngày sinh). Học sinh nên đổi mật khẩu sau lần đăng nhập đầu.';
  noteCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF475569' } };
  noteCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(2).height = 20;

  const headerRow = ws.getRow(3);
  headerRow.values = [
    'STT',
    'Họ và tên',
    'Ngày sinh',
    'Vai trò',
    'Tên đăng nhập',
    'Mật khẩu mặc định',
    'Tình trạng',
  ];
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF003B78' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF2FC' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF93B4DC' } },
      bottom: { style: 'medium', color: { argb: 'FF0052A5' } },
      left: { style: 'thin', color: { argb: 'FFDCE3EE' } },
      right: { style: 'thin', color: { argb: 'FFDCE3EE' } },
    };
  });

  for (const s of students) {
    const pwHint = s.password_is_default
      ? s.username === 'canbodoan'
        ? '123456 (mặc định)'
        : dobToDefaultPassword(s.dob)
      : '(đã tự đổi)';
    const row = ws.addRow({
      stt: s.stt,
      full_name: s.full_name,
      dob: formatDobVn(s.dob),
      role: parseRoleLabel(s.role),
      username: s.username,
      default_pw: pwHint,
      status: s.status === 'active' ? 'Đang học' : 'Nghỉ học',
    });
    row.eachCell({ includeEmpty: true }, (cell, colNum) => {
      cell.font = { name: 'Arial', size: 10, color: { argb: 'FF0F1B2D' } };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      if (colNum === 1 || colNum === 3 || colNum === 4 || colNum === 6 || colNum === 7) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      }
    });
  }

  return wb.xlsx.writeBuffer();
}

async function buildSampleRosterExcel() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Danh sách lớp');
  ws.columns = [
    { header: 'STT', key: 'stt', width: 8 },
    { header: 'Họ và tên', key: 'full_name', width: 28 },
    { header: 'Ngày sinh', key: 'dob', width: 15 },
    { header: 'Vai trò', key: 'role', width: 16 },
    { header: 'Tên đăng nhập', key: 'username', width: 18 },
  ];
  const headerRow = ws.getRow(1);
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0052A5' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });
  ws.addRow({
    stt: 1,
    full_name: 'Nguyễn Văn An',
    dob: '14/05/2009',
    role: 'Cán bộ Đoàn',
    username: '',
  });
  ws.addRow({
    stt: 2,
    full_name: 'Nguyễn Văn An',
    dob: '22/11/2009',
    role: 'Học sinh',
    username: '',
  });
  ws.addRow({
    stt: 3,
    full_name: 'Trần Thị Bình',
    dob: '03/08/2009',
    role: 'Học sinh',
    username: '',
  });
  return wb.xlsx.writeBuffer();
}

function parseRosterBuffer(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error('File không có sheet dữ liệu');
  }
  const sheet = wb.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  if (!rawRows.length) {
    return [];
  }

  let headerRowIdx = -1;
  let sttCol = -1;
  let fullNameCol = -1;
  let firstNameCol = -1;
  let lastNameCol = -1;
  let dobCol = -1;
  let roleCol = -1;
  let usernameCol = -1;

  for (let i = 0; i < Math.min(rawRows.length, 15); i++) {
    const row = rawRows[i].map((c) => stripAccents(String(c || '')).toLowerCase().trim());
    const foundStt = row.findIndex((c) => c === 'stt' || c.includes('so thu tu') || c === 'tt');
    const foundFull = row.findIndex(
      (c) =>
        c.includes('ho va ten') ||
        c.includes('ho ten') ||
        c === 'hoc sinh' ||
        c === 'ten hoc sinh'
    );
    const foundHo = row.findIndex((c) => c === 'ho' || c === 'ho dem' || c === 'ho va ten dem');
    const foundTen = row.findIndex((c) => c === 'ten');
    const foundDob = row.findIndex(
      (c) =>
        c.includes('ngay sinh') ||
        c.includes('ngay thang nam sinh') ||
        c === 'ns' ||
        c === 'dob' ||
        c.includes('sinh ngay')
    );
    const foundRole = row.findIndex(
      (c) => c.includes('vai tro') || c.includes('chuc vu') || c === 'role' || c === 'cap'
    );
    const foundUser = row.findIndex(
      (c) =>
        c.includes('ten dang nhap') ||
        c.includes('tai khoan') ||
        c === 'username' ||
        c === 'ma hs'
    );

    if (foundFull >= 0 || (foundHo >= 0 && foundTen >= 0) || (foundStt >= 0 && foundTen >= 0)) {
      headerRowIdx = i;
      sttCol = foundStt;
      dobCol = foundDob;
      roleCol = foundRole;
      usernameCol = foundUser;
      if (foundFull >= 0) {
        fullNameCol = foundFull;
      } else if (foundHo >= 0 && foundTen >= 0) {
        lastNameCol = foundHo;
        firstNameCol = foundTen;
      } else if (foundTen >= 0) {
        fullNameCol = foundTen;
      }
      break;
    }
  }

  const startRow = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;
  const students = [];
  let autoStt = 1;

  for (let i = startRow; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (!row || !row.length) continue;

    let sttVal = null;
    let nameVal = '';
    let dobVal = null;
    let roleVal = 'student';
    let usernameVal = '';

    if (headerRowIdx >= 0) {
      if (sttCol >= 0) {
        const parsed = Number.parseInt(String(row[sttCol]).trim(), 10);
        if (Number.isFinite(parsed) && parsed > 0) sttVal = parsed;
      }
      if (fullNameCol >= 0) {
        nameVal = String(row[fullNameCol] || '').trim();
      } else if (lastNameCol >= 0 && firstNameCol >= 0) {
        nameVal = `${String(row[lastNameCol] || '').trim()} ${String(row[firstNameCol] || '').trim()}`.trim();
      }
      if (dobCol >= 0) {
        dobVal = parseDobToIso(row[dobCol]);
      }
      if (roleCol >= 0) {
        const rNorm = stripAccents(String(row[roleCol] || '')).toLowerCase().trim();
        if (
          rNorm.includes('can bo') ||
          rNorm.includes('doan') ||
          rNorm.includes('bi thu') ||
          rNorm.includes('cbd') ||
          rNorm === 'officer'
        ) {
          roleVal = 'officer';
        }
      }
      if (usernameCol >= 0) {
        usernameVal = String(row[usernameCol] || '').trim();
      }
    } else {
      const c0 = String(row[0] || '').trim();
      const c1 = String(row[1] || '').trim();
      const c0Num = Number.parseInt(c0, 10);
      if (c1 && /^\d+$/.test(c0) && c0Num > 0) {
        sttVal = c0Num;
        nameVal = c1;
        if (row[2] !== undefined && row[2] !== '') {
          dobVal = parseDobToIso(row[2]);
        }
      } else if (c0 && !c1) {
        nameVal = c0;
      } else if (c1) {
        nameVal = c1;
      }
    }

    nameVal = nameVal.replace(/\s+/g, ' ').trim();
    if (!nameVal) continue;
    const norm = stripAccents(nameVal).toLowerCase();
    if (norm === 'ho va ten' || norm === 'ho ten' || norm.startsWith('tong cong') || norm.startsWith('si so')) {
      continue;
    }

    students.push({
      stt: sttVal || autoStt,
      fullName: nameVal,
      dob: dobVal,
      role: roleVal,
      username: usernameVal,
    });
    autoStt = (sttVal || autoStt) + 1;
  }

  return students;
}

function streamPhotoZip(res, { className, week, uploadsDir, entries }) {
  const zipFilename = `Anh_${slugifyDash(className)}_${slugifyDash(week.title)}.zip`;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);

  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.on('error', (err) => {
    console.error('Zip error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Không thể tạo file zip ảnh.' });
    } else {
      res.end();
    }
  });

  archive.pipe(res);

  let addedCount = 0;
  for (const entry of entries) {
    const baseName = formatStudentFileBase(entry.stt, entry.full_name);
    const photos = entry.photos || [];
    for (let idx = 0; idx < photos.length; idx++) {
      const p = photos[idx];
      let absPath;
      try {
        absPath = safeJoin(uploadsDir, p.rel_path);
      } catch {
        continue;
      }
      if (!fs.existsSync(absPath)) continue;

      const diskExt = path.extname(absPath).toLowerCase();
      const zipExt = ['.jpg', '.jpeg'].includes(diskExt) ? '.jpg' : diskExt || '.jpg';
      const suffix = photos.length > 1 ? `_${idx + 1}` : '';
      const fileNameInZip = `${baseName}${suffix}${zipExt}`;
      archive.file(absPath, { name: fileNameInZip });
      addedCount++;
    }
  }

  if (addedCount === 0) {
    archive.append('Chua co hoc sinh nao nop anh trong dot nay.', { name: 'README.txt' });
  }

  return archive.finalize();
}

async function buildSummaryExcelReport({ className, weeks, rows, overall }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Trạm Minh Chứng (TMC)';
  wb.created = new Date();

  const ws = wb.addWorksheet('Tổng hợp nhiều đợt', {
    views: [{ state: 'frozen', xSplit: 2, ySplit: 5 }],
  });

  const fixedLeft = 4; // STT, Họ và tên, Ngày sinh, Tình trạng
  const totalCols = fixedLeft + weeks.length + 3; // + Đã nộp, Còn thiếu, Tỷ lệ (%)

  const colDefs = [
    { key: 'stt', width: 7 },
    { key: 'full_name', width: 26 },
    { key: 'dob', width: 13 },
    { key: 'status', width: 12 },
  ];
  for (const w of weeks) {
    colDefs.push({ key: `w_${w.id}`, width: Math.min(18, Math.max(11, Math.ceil(w.shortTitle.length * 1.1))) });
  }
  colDefs.push(
    { key: 'submitted', width: 10 },
    { key: 'missing', width: 10 },
    { key: 'percent', width: 11 }
  );
  ws.columns = colDefs;

  // Row 1: Banner
  ws.mergeCells(1, 1, 1, totalCols);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `BÁO CÁO TỔNG HỢP NỘP BÀI THANH NIÊN — LỚP ${className.toUpperCase()}`;
  titleCell.font = { name: 'Arial', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0052A5' } };
  ws.getRow(1).height = 30;

  // Row 2: Summary strip
  ws.mergeCells(2, 1, 2, totalCols);
  const subCell = ws.getCell(2, 1);
  subCell.value = `Số đợt thống kê: ${weeks.length}   |   Sĩ số đang học: ${overall.activeTotal}   |   Tỷ lệ hoàn thành trung bình: ${overall.avgPercent}%   |   Đủ 100%: ${overall.fullCount} bạn   |   Xuất lúc: ${formatVnDateTime(new Date().toISOString())}`;
  subCell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF334155' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F7FB' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(2).height = 22;

  ws.mergeCells(3, 1, 3, totalCols);
  const legCell = ws.getCell(3, 1);
  legCell.value = 'Ký hiệu: ✓ = Đã nộp   |   ✗ = Chưa nộp   |   ✓* = Có cảnh báo trùng ảnh   |   — = Nghỉ học';
  legCell.font = { name: 'Arial', size: 9.5, italic: true, color: { argb: 'FF64748B' } };
  legCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(3).height = 18;
  ws.getRow(4).height = 6;

  // Row 5: Headers
  const headerValues = ['STT', 'Họ và tên', 'Ngày sinh', 'Tình trạng'];
  for (const w of weeks) headerValues.push(w.shortTitle);
  headerValues.push('Đã nộp', 'Còn thiếu', 'Tỷ lệ');

  const hRow = ws.getRow(5);
  hRow.values = headerValues;
  hRow.height = 30;
  hRow.eachCell((cell) => {
    cell.font = { name: 'Arial', size: 9.5, bold: true, color: { argb: 'FF003B78' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF2FC' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF93B4DC' } },
      bottom: { style: 'medium', color: { argb: 'FF0052A5' } },
      left: { style: 'thin', color: { argb: 'FFDCE3EE' } },
      right: { style: 'thin', color: { argb: 'FFDCE3EE' } },
    };
  });

  // Data rows
  for (const r of rows) {
    const isInactive = r.student_status === 'inactive';
    const vals = [
      r.stt,
      r.full_name,
      formatDobVn(r.dob),
      isInactive ? 'Nghỉ' : 'Đang học',
    ];
    for (const w of weeks) {
      const cellData = r.cells[w.id];
      if (isInactive) vals.push('—');
      else if (cellData?.submitted) vals.push(cellData.duplicate_photo ? '✓*' : '✓');
      else vals.push('✗');
    }
    vals.push(
      isInactive ? '—' : r.submittedCount,
      isInactive ? '—' : r.missingCount,
      isInactive ? '—' : `${r.percent}%`
    );

    const row = ws.addRow(vals);
    row.height = 20;
    row.eachCell({ includeEmpty: true }, (cell, colNum) => {
      cell.font = { name: 'Arial', size: 10, color: { argb: isInactive ? 'FF64748B' : 'FF0F1B2D' } };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };

      if (colNum === 2) {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      }

      if (!isInactive && colNum > fixedLeft && colNum <= fixedLeft + weeks.length) {
        const w = weeks[colNum - fixedLeft - 1];
        const cd = r.cells[w.id];
        if (cd?.submitted && cd.duplicate_photo) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF5E5' } };
          cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF9A5B00' } };
        } else if (cd?.submitted) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F6EE' } };
          cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF137A4B' } };
        } else {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFCEEEB' } };
          cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFB83B2A' } };
        }
      } else if (isInactive) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      } else if (colNum === totalCols) {
        cell.font = {
          name: 'Arial',
          size: 10,
          bold: true,
          color: { argb: r.percent === 100 ? 'FF137A4B' : r.percent < 60 ? 'FFB83B2A' : 'FF0052A5' },
        };
      }
    });
  }

  // Bottom total row per week
  const totalVals = ['', 'Tỷ lệ nộp theo đợt', '', ''];
  for (const w of weeks) {
    totalVals.push(`${w.submittedCount}/${overall.activeTotal} (${w.percent}%)`);
  }
  totalVals.push('', '', `${overall.avgPercent}%`);
  const tRow = ws.addRow(totalVals);
  tRow.height = 22;
  tRow.eachCell({ includeEmpty: true }, (cell, colNum) => {
    cell.font = { name: 'Arial', size: 9.5, bold: true, color: { argb: 'FF003B78' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF2FC' } };
    cell.alignment = { vertical: 'middle', horizontal: colNum === 2 ? 'left' : 'center' };
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF0052A5' } },
      bottom: { style: 'thin', color: { argb: 'FF93B4DC' } },
      left: { style: 'thin', color: { argb: 'FFDCE3EE' } },
      right: { style: 'thin', color: { argb: 'FFDCE3EE' } },
    };
  });

  return wb.xlsx.writeBuffer();
}

async function buildCredentialsExcel({ className, accounts, titleText }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Trạm Minh Chứng (TMC)';
  wb.created = new Date();
  const ws = wb.addWorksheet('Tài khoản & Mật khẩu');

  ws.columns = [
    { key: 'stt', width: 8 },
    { key: 'full_name', width: 28 },
    { key: 'dob', width: 15 },
    { key: 'role', width: 16 },
    { key: 'username', width: 32 },
    { key: 'password', width: 18 },
  ];

  ws.mergeCells('A1:F1');
  const titleCell = ws.getCell('A1');
  titleCell.value = titleText || `DANH SÁCH TÀI KHOẢN & MẬT KHẨU — LỚP ${className.toUpperCase()}`;
  titleCell.font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0052A5' } };
  ws.getRow(1).height = 28;

  ws.mergeCells('A2:F2');
  const noteCell = ws.getCell('A2');
  noteCell.value = `Xuất lúc: ${formatVnDateTime(new Date().toISOString())}  |  Hãy gửi riêng cho từng học sinh và nhắc các em đổi mật khẩu sau khi đăng nhập.`;
  noteCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF475569' } };
  noteCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(2).height = 20;

  const headerRow = ws.getRow(3);
  headerRow.values = ['STT', 'Họ và tên', 'Ngày sinh', 'Vai trò', 'Tên đăng nhập', 'Mật khẩu'];
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF003B78' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF2FC' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF93B4DC' } },
      bottom: { style: 'medium', color: { argb: 'FF0052A5' } },
      left: { style: 'thin', color: { argb: 'FFDCE3EE' } },
      right: { style: 'thin', color: { argb: 'FFDCE3EE' } },
    };
  });

  for (const acc of accounts) {
    const row = ws.addRow({
      stt: acc.stt,
      full_name: acc.full_name || acc.fullName || '',
      dob: formatDobVn(acc.dob),
      role: parseRoleLabel(acc.role),
      username: acc.username || '',
      password: acc.password || '',
    });
    row.height = 21;
    row.eachCell({ includeEmpty: true }, (cell, colNum) => {
      cell.font = {
        name: colNum === 5 || colNum === 6 ? 'Consolas' : 'Arial',
        size: 10,
        bold: colNum === 6,
        color: { argb: colNum === 6 ? 'FF003B78' : 'FF0F1B2D' },
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      if (colNum === 1 || colNum === 3 || colNum === 4 || colNum === 6) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      }
    });
  }

  return wb.xlsx.writeBuffer();
}

module.exports = {
  buildExcelReport,
  buildSummaryExcelReport,
  buildAccountsExcel,
  buildCredentialsExcel,
  buildSampleRosterExcel,
  parseRosterBuffer,
  streamPhotoZip,
};

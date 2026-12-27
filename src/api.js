async function request(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options.headers || {}),
    },
  });
  let data = null;
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await res.json();
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Lỗi kết nối (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  // Auth
  me: () => request('/api/auth/me'),
  login: (username, password, turnstileToken = '') =>
    request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password, 'cf-turnstile-response': turnstileToken }),
    }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  changeMyPassword: (currentPassword, newPassword) =>
    request('/api/auth/password', {
      method: 'PUT',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  // Self-service submissions (for both students & officers)
  getMySubmissions: () => request('/api/me/submissions'),
  getMyWeekByToken: (token) => request(`/api/me/weeks/${encodeURIComponent(token)}`),
  submitMyWeek: (token, files, note = '') => {
    const fd = new FormData();
    fd.append('note', note);
    for (const f of files) fd.append('photos', f);
    return request(`/api/me/weeks/${encodeURIComponent(token)}/submit`, {
      method: 'POST',
      body: fd,
    });
  },
  withdrawMyWeek: (token) =>
    request(`/api/me/weeks/${encodeURIComponent(token)}/submission`, {
      method: 'DELETE',
    }),
  updateMyContact: (contact) =>
    request('/api/me/contact', {
      method: 'PUT',
      body: JSON.stringify({ contact }),
    }),
  publicGetWeekMeta: (token) => request(`/api/public/weeks/${encodeURIComponent(token)}`),

  // Announcements, officers & requests
  getOfficers: () => request('/api/officers'),
  getAnnouncements: () => request('/api/announcements'),
  createAnnouncement: (payload) =>
    request('/api/announcements', { method: 'POST', body: JSON.stringify(payload) }),
  updateAnnouncement: (id, payload) =>
    request(`/api/announcements/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteAnnouncement: (id) =>
    request(`/api/announcements/${id}`, { method: 'DELETE' }),

  getMyRequests: () => request('/api/me/requests'),
  createRequest: (payload) =>
    request('/api/me/requests', { method: 'POST', body: JSON.stringify(payload) }),
  deleteMyRequest: (id) =>
    request(`/api/me/requests/${id}`, { method: 'DELETE' }),

  getAllRequests: () => request('/api/requests'),
  updateRequest: (id, payload) =>
    request(`/api/requests/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),

  // Settings (officer)
  getSettings: () => request('/api/settings'),
  updateSettings: (payload) =>
    request('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),

  // Students / Accounts (officer)
  getStudents: () => request('/api/students'),
  createStudent: (payload) =>
    request('/api/students', { method: 'POST', body: JSON.stringify(payload) }),
  updateStudent: (id, payload) =>
    request(`/api/students/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  resetStudentPassword: (id, newPassword) =>
    request(`/api/students/${id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    }),
  deleteStudent: (id) => request(`/api/students/${id}`, { method: 'DELETE' }),
  getStudentProfile: (id) => request(`/api/students/${id}/profile`),
  previewImportExcel: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request('/api/students/import/preview', { method: 'POST', body: fd });
  },
  confirmImportExcel: (students, mode, { passwordMode = 'random', customPassword = '' } = {}) =>
    request('/api/students/import/confirm', {
      method: 'POST',
      body: JSON.stringify({ students, mode, passwordMode, customPassword }),
    }),
  bulkResetPasswords: (payload) =>
    request('/api/students/bulk-passwords', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  downloadCredentialsExcel: async (accounts, title) => {
    const res = await fetch('/api/students/export/credentials', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accounts, title }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Không xuất được file Excel mật khẩu.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const disp = res.headers.get('content-disposition') || '';
    const m = disp.match(/filename="([^"]+)"/);
    a.download = m ? m[1] : 'Tai_khoan_mat_khau.xlsx';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // Weeks (officer)
  getWeeks: () => request('/api/weeks'),
  createWeek: (payload) =>
    request('/api/weeks', { method: 'POST', body: JSON.stringify(payload) }),
  updateWeek: (id, payload) =>
    request(`/api/weeks/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteWeek: (id) => request(`/api/weeks/${id}`, { method: 'DELETE' }),
  regenerateToken: (id) =>
    request(`/api/weeks/${id}/regenerate-token`, { method: 'POST' }),
  uploadWeekSamplePhoto: (id, file) => {
    const fd = new FormData();
    fd.append('photo', file);
    return request(`/api/weeks/${id}/sample-photo`, { method: 'POST', body: fd });
  },
  deleteWeekSamplePhoto: (id) =>
    request(`/api/weeks/${id}/sample-photo`, { method: 'DELETE' }),
  getWeekBoard: (id) => request(`/api/weeks/${id}/board`),
  getSummaryStats: () => request('/api/stats/summary'),

  // Officer submission management
  officerUploadSubmission: (weekId, studentId, files, { mode = 'replace', note } = {}) => {
    const fd = new FormData();
    fd.append('mode', mode);
    if (note !== undefined) fd.append('note', note);
    for (const f of files) fd.append('photos', f);
    return request(`/api/weeks/${weekId}/students/${studentId}/submission`, {
      method: 'POST',
      body: fd,
    });
  },
  updateSubmissionNote: (submissionId, note) =>
    request(`/api/submissions/${submissionId}`, {
      method: 'PUT',
      body: JSON.stringify({ note }),
    }),
  deleteSubmission: (submissionId) =>
    request(`/api/submissions/${submissionId}`, { method: 'DELETE' }),
  deleteSubmissionPhoto: (photoId) =>
    request(`/api/submission-photos/${photoId}`, { method: 'DELETE' }),
};

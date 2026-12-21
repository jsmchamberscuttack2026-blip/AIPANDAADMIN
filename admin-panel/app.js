/* PANDAOX Standalone Admin Panel (Vercel-ready)
 * Talks to the main Flask backend via Bearer Admin JWT.
 * Zero browser alert()/confirm() — uses custom modal & toast notifications.
 */
const $ = id => document.getElementById(id);

const S = {
  apiBase: (localStorage.getItem('pandaox_admin_api') || window.PANDAOX_DEFAULT_API_BASE || '').replace(/\/+$/, ''),
  publicAppUrl: (window.PANDAOX_PUBLIC_APP_URL || window.PANDAOX_DEFAULT_API_BASE || '').replace(/\/+$/, ''),
  token: localStorage.getItem('pandaox_admin_token'),
  tab: 'overview',
  users: [],
  plans: [],
  careers: [],
  payments: [],
  settings: null,
  theme: localStorage.getItem('pandaox_admin_theme') || 'dark',
  syncTimer: null,
  syncBusy: false,
  lastSyncStamp: '',
};

/* ---------- Theme (Light / Dark) ---------- */
function applyAdminTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  S.theme = next;
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('pandaox_admin_theme', next);
  const label = next === 'light' ? '☾ Dark' : '☀ Light';
  if ($('themeToggleBtn')) $('themeToggleBtn').textContent = label;
  if ($('loginThemeBtn')) $('loginThemeBtn').textContent = label;
}
function toggleAdminTheme() {
  applyAdminTheme(S.theme === 'light' ? 'dark' : 'light');
}
applyAdminTheme(S.theme);
if ($('themeToggleBtn')) $('themeToggleBtn').onclick = toggleAdminTheme;
if ($('loginThemeBtn')) $('loginThemeBtn').onclick = toggleAdminTheme;

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function fmtBytes(bytes) {
  const b = Number(bytes || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtMoney(amount, currency = 'INR') {
  const cur = String(currency || 'INR').toUpperCase();
  const sym = cur === 'INR' ? '₹' : (cur === 'USD' ? '$' : (cur === 'EUR' ? '€' : `${cur} `));
  const num = Number(amount || 0);
  const formatted = Number.isInteger(num) ? String(num) : num.toFixed(2);
  return `${sym}${formatted}`;
}

function fmtDate(iso) {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleString(); } catch { return String(iso); }
}

function toast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = message;
  $('toastStack').appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity .2s ease';
    setTimeout(() => el.remove(), 220);
  }, 3800);
}

function openModal({ title, contentEl, confirmText = 'Save', cancelText = 'Cancel', danger = false, onConfirm }) {
  const overlay = $('modalOverlay');
  $('modalTitle').textContent = title;
  const body = $('modalBody');
  body.innerHTML = '';
  if (typeof contentEl === 'string') {
    const p = document.createElement('p');
    p.className = 'muted';
    p.style.margin = '0';
    p.textContent = contentEl;
    body.appendChild(p);
  } else {
    body.appendChild(contentEl);
  }
  const okBtn = $('modalOkBtn');
  const cancelBtn = $('modalCancelBtn');
  okBtn.textContent = confirmText;
  cancelBtn.textContent = cancelText;
  okBtn.className = danger ? 'btn danger' : 'btn primary';
  overlay.hidden = false;

  return new Promise(resolve => {
    const close = val => {
      overlay.hidden = true;
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      $('modalCloseBtn').onclick = null;
      overlay.onclick = null;
      resolve(val);
    };
    cancelBtn.onclick = () => close(false);
    $('modalCloseBtn').onclick = () => close(false);
    overlay.onclick = e => { if (e.target === overlay) close(false); };
    okBtn.onclick = async () => {
      if (!onConfirm) return close(true);
      okBtn.disabled = true;
      try {
        const res = await onConfirm();
        if (res !== false) close(true);
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        okBtn.disabled = false;
      }
    };
  });
}

async function api(path, method = 'GET', body) {
  if (!S.apiBase) throw new Error('Set your Backend API URL first.');
  const res = await fetch(S.apiBase + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(S.token && { Authorization: 'Bearer ' + S.token }) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && S.token && !path.startsWith('/api/admin/login') && !path.startsWith('/api/admin/logout')) {
    clearAdminSession(data.error || 'Admin session expired. Please sign in again.');
    throw new Error(data.error || 'Session expired');
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function setApiBase(url) {
  const clean = (url || '').trim().replace(/\/+$/, '');
  S.apiBase = clean;
  localStorage.setItem('pandaox_admin_api', clean);
  $('loginApiBase').value = clean;
  $('settingsApiBase').value = clean;
}

function clearAdminSession(msg) {
  stopAdminSync();
  localStorage.removeItem('pandaox_admin_token');
  S.token = null;
  $('adminApp').hidden = true;
  $('loginView').hidden = false;
  $('loginApiBase').value = S.apiBase;
  if (msg) toast(msg, 'info');
}

async function showAdmin(email) {
  $('loginView').hidden = true;
  $('adminApp').hidden = false;
  $('adminEmailLabel').textContent = email;
  $('settingsApiBase').value = S.apiBase;
  if ($('openPublicAppLink') && S.publicAppUrl) {
    $('openPublicAppLink').href = S.publicAppUrl;
  }
  await checkHealth();
  await loadAllData();
  startAdminSync();
}

/* ---------- Auth ---------- */
$('loginForm').onsubmit = async e => {
  e.preventDefault();
  $('loginErr').textContent = '';
  const btn = $('loginBtn');
  btn.disabled = true;
  try {
    setApiBase($('loginApiBase').value);
    const d = await api('/api/admin/login', 'POST', {
      email: $('loginEmail').value.trim(),
      password: $('loginPass').value,
    });
    S.token = d.token;
    localStorage.setItem('pandaox_admin_token', d.token);
    $('loginPass').value = '';
    toast('Signed in to PANDAOX Admin.', 'success');
    showAdmin(d.admin.email);
  } catch (err) {
    $('loginErr').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
};

$('adminLogoutBtn').onclick = () => {
  openModal({
    title: 'Log out of Admin Panel?',
    contentEl: 'This invalidates your admin session on the server database.',
    confirmText: 'Log out',
    danger: true,
    onConfirm: async () => {
      try {
        await api('/api/admin/logout', 'POST');
      } catch {
        // Proceed clearing local session
      }
      clearAdminSession('Admin session logged out.');
      return true;
    },
  });
};

/* ---------- Navigation ---------- */
const TAB_TITLES = {
  overview: 'Overview',
  users: 'Users & Storage Monitoring',
  billing: 'Billing Plans & Payments',
  controls: 'Feature Controls',
  careers: 'Smart Career Path Knowledge Advisor',
  resumes: 'Generated Resumes',
  settings: 'API & Settings',
};

function switchTab(tab) {
  S.tab = tab;
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach(p => { p.hidden = p.id !== 'tab-' + tab; });
  $('pageTitle').textContent = TAB_TITLES[tab] || 'Admin';
  $('sidebar').classList.remove('open');
  $('scrim').classList.remove('show');
}
document.querySelectorAll('.nav-btn').forEach(b => { b.onclick = () => switchTab(b.dataset.tab); });
$('menuBtn').onclick = () => { $('sidebar').classList.add('open'); $('scrim').classList.add('show'); };
$('scrim').onclick = () => { $('sidebar').classList.remove('open'); $('scrim').classList.remove('show'); };
$('refreshBtn').onclick = () => { checkHealth(); loadAllData(); toast('Dashboard refreshed.', 'success'); };
if ($('refreshApiKeysBtn')) $('refreshApiKeysBtn').onclick = async () => {
  try {
    const r = await api('/api/admin/api-keys');
    renderApiKeys(r.keys || []);
    toast('API key telemetry refreshed.', 'success');
  } catch (err) { toast(err.message, 'error'); }
};

/* ---------- Health ---------- */
async function checkHealth() {
  const badge = $('healthBadge');
  try {
    const h = await api('/api/health');
    badge.className = 'pill ' + (h.ok ? 'good' : 'bad');
    badge.textContent = h.ok ? `DB Connected · ${h.db_name}` : 'DB Error';
    $('healthOutput').textContent = JSON.stringify(h, null, 2);
  } catch (err) {
    badge.className = 'pill bad';
    badge.textContent = 'API Unreachable';
    $('healthOutput').textContent = String(err.message);
  }
}

/* ---------- Load All & Real-Time 2s Sync ---------- */
async function loadAllData(opts = {}) {
  const preserveInputs = !!opts.preserveInputs;
  try {
    // Fetch sequentially to stay rock-solid across TLS connection pools (including macOS LibreSSL).
    const ov = await api('/api/admin/overview');
    S.settings = ov.settings;
    renderOverview(ov);
    renderMaintenanceUI(preserveInputs);

    const users = await api('/api/admin/users');
    S.users = users.users || [];
    renderUsers();

    const plans = await api('/api/admin/plans');
    S.plans = plans.plans || [];
    renderPlans();

    const payments = await api('/api/admin/payments');
    S.payments = payments.payments || [];
    renderPaymentFormOptions();
    renderPayments();
    if (!preserveInputs) renderSettingsForm();
    else renderSettingsCheckboxesOnly();

    const resumes = await api('/api/admin/resumes');
    renderResumes(resumes.resumes || []);

    const apiKeysRes = await api('/api/admin/api-keys');
    renderApiKeys(apiKeysRes.keys || []);
  } catch (err) {
    if (!opts.silent) toast(err.message, 'error');
  }
}

function renderApiKeys(keys) {
  const tbody = $('apiKeysTableBody');
  if (!tbody) return;
  if (!keys.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="muted">No API keys configured.</td></tr>';
    return;
  }
  tbody.innerHTML = '';
  keys.forEach(k => {
    const tr = document.createElement('tr');
    const cfgPill = k.configured
      ? `<span class="pill good">Configured (${esc(k.masked_key)})</span>`
      : `<span class="pill bad">Not Set</span>`;
    const rl = k.rate_limit || {};
    let limitHtml = `<span class="muted small">${esc(k.limit_type || 'App Tracked')}</span>`;
    if (rl.limit_requests || rl.limit_tokens) {
      limitHtml = `
        <div class="small">
          ${rl.limit_requests ? `<div>Req: <strong>${esc(rl.remaining_requests ?? '?')}</strong> / ${esc(rl.limit_requests)} ${rl.reset_requests ? `<span class="muted">(resets ${esc(rl.reset_requests)})</span>` : ''}</div>` : ''}
          ${rl.limit_tokens ? `<div>Tok: <strong>${esc(rl.remaining_tokens ?? '?')}</strong> / ${esc(rl.limit_tokens)} ${rl.reset_tokens ? `<span class="muted">(resets ${esc(rl.reset_tokens)})</span>` : ''}</div>` : ''}
        </div>
      `;
    }
    const okStatus = k.last_status >= 200 && k.last_status < 400;
    const statusPill = k.last_status
      ? `<span class="pill ${okStatus ? 'good' : 'bad'}">HTTP ${k.last_status}</span>`
      : `<span class="pill">Unused</span>`;
    const errTxt = k.last_error ? `<div class="muted small" style="color:#ef4444;max-width:260px;word-break:break-word">${esc(k.last_error)}</div>` : '';
    const modelTxt = k.last_model ? `<div class="muted small">${esc(k.last_model)}</div>` : '';
    const timeTxt = k.last_used_at ? `<div class="muted small">${esc(fmtDate(k.last_used_at))}</div>` : '';

    tr.innerHTML = `
      <td>
        <div><strong>${esc(k.provider)}</strong></div>
        <div class="muted small">${esc(k.env)}</div>
        <div style="margin-top:4px">${cfgPill}</div>
      </td>
      <td class="small" style="max-width:240px">${esc(k.tools)}</td>
      <td>
        <div><strong>${k.requests_today}</strong> today · <strong>${k.requests_total}</strong> total</div>
        <div class="muted small">Errors: ${k.errors_today} today · ${k.rate_limits_429}× 429</div>
      </td>
      <td>${limitHtml}</td>
      <td>
        ${statusPill}
        ${modelTxt}
        ${timeTxt}
        ${errTxt}
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function stopAdminSync() {
  if (S.syncTimer) {
    clearInterval(S.syncTimer);
    S.syncTimer = null;
  }
  S.lastSyncStamp = '';
}

async function adminSyncTick() {
  if (!S.token || S.syncBusy || document.visibilityState === 'hidden') return;
  S.syncBusy = true;
  try {
    const d = await api('/api/admin/sync');
    const stamp = [
      d.sync_version,
      d.maintenance_mode,
      d.maintenance_message,
      d.users_count,
      d.online_users,
      d.chats_count,
      d.resumes_count,
      d.payments_count,
      d.careers_count,
      d.plans_count,
      d.latest_user_at || '',
      d.latest_chat_at || '',
      d.latest_resume_at || '',
      d.latest_payment_at || '',
    ].join('|');

    if ($('liveSyncPill')) {
      $('liveSyncPill').className = 'pill accent';
      $('liveSyncPill').textContent = '● Live Sync';
    }

    if (S.lastSyncStamp && S.lastSyncStamp !== stamp) {
      // Another device or admin tab changed data — refresh sequentially without overwriting active text inputs!
      await loadAllData({ preserveInputs: true, silent: true });
    }
    S.lastSyncStamp = stamp;
  } catch {
    if ($('liveSyncPill')) {
      $('liveSyncPill').className = 'pill warn';
      $('liveSyncPill').textContent = '● Reconnecting…';
    }
  } finally {
    S.syncBusy = false;
  }
}

function startAdminSync() {
  stopAdminSync();
  adminSyncTick();
  S.syncTimer = setInterval(adminSyncTick, 2000);
}
window.addEventListener('focus', () => { if (S.token) adminSyncTick(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.token) adminSyncTick();
});

/* ---------- Overview ---------- */
function renderOverview(ov) {
  const k = ov.kpis;
  const kpis = [
    { label: 'Total Users', val: k.total_users, sub: `${k.online_users} online · ${k.suspended_users} suspended` },
    { label: 'Total Storage', val: fmtBytes(k.total_storage_bytes), sub: `${k.total_chats} chats · ${k.total_resumes} resumes` },
    { label: 'Conversations Today', val: k.messages_today, sub: `${k.total_messages} total messages` },
    { label: 'Recorded Revenue', val: fmtMoney(k.total_revenue, 'INR'), sub: `${k.active_plans} active plans` },
    { label: 'Career Roles', val: 'AI-Powered', sub: 'Calculated automatically per role & skills' },
  ];
  $('kpiGrid').innerHTML = kpis.map(x => `
    <div class="kpi-card">
      <div class="kpi-label">${esc(x.label)}</div>
      <div class="kpi-val">${esc(x.val)}</div>
      <div class="kpi-sub">${esc(x.sub)}</div>
    </div>
  `).join('');

  const s = ov.settings;
  const toggleDefs = [
    { key: 'billing_enabled', label: 'Billing Page & Plans', sub: 'Visible on public user sidebar' },
    { key: 'resume_enabled', label: 'Create Your Resume', sub: 'AI Resume Builder feature' },
    { key: 'career_advisor_enabled', label: 'Career & Skill Advisor', sub: 'AI-generated role & skill gap analysis (admin sets limits)' },
    { key: 'study_planner_enabled', label: 'Study Planner', sub: '12-hour AM/PM study reminders (5 min before)' },
    { key: 'ppt_maker_enabled', label: 'AI PPT Maker', sub: 'Editable PPTX generator (5–30 slides)' },
    { key: 'docs_maker_enabled', label: 'AI Docs Maker', sub: 'DOCX / PDF / TXT rich editor' },
    { key: 'mindmap_enabled', label: 'AI Mind Map & Diagram Maker', sub: 'Interactive mind maps, UML, ER & flowcharts' },
    { key: 'qpaper_enabled', label: 'AI Question Paper Generator', sub: 'Exam sets A/B/C, answer keys & PDF/DOCX' },
    { key: 'qa_convert_enabled', label: 'Q&A Convert to Document', sub: 'Plan-based DOCX/PDF conversion master switch' },
  ];
  const tList = $('quickToggles');
  tList.innerHTML = '';
  toggleDefs.forEach(def => {
    const row = document.createElement('label');
    row.className = 'switch-row';
    row.innerHTML = `<span><strong>${esc(def.label)}</strong><br><small class="muted">${esc(def.sub)}</small></span>`;
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!s[def.key];
    cb.onchange = async () => {
      try {
        const res = await api('/api/admin/settings', 'PUT', { [def.key]: cb.checked });
        S.settings = res.settings;
        renderSettingsForm();
        toast(`${def.label} ${cb.checked ? 'enabled' : 'disabled'}.`, 'success');
      } catch (err) {
        cb.checked = !cb.checked;
        toast(err.message, 'error');
      }
    };
    row.appendChild(cb);
    tList.appendChild(row);
  });

  const maxBytes = Math.max(1, ...(ov.top_storage_users || []).map(u => u.storage_bytes));
  const stList = $('topStorageList');
  if (!(ov.top_storage_users || []).length) {
    stList.innerHTML = '<div class="muted small">No users yet.</div>';
  } else {
    stList.innerHTML = ov.top_storage_users.map(u => `
      <div class="storage-row">
        <div class="storage-meta">
          <strong class="truncate">${esc(u.name || u.email)}</strong>
          <span>${esc(fmtBytes(u.storage_bytes))}</span>
        </div>
        <div class="bar"><div class="bar-fill" style="width:${Math.max(4, Math.round((u.storage_bytes / maxBytes) * 100))}%"></div></div>
      </div>
    `).join('');
  }
}

/* ---------- Users ---------- */
$('userSearch').oninput = renderUsers;

function renderUsers() {
  const q = $('userSearch').value.trim().toLowerCase();
  const filtered = S.users.filter(u => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q));
  $('userCountBadge').textContent = `${filtered.length} user${filtered.length === 1 ? '' : 's'}`;
  const tbody = $('usersTbody');
  tbody.innerHTML = '';

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="muted">No users found.</td></tr>';
    return;
  }

  filtered.forEach(u => {
    const tr = document.createElement('tr');
    const payClass = u.payment_status === 'paid' ? 'good' : (u.payment_status === 'pending' ? 'warn' : (u.payment_status === 'failed' || u.payment_status === 'expired' ? 'bad' : ''));
    const statusPill = u.status === 'suspended' ? '<span class="pill bad">Suspended</span>' : '<span class="pill good">Active</span>';
    const onlinePill = u.is_online ? '<span class="pill accent">Online</span>' : '<span class="pill">Offline</span>';
    const dcUsed = u.doc_conversions_used || 0;
    const dcCustom = u.doc_convert_override !== null && u.doc_convert_override !== undefined;
    let dcCell = '';
    if (!u.doc_convert_enabled || u.doc_convert_limit === 0) {
      dcCell = `<span class="pill bad">Off</span>${dcCustom ? ' <span class="pill accent">custom</span>' : ''}<div class="muted small">${dcUsed} used</div>`;
    } else if (u.doc_convert_limit === -1) {
      dcCell = `<span class="pill good">∞ Unlimited</span>${dcCustom ? ' <span class="pill accent">custom</span>' : ''}<div class="muted small">${dcUsed} used</div>`;
    } else {
      const rem = Math.max(0, u.doc_convert_limit - dcUsed);
      dcCell = `<span class="pill ${rem > 0 ? 'good' : 'warn'}">${dcUsed} / ${u.doc_convert_limit}</span>${dcCustom ? ' <span class="pill accent">custom</span>' : ''}<div class="muted small">${rem} left</div>`;
    }
    const fmtLim = (used, lim, ov) => {
      const tag = (ov !== null && ov !== undefined) ? '*' : '';
      if (lim === -1) return `${used}/∞${tag}`;
      if (lim === 0) return `Off${tag}`;
      return `${used}/${lim}${tag}`;
    };
    const studioSummary = `<div class="muted small">PPT ${fmtLim(u.ppt_used || 0, u.ppt_limit ?? 5, u.ppt_limit_override)} · Docs ${fmtLim(u.docs_used || 0, u.docs_limit ?? 10, u.docs_limit_override)} · Career ${fmtLim(u.career_used || 0, u.career_limit ?? 10, u.career_limit_override)} · Map ${fmtLim(u.mindmap_used || 0, u.mindmap_limit ?? 10, u.mindmap_limit_override)} · QPaper ${fmtLim(u.qpaper_used || 0, u.qpaper_limit ?? 10, u.qpaper_limit_override)}</div>`;
    tr.innerHTML = `
      <td><strong>${esc(u.name || 'Unnamed')}</strong><div class="muted small">${esc(u.email)} · ${esc(u.auth_provider)}</div></td>
      <td>${statusPill} ${onlinePill}</td>
      <td><span class="pill">${esc(u.plan_slug)}</span> <span class="pill ${payClass}">${esc(u.payment_status)}</span></td>
      <td>${u.is_unlimited ? '<span class="pill good">∞ Unlimited</span><div class="muted small">' + u.used_today + ' used today</div>' : `${u.used_today} / <strong>${u.effective_daily_limit}</strong>${u.daily_limit_override !== null && u.daily_limit_override !== undefined ? ' <span class="pill accent">custom</span>' : ''}`}</td>
      <td>${dcCell}${studioSummary}</td>
      <td>${u.chats_count} / ${u.messages_count}<div class="muted small">${u.resumes_count} resume(s) · ${u.study_plans_count || 0} study</div>${u.study_weekly_bypass ? '<span class="pill accent">Weekly Bypass</span>' : ''}</td>
      <td><strong>${esc(fmtBytes(u.storage_bytes))}</strong><div class="muted small">chats ${esc(fmtBytes(u.chat_storage_bytes))}</div></td>
      <td class="small muted">${esc(fmtDate(u.last_logout_at))}</td>
      <td><div class="action-cell"></div></td>
    `;
    const cell = tr.querySelector('.action-cell');
    const editBtn = Object.assign(document.createElement('button'), { className: 'btn sm', textContent: 'Edit' });
    editBtn.onclick = () => openEditUserModal(u);
    const docBtn = Object.assign(document.createElement('button'), {
      className: 'btn sm primary',
      textContent: 'Studio & Doc Limits',
    });
    docBtn.onclick = () => openDocConvertModal(u);
    const unlimBtn = Object.assign(document.createElement('button'), {
      className: 'btn sm' + (u.is_unlimited ? '' : ' primary'),
      textContent: u.is_unlimited ? 'Set Limited' : 'Set Unlimited',
    });
    unlimBtn.onclick = async () => {
      try {
        await api(`/api/admin/users/${u.id}`, 'PATCH', { is_unlimited: !u.is_unlimited });
        toast(`${u.email} is now ${!u.is_unlimited ? 'Unlimited (∞)' : 'on standard limits'}.`, 'success');
        await loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
    const outBtn = Object.assign(document.createElement('button'), { className: 'btn sm', textContent: 'Logout' });
    outBtn.onclick = () => openModal({
      title: 'Force logout user?',
      contentEl: `Sign out ${u.email} from all active sessions in the database?`,
      confirmText: 'Force Logout',
      danger: true,
      onConfirm: async () => {
        const res = await api(`/api/admin/users/${u.id}/force-logout`, 'POST');
        toast(res.message, 'success');
        await loadAllData();
        return true;
      },
    });
    const delBtn = Object.assign(document.createElement('button'), { className: 'btn sm danger-outline', textContent: 'Delete' });
    delBtn.onclick = () => openModal({
      title: 'Delete user and all data?',
      contentEl: `Permanently delete ${u.email} along with all their chats (${u.chats_count}), resumes (${u.resumes_count}), usage logs, and payments?`,
      confirmText: 'Delete User',
      danger: true,
      onConfirm: async () => {
        const res = await api(`/api/admin/users/${u.id}`, 'DELETE');
        toast(res.message, 'success');
        await loadAllData();
        return true;
      },
    });
    cell.append(editBtn, docBtn, unlimBtn, outBtn, delBtn);
    tbody.appendChild(tr);
  });
}

function openDocConvertModal(u) {
  const modeOf = ov => (ov === null || ov === undefined) ? 'default' : (ov === -1 ? 'unlimited' : (ov === 0 ? 'off' : 'fixed'));
  const numOf = (ov, eff, fb) => (typeof ov === 'number' && ov > 0) ? ov : (typeof eff === 'number' && eff > 0 ? eff : fb);

  const fields = [
    { id: 'dc', key: 'doc_convert_override', label: 'Q&A → DOCX/PDF Convert', defLabel: `Plan Default (${u.plan_slug})`, used: u.doc_conversions_used || 0, ov: u.doc_convert_override, eff: u.doc_convert_limit, fb: 10 },
    { id: 'ppt', key: 'ppt_limit_override', label: 'AI PPT Maker', defLabel: 'Global Default', used: u.ppt_used || 0, ov: u.ppt_limit_override, eff: u.ppt_limit, fb: 5 },
    { id: 'docs', key: 'docs_limit_override', label: 'AI Docs Maker', defLabel: 'Global Default', used: u.docs_used || 0, ov: u.docs_limit_override, eff: u.docs_limit, fb: 10 },
    { id: 'cr', key: 'career_limit_override', label: 'Career & Skill Advisor', defLabel: `Plan Default (${u.plan_slug})`, used: u.career_used || 0, ov: u.career_limit_override, eff: u.career_limit, fb: 10 },
    { id: 'mm', key: 'mindmap_limit_override', label: 'AI Mind Map & Diagram (Daily)', defLabel: `Plan Default (${u.plan_slug})`, used: u.mindmap_used || 0, ov: u.mindmap_limit_override, eff: u.mindmap_limit, fb: 5 },
    { id: 'qp', key: 'qpaper_limit_override', label: 'AI Question Paper (Daily)', defLabel: `Plan Default (${u.plan_slug})`, used: u.qpaper_used || 0, ov: u.qpaper_limit_override, eff: u.qpaper_limit, fb: 5 },
  ];

  const form = document.createElement('div');
  form.className = 'form-stack';
  form.innerHTML = `<p class="muted small" style="margin:0">Set individual limits or <strong>Unlimited (∞)</strong> for <strong>${esc(u.email)}</strong>. Choosing <em>Default</em> follows the global/plan setting.</p>` +
    fields.map(f => {
      const m = modeOf(f.ov);
      const n = numOf(f.ov, f.eff, f.fb);
      return `
        <div class="item-card" style="padding:.7rem .8rem;gap:.45rem">
          <label><strong>${esc(f.label)}</strong> <span class="muted small">(used: ${f.used})</span>
            <select id="limMode_${f.id}">
              <option value="default" ${m === 'default' ? 'selected' : ''}>Use ${esc(f.defLabel)}</option>
              <option value="off" ${m === 'off' ? 'selected' : ''}>Off (Disabled)</option>
              <option value="fixed" ${m === 'fixed' ? 'selected' : ''}>Fixed Limit</option>
              <option value="unlimited" ${m === 'unlimited' ? 'selected' : ''}>Unlimited (∞)</option>
            </select>
          </label>
          <label id="limNumWrap_${f.id}" ${m === 'fixed' ? '' : 'hidden'}>Max Allowed
            <input id="limNum_${f.id}" type="number" min="1" value="${n}">
          </label>
        </div>
      `;
    }).join('');

  fields.forEach(f => {
    const sel = form.querySelector(`#limMode_${f.id}`);
    const wrap = form.querySelector(`#limNumWrap_${f.id}`);
    sel.onchange = () => { wrap.hidden = sel.value !== 'fixed'; };
  });

  openModal({
    title: `Studio & Doc Limits — ${u.name || u.email}`,
    contentEl: form,
    confirmText: 'Save All Limits',
    onConfirm: async () => {
      const payload = {};
      for (const f of fields) {
        const mode = form.querySelector(`#limMode_${f.id}`).value;
        if (mode === 'default') payload[f.key] = null;
        else if (mode === 'off') payload[f.key] = 0;
        else if (mode === 'unlimited') payload[f.key] = -1;
        else {
          const n = parseInt(form.querySelector(`#limNum_${f.id}`).value, 10);
          if (!Number.isFinite(n) || n < 1) throw new Error(`Enter a valid limit (≥ 1) for ${f.label}.`);
          payload[f.key] = n;
        }
      }
      await api(`/api/admin/users/${u.id}`, 'PATCH', payload);
      toast(`Limits updated for ${u.email}!`, 'success');
      await loadAllData();
      return true;
    },
  });
}

function openEditUserModal(u) {
  const form = document.createElement('div');
  form.className = 'form-stack';
  const planOptions = S.plans.map(p => `<option value="${esc(p.slug)}" ${u.plan_slug === p.slug ? 'selected' : ''}>${esc(p.name)} (${p.daily_limit}/day)</option>`).join('');
  const ov = u.doc_convert_override;
  const initDcMode = (ov === null || ov === undefined) ? 'plan' : (ov === -1 ? 'unlimited' : (ov === 0 ? 'off' : 'fixed'));
  const initDcNum = (typeof ov === 'number' && ov > 0) ? ov : (u.doc_convert_limit > 0 ? u.doc_convert_limit : 10);
  form.innerHTML = `
    <label>Name<input id="euName" value="${esc(u.name)}"></label>
    <label class="switch-row">
      <span><strong>Unlimited Access (∞)</strong><br><small class="muted">No daily limit and no 2-question-per-chat limit.</small></span>
      <input type="checkbox" id="euUnlimited" ${u.is_unlimited ? 'checked' : ''}>
    </label>
    <label class="switch-row">
      <span><strong>Weekly Study Planner Bypass</strong><br><small class="muted">Allow All-Days Weekly Study Plans without a paid subscription.</small></span>
      <input type="checkbox" id="euStudyBypass" ${u.study_weekly_bypass ? 'checked' : ''}>
    </label>
    <label>Plan<select id="euPlan">${planOptions || `<option value="${esc(u.plan_slug)}">${esc(u.plan_slug)}</option>`}</select></label>
    <label>Custom Daily Conversation Limit (leave blank to use plan default)
      <input id="euLimit" type="number" min="0" placeholder="Plan default (${u.is_unlimited ? 'Unlimited' : u.effective_daily_limit})" value="${u.daily_limit_override ?? ''}">
    </label>
    <label>Q&amp;A → Document Conversion Access (used: ${u.doc_conversions_used || 0})
      <select id="euDocConvMode">
        <option value="plan" ${initDcMode === 'plan' ? 'selected' : ''}>Use Plan Default</option>
        <option value="off" ${initDcMode === 'off' ? 'selected' : ''}>Off (Disabled)</option>
        <option value="fixed" ${initDcMode === 'fixed' ? 'selected' : ''}>Fixed Limit</option>
        <option value="unlimited" ${initDcMode === 'unlimited' ? 'selected' : ''}>Unlimited (∞)</option>
      </select>
    </label>
    <label id="euDocConvNumWrap" ${initDcMode === 'fixed' ? '' : 'hidden'}>Document Conversion Limit
      <input id="euDocConvNum" type="number" min="1" value="${initDcNum}">
    </label>
    <label>Payment Status
      <select id="euPay">
        ${['free', 'paid', 'pending', 'expired', 'failed'].map(st => `<option value="${st}" ${u.payment_status === st ? 'selected' : ''}>${st}</option>`).join('')}
      </select>
    </label>
    <label>Account Status
      <select id="euStatus">
        <option value="active" ${u.status === 'active' ? 'selected' : ''}>Active</option>
        <option value="suspended" ${u.status === 'suspended' ? 'selected' : ''}>Suspended</option>
      </select>
    </label>
    <label>Plan Expiry Date (optional)
      <input id="euExp" type="date" value="${u.plan_expires_at ? esc(String(u.plan_expires_at).slice(0, 10)) : ''}">
    </label>
  `;
  const dcModeEl = form.querySelector('#euDocConvMode');
  const dcNumWrap = form.querySelector('#euDocConvNumWrap');
  dcModeEl.onchange = () => { dcNumWrap.hidden = dcModeEl.value !== 'fixed'; };
  openModal({
    title: `Edit ${u.email}`,
    contentEl: form,
    confirmText: 'Update User',
    onConfirm: async () => {
      const limitVal = form.querySelector('#euLimit').value.trim();
      let docConvOverride = null;
      if (dcModeEl.value === 'off') docConvOverride = 0;
      else if (dcModeEl.value === 'unlimited') docConvOverride = -1;
      else if (dcModeEl.value === 'fixed') {
        const n = parseInt(form.querySelector('#euDocConvNum').value, 10);
        if (!Number.isFinite(n) || n < 1) throw new Error('Enter a conversion limit of at least 1.');
        docConvOverride = n;
      }
      const expVal = form.querySelector('#euExp').value;
      await api(`/api/admin/users/${u.id}`, 'PATCH', {
        name: form.querySelector('#euName').value.trim(),
        is_unlimited: form.querySelector('#euUnlimited').checked,
        study_weekly_bypass: form.querySelector('#euStudyBypass').checked,
        plan_slug: form.querySelector('#euPlan').value,
        daily_limit_override: limitVal === '' ? null : Number(limitVal),
        doc_convert_override: docConvOverride,
        payment_status: form.querySelector('#euPay').value,
        status: form.querySelector('#euStatus').value,
        plan_expires_at: expVal ? new Date(expVal + 'T23:59:59Z').toISOString() : null,
      });
      toast('User updated successfully.', 'success');
      await loadAllData();
      return true;
    },
  });
}

/* ---------- Billing & Plans ---------- */
function renderPlans() {
  const grid = $('plansGrid');
  grid.innerHTML = '';
  S.plans.forEach(p => {
    const card = document.createElement('div');
    card.className = 'item-card';
    card.innerHTML = `
      <div class="card-head">
        <h4>${esc(p.name)}</h4>
        <span class="pill ${p.active ? 'good' : 'warn'}">${p.active ? 'Active' : 'Hidden'}</span>
      </div>
      <div><strong>${esc(fmtMoney(p.price, p.currency))}</strong> <span class="muted small">/ ${esc(p.cycle)}</span></div>
      <div class="chip-wrap">
        <span class="pill accent">${p.daily_limit} chats / day</span>
        <span class="pill ${p.doc_convert_enabled && p.doc_convert_limit !== 0 ? 'good' : 'bad'}">Doc Convert: ${!p.doc_convert_enabled || p.doc_convert_limit === 0 ? 'Off' : (p.doc_convert_limit === -1 ? '∞ Unlimited' : p.doc_convert_limit + ' max')}</span>
        <span class="pill ${(p.career_limit ?? 10) !== 0 ? 'good' : 'bad'}">Career: ${(p.career_limit ?? 10) === -1 ? '∞ Unlimited' : ((p.career_limit ?? 10) === 0 ? 'Off' : (p.career_limit ?? 10) + ' max')}</span>
        <span class="pill ${(p.mindmap_limit ?? 0) !== 0 ? 'good' : 'bad'}">Mind Map: ${(p.mindmap_limit ?? 0) === -1 ? '∞/day' : ((p.mindmap_limit ?? 0) === 0 ? 'Locked' : (p.mindmap_limit ?? 0) + '/day')}</span>
        <span class="pill ${(p.qpaper_limit ?? 0) !== 0 ? 'good' : 'bad'}">QPaper: ${(p.qpaper_limit ?? 0) === -1 ? '∞/day' : ((p.qpaper_limit ?? 0) === 0 ? 'Locked' : (p.qpaper_limit ?? 0) + '/day')}</span>
      </div>
      <p class="muted small" style="margin:0">${esc(p.description)}</p>
      <div class="chip-wrap">${(p.features || []).map(f => `<span class="chip">${esc(f)}</span>`).join('')}</div>
      <div class="action-cell" style="margin-top:.3rem"></div>
    `;
    const actions = card.querySelector('.action-cell');
    const edit = Object.assign(document.createElement('button'), { className: 'btn sm', textContent: 'Edit Plan' });
    edit.onclick = () => openPlanModal(p);
    const del = Object.assign(document.createElement('button'), { className: 'btn sm danger-outline', textContent: 'Delete' });
    del.onclick = () => openModal({
      title: `Delete plan "${p.name}"?`,
      contentEl: 'Existing users on this plan will fall back to the default daily limit.',
      confirmText: 'Delete Plan',
      danger: true,
      onConfirm: async () => {
        await api(`/api/admin/plans/${p.slug}`, 'DELETE');
        toast('Plan deleted.', 'success');
        await loadAllData();
        return true;
      },
    });
    actions.append(edit, del);
    grid.appendChild(card);
  });
}

function openPlanModal(plan = null) {
  const form = document.createElement('div');
  form.className = 'form-stack';
  form.innerHTML = `
    <label>Plan Name<input id="plName" value="${esc(plan?.name || '')}" placeholder="Pro Builder" required></label>
    <label>Slug (unique ID)<input id="plSlug" value="${esc(plan?.slug || '')}" placeholder="pro" ${plan ? 'disabled' : ''}></label>
    <div class="form-grid">
      <label>Price<input id="plPrice" type="number" min="0" step="0.01" value="${plan?.price ?? 299}"></label>
      <label>Currency<input id="plCurrency" value="${esc(plan?.currency || 'INR')}"></label>
      <label>Cycle<input id="plCycle" value="${esc(plan?.cycle || 'month')}"></label>
      <label>Daily Conversation Limit<input id="plLimit" type="number" min="0" value="${plan?.daily_limit ?? 100}"></label>
      <label>Q&amp;A Doc Conversion Limit (-1 = Unlimited, 0 = Off)<input id="plDocConvLimit" type="number" min="-1" value="${plan?.doc_convert_limit ?? 0}"></label>
      <label>Career Advisor Limit (-1 = Unlimited, 0 = Off)<input id="plCareerLimit" type="number" min="-1" value="${plan?.career_limit ?? 10}"></label>
      <label>Mind Map Limit / Day (-1 = ∞, 0 = Locked)<input id="plMindmapLimit" type="number" min="-1" value="${plan?.mindmap_limit ?? 0}"></label>
      <label>Question Paper Limit / Day (-1 = ∞, 0 = Locked)<input id="plQpaperLimit" type="number" min="-1" value="${plan?.qpaper_limit ?? 0}"></label>
    </div>
    <label class="switch-row">
      <span><strong>Allow Q&amp;A → DOCX/PDF Conversion</strong><br><small class="muted">Let users on this plan use "Convert to Document" (never restricts normal chat Q&amp;A).</small></span>
      <input type="checkbox" id="plDocConvEnabled" ${(plan?.doc_convert_enabled ?? false) ? 'checked' : ''}>
    </label>
    <label>Description<textarea id="plDesc" rows="2">${esc(plan?.description || '')}</textarea></label>
    <label>Features (one per line or comma-separated)<textarea id="plFeatures" rows="3">${esc((plan?.features || []).join('\n'))}</textarea></label>
    <label class="switch-row"><span>Visible on public Billing page</span><input type="checkbox" id="plActive" ${(plan?.active ?? true) ? 'checked' : ''}></label>
  `;
  openModal({
    title: plan ? `Edit ${plan.name}` : 'Create Billing Plan',
    contentEl: form,
    confirmText: plan ? 'Save Plan' : 'Create Plan',
    onConfirm: async () => {
      const payload = {
        name: form.querySelector('#plName').value.trim(),
        slug: form.querySelector('#plSlug').value.trim(),
        price: Number(form.querySelector('#plPrice').value || 0),
        currency: form.querySelector('#plCurrency').value.trim() || 'INR',
        cycle: form.querySelector('#plCycle').value.trim() || 'month',
        daily_limit: Number(form.querySelector('#plLimit').value || 0),
        doc_convert_enabled: form.querySelector('#plDocConvEnabled').checked,
        doc_convert_limit: Number(form.querySelector('#plDocConvLimit').value ?? 0),
        career_limit: Number(form.querySelector('#plCareerLimit').value ?? 10),
        mindmap_limit: Number(form.querySelector('#plMindmapLimit').value ?? 0),
        qpaper_limit: Number(form.querySelector('#plQpaperLimit').value ?? 0),
        description: form.querySelector('#plDesc').value.trim(),
        features: form.querySelector('#plFeatures').value,
        active: form.querySelector('#plActive').checked,
      };
      if (plan) await api(`/api/admin/plans/${plan.slug}`, 'PUT', payload);
      else await api('/api/admin/plans', 'POST', payload);
      toast(plan ? 'Plan updated.' : 'Plan created.', 'success');
      await loadAllData();
      return true;
    },
  });
}
$('addPlanBtn').onclick = () => openPlanModal(null);

function renderPaymentFormOptions() {
  $('payUser').innerHTML = S.users.map(u => `<option value="${esc(u.id)}">${esc(u.name || u.email)} (${esc(u.email)})</option>`).join('');
  $('payPlan').innerHTML = S.plans.map(p => `<option value="${esc(p.slug)}">${esc(p.name)} (${esc(fmtMoney(p.price, p.currency))})</option>`).join('');
}

$('paymentForm').onsubmit = async e => {
  e.preventDefault();
  try {
    const exp = $('payExpires').value;
    await api('/api/admin/payments', 'POST', {
      user_id: $('payUser').value,
      plan_slug: $('payPlan').value,
      amount: Number($('payAmount').value || 0),
      currency: $('payCurrency').value.trim() || 'INR',
      status: $('payStatus').value,
      expires_at: exp ? new Date(exp + 'T23:59:59Z').toISOString() : null,
      note: $('payNote').value.trim(),
    });
    $('payAmount').value = '';
    $('payNote').value = '';
    toast('Payment saved and user plan updated.', 'success');
    await loadAllData();
  } catch (err) {
    toast(err.message, 'error');
  }
};

function renderPayments() {
  const tbody = $('paymentsTbody');
  tbody.innerHTML = '';
  if (!S.payments.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="muted">No payment records yet.</td></tr>';
    return;
  }
  S.payments.forEach(p => {
    const cls = p.status === 'paid' ? 'good' : (p.status === 'pending' ? 'warn' : (p.status === 'failed' || p.status === 'expired' ? 'bad' : ''));
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="small muted">${esc(fmtDate(p.created_at))}</td>
      <td><strong>${esc(p.user_name || 'User')}</strong><div class="small muted">${esc(p.user_email)}</div></td>
      <td><span class="pill">${esc(p.plan_slug)}</span></td>
      <td><strong>${esc(fmtMoney(p.amount, p.currency))}</strong></td>
      <td><span class="pill ${cls}">${esc(p.status)}</span></td>
      <td class="small muted">${esc(p.note || '—')}</td>
      <td><div class="action-cell"></div></td>
    `;
    const cell = tr.querySelector('.action-cell');
    const togglePaid = Object.assign(document.createElement('button'), { className: 'btn sm', textContent: p.status === 'paid' ? 'Mark Pending' : 'Mark Paid' });
    togglePaid.onclick = async () => {
      try {
        await api(`/api/admin/payments/${p.id}`, 'PATCH', { status: p.status === 'paid' ? 'pending' : 'paid' });
        toast('Payment status updated.', 'success');
        loadAllData();
      } catch (err) { toast(err.message, 'error'); }
    };
    const del = Object.assign(document.createElement('button'), { className: 'btn sm danger-outline', textContent: 'Delete' });
    del.onclick = () => openModal({
      title: 'Delete payment record?',
      contentEl: 'This removes the record from the payment ledger.',
      confirmText: 'Delete',
      danger: true,
      onConfirm: async () => {
        await api(`/api/admin/payments/${p.id}`, 'DELETE');
        toast('Payment deleted.', 'success');
        await loadAllData();
        return true;
      },
    });
    cell.append(togglePaid, del);
    tbody.appendChild(tr);
  });
}

/* ---------- Maintenance Mode (Website / App ON & OFF) ---------- */
function renderMaintenanceUI(preserveInputs = false) {
  if (!S.settings) return;
  const isOff = !!S.settings.maintenance_mode;
  const msg = S.settings.maintenance_message || 'We are currently performing scheduled maintenance and repairs. Please check back shortly.';

  if ($('maintCard')) $('maintCard').classList.toggle('is-off', isOff);
  if ($('maintStatusBadge')) {
    $('maintStatusBadge').className = 'pill ' + (isOff ? 'bad' : 'good');
    $('maintStatusBadge').textContent = isOff ? '● Maintenance ON (App OFF)' : '● Website LIVE';
  }
  if ($('siteStatusPill')) {
    $('siteStatusPill').className = 'pill ' + (isOff ? 'bad' : 'good');
    $('siteStatusPill').textContent = isOff ? '● App OFF (Repair)' : '● Site Live';
  }
  if ($('maintToggleBtn')) {
    $('maintToggleBtn').className = 'btn ' + (isOff ? 'good' : 'danger');
    $('maintToggleBtn').textContent = isOff ? 'Turn Website ON (Live)' : 'Turn Website OFF';
  }
  if ($('maintMsgInput') && (!preserveInputs || document.activeElement !== $('maintMsgInput'))) {
    $('maintMsgInput').value = msg;
  }
}

if ($('maintToggleBtn')) {
  $('maintToggleBtn').onclick = () => {
    const currentlyOff = !!(S.settings && S.settings.maintenance_mode);
    const nextOff = !currentlyOff;
    const msgText = ($('maintMsgInput')?.value || '').trim();
    openModal({
      title: nextOff ? 'Turn Website & App OFF?' : 'Bring Website & App Back Live?',
      contentEl: nextOff
        ? 'All open user devices will switch to the PANDAOX Under Maintenance screen within 2 seconds showing your custom message.'
        : 'The maintenance screen will disappear automatically on all user devices within 2 seconds.',
      confirmText: nextOff ? 'Turn OFF Now' : 'Turn ON Now',
      danger: nextOff,
      onConfirm: async () => {
        const res = await api('/api/admin/settings', 'PUT', {
          maintenance_mode: nextOff,
          maintenance_message: msgText || (S.settings?.maintenance_message || ''),
        });
        S.settings = res.settings;
        renderMaintenanceUI(false);
        renderSettingsForm();
        toast(nextOff ? 'Website turned OFF — maintenance screen is now live!' : 'Website is now back LIVE!', 'success');
        return true;
      },
    });
  };
}

if ($('saveMaintMsgBtn')) {
  $('saveMaintMsgBtn').onclick = async () => {
    const msgText = ($('maintMsgInput')?.value || '').trim();
    try {
      const res = await api('/api/admin/settings', 'PUT', { maintenance_message: msgText });
      S.settings = res.settings;
      renderMaintenanceUI(false);
      renderSettingsForm();
      toast('Maintenance message updated across all devices!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}

/* ---------- Feature Controls ---------- */
function renderSettingsCheckboxesOnly() {
  if (!S.settings) return;
  if ($('setMaintenance')) $('setMaintenance').checked = !!S.settings.maintenance_mode;
  $('setBilling').checked = !!S.settings.billing_enabled;
  $('setResume').checked = !!S.settings.resume_enabled;
  $('setCareer').checked = !!S.settings.career_advisor_enabled;
  if ($('setStudy')) $('setStudy').checked = !!S.settings.study_planner_enabled;
  if ($('setPpt')) $('setPpt').checked = S.settings.ppt_maker_enabled !== false;
  if ($('setDocs')) $('setDocs').checked = S.settings.docs_maker_enabled !== false;
  if ($('setMindmap')) $('setMindmap').checked = S.settings.mindmap_enabled !== false;
  if ($('setQpaper')) $('setQpaper').checked = S.settings.qpaper_enabled !== false;
  if ($('setQaConvert')) $('setQaConvert').checked = S.settings.qa_convert_enabled !== false;
  if ($('setRequirePolicies')) $('setRequirePolicies').checked = S.settings.require_policy_acceptance !== false;
}

function renderSettingsForm() {
  if (!S.settings) return;
  renderSettingsCheckboxesOnly();
  if ($('setMaintMsg') && document.activeElement !== $('setMaintMsg')) {
    $('setMaintMsg').value = S.settings.maintenance_message || '';
  }
  if ($('setPrivacyPolicy') && document.activeElement !== $('setPrivacyPolicy')) {
    $('setPrivacyPolicy').value = S.settings.privacy_policy || '';
  }
  if ($('setTermsPolicy') && document.activeElement !== $('setTermsPolicy')) {
    $('setTermsPolicy').value = S.settings.terms_policy || '';
  }
  $('setDailyLimit').value = S.settings.default_daily_limit ?? 20;
  if ($('setPptLimit')) $('setPptLimit').value = S.settings.ppt_default_limit ?? 5;
  if ($('setDocsLimit')) $('setDocsLimit').value = S.settings.docs_default_limit ?? 10;
  if ($('setCareerLimit')) $('setCareerLimit').value = S.settings.career_default_limit ?? 10;
  if ($('setMindmapLimit')) $('setMindmapLimit').value = S.settings.mindmap_default_limit ?? 10;
  if ($('setQpaperLimit')) $('setQpaperLimit').value = S.settings.qpaper_default_limit ?? 10;
  $('setBillingNotice').value = S.settings.billing_notice || '';
  $('setResumeInstr').value = S.settings.resume_instructions || '';
}

$('settingsForm').onsubmit = async e => {
  e.preventDefault();
  try {
    const res = await api('/api/admin/settings', 'PUT', {
      maintenance_mode: $('setMaintenance') ? $('setMaintenance').checked : false,
      maintenance_message: $('setMaintMsg') ? $('setMaintMsg').value.trim() : '',
      billing_enabled: $('setBilling').checked,
      resume_enabled: $('setResume').checked,
      career_advisor_enabled: $('setCareer').checked,
      study_planner_enabled: $('setStudy') ? $('setStudy').checked : true,
      ppt_maker_enabled: $('setPpt') ? $('setPpt').checked : true,
      docs_maker_enabled: $('setDocs') ? $('setDocs').checked : true,
      mindmap_enabled: $('setMindmap') ? $('setMindmap').checked : true,
      qpaper_enabled: $('setQpaper') ? $('setQpaper').checked : true,
      qa_convert_enabled: $('setQaConvert') ? $('setQaConvert').checked : true,
      default_daily_limit: Number($('setDailyLimit').value || 20),
      ppt_default_limit: $('setPptLimit') ? Number($('setPptLimit').value) : 5,
      docs_default_limit: $('setDocsLimit') ? Number($('setDocsLimit').value) : 10,
      career_default_limit: $('setCareerLimit') ? Number($('setCareerLimit').value) : 10,
      mindmap_default_limit: $('setMindmapLimit') ? Number($('setMindmapLimit').value) : 10,
      qpaper_default_limit: $('setQpaperLimit') ? Number($('setQpaperLimit').value) : 10,
      billing_notice: $('setBillingNotice').value.trim(),
      resume_instructions: $('setResumeInstr').value.trim(),
    });
    S.settings = res.settings;
    renderMaintenanceUI(false);
    toast('Feature controls saved and synced live!', 'success');
    loadAllData();
  } catch (err) {
    toast(err.message, 'error');
  }
};

/* ---------- Smart Career Path Knowledge Advisor ---------- */
function renderCareers() {
  const grid = $('careersGrid');
  grid.innerHTML = '';
  if (!S.careers.length) {
    grid.innerHTML = '<div class="muted small">No career roles yet. Click "+ Add Career Role" to create one.</div>';
    return;
  }
  S.careers.forEach(c => {
    const card = document.createElement('div');
    card.className = 'item-card';
    card.innerHTML = `
      <div class="card-head">
        <h4>${esc(c.title)}</h4>
        <span class="pill ${c.active ? 'good' : 'warn'}">${c.active ? 'Active' : 'Hidden'}</span>
      </div>
      <div class="small muted">${esc(c.category)} · ${(c.skills || []).length} skills</div>
      <p class="muted small" style="margin:0">${esc(c.description)}</p>
      <div class="chip-wrap">${(c.skills || []).slice(0, 8).map(s => `<span class="chip">${esc(s)}</span>`).join('')}${(c.skills || []).length > 8 ? `<span class="chip">+${c.skills.length - 8} more</span>` : ''}</div>
      <div class="action-cell" style="margin-top:.3rem"></div>
    `;
    const actions = card.querySelector('.action-cell');
    const edit = Object.assign(document.createElement('button'), { className: 'btn sm', textContent: 'Edit' });
    edit.onclick = () => openCareerModal(c);
    const del = Object.assign(document.createElement('button'), { className: 'btn sm danger-outline', textContent: 'Delete' });
    del.onclick = () => openModal({
      title: `Delete "${c.title}"?`,
      contentEl: 'Students will no longer see this career role in the advisor.',
      confirmText: 'Delete Role',
      danger: true,
      onConfirm: async () => {
        await api(`/api/admin/careers/${c.id}`, 'DELETE');
        toast('Career role deleted.', 'success');
        await loadAllData();
        return true;
      },
    });
    actions.append(edit, del);
    grid.appendChild(card);
  });
}

function openCareerModal(career = null) {
  const form = document.createElement('div');
  form.className = 'form-stack';
  form.innerHTML = `
    <label>Role Title<input id="crTitle" value="${esc(career?.title || '')}" placeholder="Frontend Developer" required></label>
    <label>Category<input id="crCat" value="${esc(career?.category || 'Software Engineering')}"></label>
    <label>Description<textarea id="crDesc" rows="2">${esc(career?.description || '')}</textarea></label>
    <label>Required Skills (comma-separated or one per line)<textarea id="crSkills" rows="3">${esc((career?.skills || []).join(', '))}</textarea></label>
    <label>Learning Roadmap Stages (one per line)<textarea id="crRoadmap" rows="3">${esc((career?.roadmap || []).join('\n'))}</textarea></label>
    <label>Recommended Projects (one per line)<textarea id="crProjects" rows="3">${esc((career?.projects || []).join('\n'))}</textarea></label>
    <label class="switch-row"><span>Visible in Career Advisor</span><input type="checkbox" id="crActive" ${(career?.active ?? true) ? 'checked' : ''}></label>
  `;
  openModal({
    title: career ? `Edit ${career.title}` : 'Add Career Role',
    contentEl: form,
    confirmText: career ? 'Save Role' : 'Create Role',
    onConfirm: async () => {
      const payload = {
        title: form.querySelector('#crTitle').value.trim(),
        category: form.querySelector('#crCat').value.trim(),
        description: form.querySelector('#crDesc').value.trim(),
        skills: form.querySelector('#crSkills').value,
        roadmap: form.querySelector('#crRoadmap').value,
        projects: form.querySelector('#crProjects').value,
        active: form.querySelector('#crActive').checked,
      };
      if (career) await api(`/api/admin/careers/${career.id}`, 'PUT', payload);
      else await api('/api/admin/careers', 'POST', payload);
      toast(career ? 'Career role updated.' : 'Career role added.', 'success');
      await loadAllData();
      return true;
    },
  });
}
if ($('addCareerBtn')) $('addCareerBtn').onclick = () => openCareerModal(null);

/* ---------- Resumes ---------- */
function renderResumes(list) {
  $('resumeCountBadge').textContent = `${list.length} resume${list.length === 1 ? '' : 's'}`;
  const tbody = $('resumesTbody');
  tbody.innerHTML = '';
  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="muted">No resumes generated yet.</td></tr>';
    return;
  }
  list.forEach(r => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${esc(r.title)}</strong></td>
      <td>${esc(r.user_name)}<div class="small muted">${esc(r.user_email)}</div></td>
      <td>${esc(r.target_role)}</td>
      <td class="small muted">${esc(r.provider)}</td>
      <td>${esc(fmtBytes(r.size_bytes))}</td>
      <td class="small muted">${esc(fmtDate(r.created_at))}</td>
      <td><button type="button" class="btn sm danger-outline">Delete</button></td>
    `;
    tr.querySelector('button').onclick = () => openModal({
      title: 'Delete generated resume?',
      contentEl: `Remove "${r.title}" from ${r.user_email}?`,
      confirmText: 'Delete',
      danger: true,
      onConfirm: async () => {
        await api(`/api/admin/resumes/${r.id}`, 'DELETE');
        toast('Resume deleted.', 'success');
        await loadAllData();
        return true;
      },
    });
    tbody.appendChild(tr);
  });
}

/* ---------- Settings ---------- */
$('saveApiBaseBtn').onclick = () => {
  setApiBase($('settingsApiBase').value);
  checkHealth();
  loadAllData();
  toast('Backend API URL saved.', 'success');
};
$('testHealthBtn').onclick = checkHealth;

if ($('policySettingsForm')) {
  $('policySettingsForm').onsubmit = async e => {
    e.preventDefault();
    const btn = $('savePoliciesBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await api('/api/admin/settings', 'PUT', {
        require_policy_acceptance: $('setRequirePolicies').checked,
        privacy_policy: $('setPrivacyPolicy').value.trim(),
        terms_policy: $('setTermsPolicy').value.trim(),
      });
      S.settings = res.settings;
      renderSettingsForm();
      toast('Privacy Policy & Terms saved and synced live!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  };
}

/* ---------- Boot ---------- */
(async () => {
  $('loginApiBase').value = S.apiBase;
  if (!S.token || !S.apiBase) return clearAdminSession();
  try {
    const d = await api('/api/admin/me');
    showAdmin(d.admin.email);
  } catch {
    clearAdminSession();
  }
})();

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
};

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

/* ---------- Load All ---------- */
async function loadAllData() {
  try {
    // Fetch sequentially to stay rock-solid across TLS connection pools (including macOS LibreSSL).
    const ov = await api('/api/admin/overview');
    S.settings = ov.settings;
    renderOverview(ov);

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
    renderSettingsForm();

    const careers = await api('/api/admin/careers');
    S.careers = careers.careers || [];
    renderCareers();

    const resumes = await api('/api/admin/resumes');
    renderResumes(resumes.resumes || []);
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* ---------- Overview ---------- */
function renderOverview(ov) {
  const k = ov.kpis;
  const kpis = [
    { label: 'Total Users', val: k.total_users, sub: `${k.online_users} online · ${k.suspended_users} suspended` },
    { label: 'Total Storage', val: fmtBytes(k.total_storage_bytes), sub: `${k.total_chats} chats · ${k.total_resumes} resumes` },
    { label: 'Conversations Today', val: k.messages_today, sub: `${k.total_messages} total messages` },
    { label: 'Recorded Revenue', val: fmtMoney(k.total_revenue, 'INR'), sub: `${k.active_plans} active plans` },
    { label: 'Career Roles', val: k.total_careers, sub: 'Advisor knowledge base' },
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
    { key: 'career_advisor_enabled', label: 'Career & Skill Advisor', sub: 'Smart Career Path Knowledge Advisor' },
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
    tbody.innerHTML = '<tr><td colspan="8" class="muted">No users found.</td></tr>';
    return;
  }

  filtered.forEach(u => {
    const tr = document.createElement('tr');
    const payClass = u.payment_status === 'paid' ? 'good' : (u.payment_status === 'pending' ? 'warn' : (u.payment_status === 'failed' || u.payment_status === 'expired' ? 'bad' : ''));
    const statusPill = u.status === 'suspended' ? '<span class="pill bad">Suspended</span>' : '<span class="pill good">Active</span>';
    const onlinePill = u.is_online ? '<span class="pill accent">Online</span>' : '<span class="pill">Offline</span>';
    tr.innerHTML = `
      <td><strong>${esc(u.name || 'Unnamed')}</strong><div class="muted small">${esc(u.email)} · ${esc(u.auth_provider)}</div></td>
      <td>${statusPill} ${onlinePill}</td>
      <td><span class="pill">${esc(u.plan_slug)}</span> <span class="pill ${payClass}">${esc(u.payment_status)}</span></td>
      <td>${u.is_unlimited ? '<span class="pill good">∞ Unlimited</span><div class="muted small">' + u.used_today + ' used today</div>' : `${u.used_today} / <strong>${u.effective_daily_limit}</strong>${u.daily_limit_override !== null && u.daily_limit_override !== undefined ? ' <span class="pill accent">custom</span>' : ''}`}</td>
      <td>${u.chats_count} / ${u.messages_count}<div class="muted small">${u.resumes_count} resume(s)</div></td>
      <td><strong>${esc(fmtBytes(u.storage_bytes))}</strong><div class="muted small">chats ${esc(fmtBytes(u.chat_storage_bytes))}</div></td>
      <td class="small muted">${esc(fmtDate(u.last_logout_at))}</td>
      <td><div class="action-cell"></div></td>
    `;
    const cell = tr.querySelector('.action-cell');
    const editBtn = Object.assign(document.createElement('button'), { className: 'btn sm', textContent: 'Edit' });
    editBtn.onclick = () => openEditUserModal(u);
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
    cell.append(editBtn, unlimBtn, outBtn, delBtn);
    tbody.appendChild(tr);
  });
}

function openEditUserModal(u) {
  const form = document.createElement('div');
  form.className = 'form-stack';
  const planOptions = S.plans.map(p => `<option value="${esc(p.slug)}" ${u.plan_slug === p.slug ? 'selected' : ''}>${esc(p.name)} (${p.daily_limit}/day)</option>`).join('');
  form.innerHTML = `
    <label>Name<input id="euName" value="${esc(u.name)}"></label>
    <label class="switch-row">
      <span><strong>Unlimited Access (∞)</strong><br><small class="muted">No daily limit and no 2-question-per-chat limit.</small></span>
      <input type="checkbox" id="euUnlimited" ${u.is_unlimited ? 'checked' : ''}>
    </label>
    <label>Plan<select id="euPlan">${planOptions || `<option value="${esc(u.plan_slug)}">${esc(u.plan_slug)}</option>`}</select></label>
    <label>Custom Daily Conversation Limit (leave blank to use plan default)
      <input id="euLimit" type="number" min="0" placeholder="Plan default (${u.is_unlimited ? 'Unlimited' : u.effective_daily_limit})" value="${u.daily_limit_override ?? ''}">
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
  openModal({
    title: `Edit ${u.email}`,
    contentEl: form,
    confirmText: 'Update User',
    onConfirm: async () => {
      const limitVal = form.querySelector('#euLimit').value.trim();
      const expVal = form.querySelector('#euExp').value;
      await api(`/api/admin/users/${u.id}`, 'PATCH', {
        name: form.querySelector('#euName').value.trim(),
        is_unlimited: form.querySelector('#euUnlimited').checked,
        plan_slug: form.querySelector('#euPlan').value,
        daily_limit_override: limitVal === '' ? null : Number(limitVal),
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
      <div class="pill accent">${p.daily_limit} conversations / day</div>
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
    </div>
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

/* ---------- Feature Controls ---------- */
function renderSettingsForm() {
  if (!S.settings) return;
  $('setBilling').checked = !!S.settings.billing_enabled;
  $('setResume').checked = !!S.settings.resume_enabled;
  $('setCareer').checked = !!S.settings.career_advisor_enabled;
  $('setDailyLimit').value = S.settings.default_daily_limit ?? 20;
  $('setBillingNotice').value = S.settings.billing_notice || '';
  $('setResumeInstr').value = S.settings.resume_instructions || '';
}

$('settingsForm').onsubmit = async e => {
  e.preventDefault();
  try {
    const res = await api('/api/admin/settings', 'PUT', {
      billing_enabled: $('setBilling').checked,
      resume_enabled: $('setResume').checked,
      career_advisor_enabled: $('setCareer').checked,
      default_daily_limit: Number($('setDailyLimit').value || 20),
      billing_notice: $('setBillingNotice').value.trim(),
      resume_instructions: $('setResumeInstr').value.trim(),
    });
    S.settings = res.settings;
    toast('Feature controls saved and applied live!', 'success');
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
$('addCareerBtn').onclick = () => openCareerModal(null);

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

const $ = (id) => document.getElementById(id);

let currentUser = null;
let pendingEmail = '';
let activeTab = 'reports';
let reportStatusFilter = '';
let reportTypeFilter = '';

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function formatDate(ts) {
  if (!ts) return '';
  return new Date(Number(ts)).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

async function apiRequest(url, method = 'GET', payload) {
  const opts = {
    method,
    credentials: 'include',
    headers: { 'X-Requested-With': 'CampusSwap' }
  };
  if (payload !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(payload);
  }
  const res = await fetch(csApiUrl(url), opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Request failed. Please try again.');
  }
  return data;
}

async function refreshBadges() {
  const mb = $('unread-badge');
  const nb = $('notif-badge');
  if (!currentUser) {
    mb.hidden = true;
    nb.hidden = true;
    return;
  }
  try {
    const [t, n] = await Promise.all([
      apiRequest('/api/threads').catch(() => ({ totalUnread: 0 })),
      apiRequest('/api/notifications?filter=unread').catch(() => ({ unreadCount: 0 }))
    ]);
    mb.textContent = String(t.totalUnread || 0);
    mb.hidden = !t.totalUnread;
    nb.textContent = String(n.unreadCount || 0);
    nb.hidden = !n.unreadCount;
  } catch {
    // Ignore transient badge errors
  }
}

function renderAuthState() {
  if (!currentUser) {
    $('signin-btn').hidden = false;
    $('user-pill').hidden = true;
    $('admin-signin-gate').hidden = false;
    $('admin-forbidden-gate').hidden = true;
    $('admin-shell').hidden = true;
    return;
  }

  $('signin-btn').hidden = true;
  $('user-pill').hidden = false;
  $('user-avatar').textContent = (currentUser.name || 'S')[0].toUpperCase();
  $('user-name').textContent = currentUser.name;

  if (!currentUser.isAdmin) {
    $('admin-signin-gate').hidden = true;
    $('admin-forbidden-gate').hidden = false;
    $('forbidden-email').textContent = currentUser.email;
    $('admin-shell').hidden = true;
    return;
  }

  $('admin-signin-gate').hidden = true;
  $('admin-forbidden-gate').hidden = true;
  $('admin-shell').hidden = false;
}

function renderStats(stats) {
  $('admin-stats-grid').innerHTML = `
    <article class="stat-card">
      <span class="stat-label">Registered Students</span>
      <strong class="stat-value">${stats.usersTotal}</strong>
      <small>${stats.usersSuspended} suspended</small>
    </article>
    <article class="stat-card">
      <span class="stat-label">Listings</span>
      <strong class="stat-value">${stats.listingsActive} active</strong>
      <small>${stats.listingsHidden} hidden · ${stats.listingsRemoved} removed · ${stats.listingsSold} sold</small>
    </article>
    <article class="stat-card">
      <span class="stat-label">Safety Reports</span>
      <strong class="stat-value">${stats.reportsPending} pending</strong>
      <small>${stats.reportsReviewed} reviewed · ${stats.reportsResolved} resolved (${stats.reportsTotal} total)</small>
    </article>
  `;
}

function renderReports(reports) {
  const el = $('admin-reports-list');
  if (!reports.length) {
    el.innerHTML = `
      <div class="empty-state">
        <p><strong>No reports match this filter.</strong></p>
        <p>Submitted listing and user reports will appear here for moderation.</p>
      </div>
    `;
    return;
  }

  el.innerHTML = reports
    .map((r) => {
      const targetInfo =
        r.targetType === 'listing' && r.listing
          ? `Listing: <a href="/browse?q=${encodeURIComponent(r.listing.title)}"><strong>${esc(r.listing.title)}</strong></a> <span class="status-pill status-${esc(r.listing.status)}">${esc(r.listing.status)}</span>`
          : r.reportedUser
            ? `User: <a href="/profile?id=${r.reportedUser.id}"><strong>${esc(r.reportedUser.name)}</strong></a> (${esc(r.reportedUser.email)})`
            : 'Target removed';

      const listingButtons =
        r.listing && r.listing.status !== 'removed'
          ? `<button type="button" class="btn-danger" data-remove-listing="${r.listing.id}">Remove listing</button>`
          : r.listing && r.listing.status === 'removed'
            ? `<button type="button" class="btn-outline" data-restore-listing="${r.listing.id}">Restore listing</button>`
            : '';

      const userButtons =
        r.reportedUser && !r.reportedUser.isAdmin
          ? r.reportedUser.isBanned
            ? `<button type="button" class="btn-outline" data-unsuspend-user="${r.reportedUser.id}">Unsuspend account</button>`
            : `<button type="button" class="btn-danger" data-suspend-user="${r.reportedUser.id}">Suspend account</button>`
          : '';

      return `
        <article class="admin-item-card">
          <div class="admin-card-head">
            <div class="admin-card-badges">
              <span class="status-pill status-${esc(r.status.toLowerCase())}">${esc(r.status)}</span>
              <span class="detail-tag">${r.targetType === 'listing' ? 'Listing Report' : 'User Report'}</span>
              ${r.reportedUser?.isBanned ? '<span class="status-pill status-removed">Suspended</span>' : ''}
            </div>
            <small>${esc(formatDate(r.createdAt))}</small>
          </div>
          <p class="admin-target-line">${targetInfo}</p>
          <p class="admin-reason"><strong>Reason:</strong> ${esc(r.reason)}</p>
          ${r.details ? `<p class="admin-details">${esc(r.details)}</p>` : ''}
          <p class="admin-meta-line">
            Reported by <strong>${esc(r.reporter.name)}</strong> (${esc(r.reporter.email)})
            ${r.reviewerName ? ` · Last updated by ${esc(r.reviewerName)}` : ''}
          </p>
          <div class="admin-card-actions">
            ${r.status !== 'Reviewed' ? `<button type="button" class="btn-outline" data-report-status="${r.id}:Reviewed">Mark Reviewed</button>` : ''}
            ${r.status !== 'Resolved' ? `<button type="button" class="btn-sun" data-report-status="${r.id}:Resolved">Mark Resolved</button>` : ''}
            ${listingButtons}
            ${userButtons}
          </div>
        </article>
      `;
    })
    .join('');
}

function renderListingsTable(listings) {
  const el = $('admin-listings-list');
  if (!listings.length) {
    el.innerHTML = '<div class="empty-state"><p>No listings found.</p></div>';
    return;
  }

  el.innerHTML = listings
    .map(
      (l) => `
      <article class="admin-item-card">
        <div class="admin-card-head">
          <div class="admin-card-badges">
            <span class="status-pill status-${esc(l.status)}">${esc(l.status)}</span>
            <span class="detail-tag">${esc(l.cat)}</span>
            <span class="detail-tag">${l.deal === 'Sell' ? `₹${esc(l.price)}` : esc(l.deal)}</span>
          </div>
          <small>${l.reportCount} ${l.reportCount === 1 ? 'report' : 'reports'}</small>
        </div>
        <p class="admin-target-line"><strong>${esc(l.title)}</strong></p>
        <p class="admin-meta-line">
          Seller: <a href="/profile?id=${l.sellerId}"><strong>${esc(l.seller)}</strong></a> · ${esc(formatDate(l.createdAt))}
        </p>
        <div class="admin-card-actions">
          ${
            l.status !== 'removed' && l.status !== 'hidden'
              ? `
                ${l.status !== 'active' ? `<button type="button" class="btn-outline" data-listing-status="${l.id}:Available">Set Available</button>` : ''}
                ${l.status !== 'sold' ? `<button type="button" class="btn-outline" data-listing-status="${l.id}:Sold">Mark Sold Out</button>` : ''}
                <button type="button" class="btn-danger" data-remove-listing="${l.id}">Remove listing</button>
              `
              : `<button type="button" class="btn-outline" data-restore-listing="${l.id}">Restore to Browse</button>`
          }
        </div>
      </article>
    `
    )
    .join('');
}

function renderUsersTable(users) {
  const el = $('admin-users-list');
  if (!users.length) {
    el.innerHTML = '<div class="empty-state"><p>No registered students yet.</p></div>';
    return;
  }

  el.innerHTML = users
    .map(
      (u) => `
      <article class="admin-item-card">
        <div class="admin-card-head">
          <div class="admin-card-badges">
            <strong><a href="/profile?id=${u.id}">${esc(u.name)}</a></strong>
            ${u.isAdmin ? '<span class="new-pill">Admin</span>' : ''}
            ${u.isBanned ? '<span class="status-pill status-removed">Suspended</span>' : '<span class="status-pill status-active">Active</span>'}
          </div>
          <small>${u.activeListings} active listings · ${u.reportCount} reports</small>
        </div>
        <p class="admin-meta-line">${esc(u.email)}${u.course ? ` · ${esc(u.course)}` : ''}</p>
        ${
          !u.isAdmin
            ? `<div class="admin-card-actions">
                ${
                  u.isBanned
                    ? `<button type="button" class="btn-outline" data-unsuspend-user="${u.id}">Unsuspend account</button>`
                    : `<button type="button" class="btn-danger" data-suspend-user="${u.id}">Suspend account</button>`
                }
              </div>`
            : ''
        }
      </article>
    `
    )
    .join('');
}

async function loadAdminData() {
  if (!currentUser?.isAdmin) return;

  const params = new URLSearchParams();
  if (reportStatusFilter) params.set('status', reportStatusFilter);
  if (reportTypeFilter) params.set('type', reportTypeFilter);

  const [statsData, reportsData, listingsData, usersData] = await Promise.all([
    apiRequest('/api/admin/stats'),
    apiRequest(`/api/admin/reports?${params.toString()}`),
    apiRequest('/api/admin/listings'),
    apiRequest('/api/admin/users')
  ]);

  renderStats(statsData.stats);
  renderReports(reportsData.reports);
  renderListingsTable(listingsData.listings);
  renderUsersTable(usersData.users);
  await refreshBadges();
}

async function loadSession() {
  try {
    const data = await apiRequest('/api/auth/me');
    currentUser = data.user || null;
  } catch {
    currentUser = null;
  }
  renderAuthState();
  await refreshBadges();
  if (currentUser?.isAdmin) {
    await loadAdminData();
  }
}

function showAuthStep(step, delivery = 'terminal') {
  $('auth-request-error').hidden = true;
  $('auth-verify-error').hidden = true;
  if (step === 'verify') {
    $('auth-request-form').hidden = true;
    $('auth-verify-form').hidden = false;
    $('auth-target-email').textContent = pendingEmail;
    $('auth-dev-banner').hidden = delivery === 'email';
    $('auth-verify-note').innerHTML =
      delivery === 'email'
        ? `We emailed a 6-digit OTP to <strong>${esc(pendingEmail)}</strong>. Enter it below within 10 minutes.`
        : `Generated a 6-digit OTP for <strong>${esc(pendingEmail)}</strong> (valid for 10 minutes).`;
    $('auth-code').value = '';
    $('auth-code').focus();
  } else {
    $('auth-verify-form').hidden = true;
    $('auth-request-form').hidden = false;
  }
}

function openAuthDialog() {
  showAuthStep('request');
  $('auth-dialog').showModal();
  $('auth-name').focus();
}

function handleAdminActionClick(e) {
  const statusBtn = e.target.closest('[data-report-status]');
  if (statusBtn) {
    const [id, status] = statusBtn.dataset.reportStatus.split(':');
    apiRequest(`/api/admin/reports/${id}`, 'PATCH', { status })
      .then(loadAdminData)
      .catch((err) => alert(err.message));
    return;
  }

  const listingStatusBtn = e.target.closest('[data-listing-status]');
  if (listingStatusBtn) {
    const [id, status] = listingStatusBtn.dataset.listingStatus.split(':');
    apiRequest(`/api/listings/${id}/status`, 'PATCH', { status })
      .then(loadAdminData)
      .catch((err) => alert(err.message));
    return;
  }

  const removeBtn = e.target.closest('[data-remove-listing]');
  if (removeBtn) {
    apiRequest(`/api/admin/listings/${removeBtn.dataset.removeListing}/remove`, 'POST')
      .then(loadAdminData)
      .catch((err) => alert(err.message));
    return;
  }

  const restoreBtn = e.target.closest('[data-restore-listing]');
  if (restoreBtn) {
    apiRequest(`/api/admin/listings/${restoreBtn.dataset.restoreListing}/restore`, 'POST')
      .then(loadAdminData)
      .catch((err) => alert(err.message));
    return;
  }

  const suspendBtn = e.target.closest('[data-suspend-user]');
  if (suspendBtn) {
    if (!window.confirm('Suspend this student account and hide their active listings?')) return;
    apiRequest(`/api/admin/users/${suspendBtn.dataset.suspendUser}/suspend`, 'POST')
      .then(loadAdminData)
      .catch((err) => alert(err.message));
    return;
  }

  const unsuspendBtn = e.target.closest('[data-unsuspend-user]');
  if (unsuspendBtn) {
    apiRequest(`/api/admin/users/${unsuspendBtn.dataset.unsuspendUser}/unsuspend`, 'POST')
      .then(loadAdminData)
      .catch((err) => alert(err.message));
  }
}

function wireEvents() {
  $('signin-btn').addEventListener('click', openAuthDialog);
  $('gate-signin-btn').addEventListener('click', openAuthDialog);
  $('close-auth-modal').addEventListener('click', () => $('auth-dialog').close());
  $('auth-back-btn').addEventListener('click', () => showAuthStep('request'));

  $('theme-toggle').addEventListener('click', () => {
    const root = document.documentElement;
    const current = root.getAttribute('data-theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = current ? current === 'dark' : prefersDark;
    root.setAttribute('data-theme', isDark ? 'light' : 'dark');
  });

  $('auth-request-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('auth-request-submit');
    const name = $('auth-name').value.trim();
    const email = $('auth-email').value.trim();
    $('auth-request-error').hidden = true;
    btn.disabled = true;
    btn.textContent = 'Sending...';

    try {
      const data = await apiRequest('/api/auth/request', 'POST', { name, email });
      pendingEmail = email.toLowerCase();
      showAuthStep('verify', data.delivery || 'terminal');
    } catch (err) {
      $('auth-request-error').textContent = err.message;
      $('auth-request-error').hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send 6-digit code';
    }
  });

  $('auth-verify-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('auth-verify-submit');
    const code = $('auth-code').value.trim();
    $('auth-verify-error').hidden = true;
    btn.disabled = true;
    btn.textContent = 'Verifying...';

    try {
      const data = await apiRequest('/api/auth/verify', 'POST', { email: pendingEmail, code });
      currentUser = data.user;
      renderAuthState();
      $('auth-dialog').close();
      $('auth-request-form').reset();
      $('auth-verify-form').reset();
      await loadSession();
    } catch (err) {
      $('auth-verify-error').textContent = err.message;
      $('auth-verify-error').hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Verify and sign in';
    }
  });

  $('signout-btn').addEventListener('click', async () => {
    try {
      await apiRequest('/api/auth/logout', 'POST');
    } finally {
      currentUser = null;
      renderAuthState();
      await refreshBadges();
    }
  });

  document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.adminTab;
      document.querySelectorAll('[data-admin-tab]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      $('admin-reports-panel').hidden = activeTab !== 'reports';
      $('admin-listings-panel').hidden = activeTab !== 'listings';
      $('admin-users-panel').hidden = activeTab !== 'users';
    });
  });

  $('report-status-filters').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rstatus]');
    if (!btn) return;
    reportStatusFilter = btn.dataset.rstatus;
    $('report-status-filters').querySelectorAll('[data-rstatus]').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    loadAdminData();
  });

  $('report-type-filters').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rtype]');
    if (!btn) return;
    reportTypeFilter = btn.dataset.rtype;
    $('report-type-filters').querySelectorAll('[data-rtype]').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    loadAdminData();
  });

  $('admin-refresh-btn').addEventListener('click', loadAdminData);
  $('admin-reports-list').addEventListener('click', handleAdminActionClick);
  $('admin-listings-list').addEventListener('click', handleAdminActionClick);
  $('admin-users-list').addEventListener('click', handleAdminActionClick);
}

wireEvents();
loadSession();

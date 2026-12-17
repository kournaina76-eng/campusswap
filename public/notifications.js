const $ = (id) => document.getElementById(id);

let currentUser = null;
let pendingEmail = '';
let activeFilter = 'all';
let notifications = [];
let pollTimer = null;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function getTypeIcon(type) {
  if (type === 'message') return '💬';
  if (type === 'listing_saved') return '♥';
  return '🏷️';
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

function updateBadges(notifCount, msgCount) {
  const nb = $('notif-badge');
  nb.textContent = String(notifCount || 0);
  nb.hidden = !notifCount;

  const mb = $('unread-badge');
  if (mb && msgCount !== undefined) {
    mb.textContent = String(msgCount || 0);
    mb.hidden = !msgCount;
  }
}

function renderAuthHeader() {
  const adminLink = $('admin-nav-link');
  if (currentUser) {
    $('signin-btn').hidden = true;
    $('user-pill').hidden = false;
    $('user-avatar').textContent = (currentUser.name || 'S')[0].toUpperCase();
    $('user-name').textContent = currentUser.name;
    if (adminLink) adminLink.hidden = !currentUser.isAdmin;
    $('notif-signin-gate').hidden = true;
    $('notif-shell').hidden = false;
  } else {
    $('signin-btn').hidden = false;
    $('user-pill').hidden = true;
    if (adminLink) adminLink.hidden = true;
    $('notif-signin-gate').hidden = false;
    $('notif-shell').hidden = true;
    updateBadges(0, 0);
  }
}

function renderNotifications(unreadCount) {
  $('notif-summary').textContent = `${unreadCount} unread`;
  $('mark-all-read-btn').disabled = unreadCount === 0;
  updateBadges(unreadCount);

  if (!notifications.length) {
    $('notif-list').innerHTML = `
      <div class="empty-state">
        <p><strong>${activeFilter === 'unread' ? 'No unread notifications.' : 'No notifications yet.'}</strong></p>
        <p>${
          activeFilter === 'unread'
            ? 'You are all caught up!'
            : 'When you receive a new message or get activity on your listings, it will appear here.'
        }</p>
      </div>
    `;
    return;
  }

  $('notif-list').innerHTML = notifications
    .map(
      (n) => `
      <article class="notif-card ${n.isRead ? '' : 'unread'}" data-notif-id="${n.id}">
        <div class="notif-icon" aria-hidden="true">${getTypeIcon(n.type)}</div>
        <div class="notif-body">
          <div class="notif-top">
            <strong>${esc(n.title)}</strong>
            ${!n.isRead ? '<span class="new-pill">New</span>' : ''}
            <small>${esc(n.timeAgo)}</small>
          </div>
          ${n.body ? `<p class="notif-text">${esc(n.body)}</p>` : ''}
          <div class="notif-actions">
            <a href="${esc(n.link || '/')}" class="notif-open-link" data-open-id="${n.id}">Open →</a>
            ${
              !n.isRead
                ? `<button type="button" class="btn-ghost" data-read-id="${n.id}">Mark as read</button>`
                : ''
            }
          </div>
        </div>
      </article>
    `
    )
    .join('');
}

async function fetchNotifications() {
  if (!currentUser) return;
  try {
    const [notifData, threadData] = await Promise.all([
      apiRequest(`/api/notifications?filter=${encodeURIComponent(activeFilter)}`),
      apiRequest('/api/threads').catch(() => ({ totalUnread: 0 }))
    ]);
    notifications = notifData.notifications || [];
    updateBadges(notifData.unreadCount || 0, threadData.totalUnread || 0);
    renderNotifications(notifData.unreadCount || 0);
  } catch {
    // Ignore transient poll errors
  }
}

async function markAsRead(id) {
  const data = await apiRequest(`/api/notifications/${id}/read`, 'PATCH');
  await fetchNotifications();
  return data;
}

async function markAllAsRead() {
  await apiRequest('/api/notifications/read-all', 'POST');
  await fetchNotifications();
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(fetchNotifications, 5000);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function loadSession() {
  try {
    const data = await apiRequest('/api/auth/me');
    currentUser = data.user || null;
  } catch {
    currentUser = null;
  }
  renderAuthHeader();
  if (currentUser) {
    await fetchNotifications();
    startPolling();
  } else {
    stopPolling();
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
      renderAuthHeader();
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
      notifications = [];
      stopPolling();
      renderAuthHeader();
    }
  });

  document.querySelectorAll('[data-notif-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFilter = btn.dataset.notifFilter;
      document.querySelectorAll('[data-notif-filter]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      fetchNotifications();
    });
  });

  $('mark-all-read-btn').addEventListener('click', markAllAsRead);

  $('notif-list').addEventListener('click', async (e) => {
    const readBtn = e.target.closest('[data-read-id]');
    if (readBtn) {
      await markAsRead(Number(readBtn.dataset.readId));
      return;
    }

    const openLink = e.target.closest('[data-open-id]');
    if (openLink) {
      e.preventDefault();
      const id = Number(openLink.dataset.openId);
      const href = openLink.getAttribute('href') || '/';
      try {
        await apiRequest(`/api/notifications/${id}/read`, 'PATCH');
      } catch {
        // Navigate even if already read
      }
      window.location.href = href;
    }
  });
}

wireEvents();
loadSession();

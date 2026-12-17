const $ = (id) => document.getElementById(id);

let currentUser = null;
let pendingEmail = '';
let threads = [];
let activeThreadId = null;
let currentMessages = [];
let pollTimer = null;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function formatTime(ts) {
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatPriceLabel(listing) {
  if (!listing) return '';
  if (listing.deal === 'Free') return 'Free';
  if (listing.deal === 'Swap') return 'Swap';
  return `₹${listing.price}`;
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

function updateUnreadBadge(totalUnread, notifUnread) {
  const badge = $('unread-badge');
  badge.textContent = String(totalUnread || 0);
  badge.hidden = !totalUnread;

  const nb = $('notif-badge');
  if (nb && notifUnread !== undefined) {
    nb.textContent = String(notifUnread || 0);
    nb.hidden = !notifUnread;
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
    $('messages-signin-gate').hidden = true;
    $('messages-shell').hidden = false;
  } else {
    $('signin-btn').hidden = false;
    $('user-pill').hidden = true;
    if (adminLink) adminLink.hidden = true;
    $('messages-signin-gate').hidden = false;
    $('messages-shell').hidden = true;
    updateUnreadBadge(0, 0);
  }
}

function renderThreadList() {
  $('thread-count').textContent = `${threads.length} ${threads.length === 1 ? 'chat' : 'chats'}`;

  if (!threads.length) {
    $('thread-list').innerHTML = `
      <div class="thread-empty">
        <p><strong>No conversations yet.</strong></p>
        <p>Open <a href="/browse">Browse</a> and click <strong>Message Seller</strong> on an item to start a private chat.</p>
      </div>
    `;
    return;
  }

  $('thread-list').innerHTML = threads
    .map((t) => {
      const isActive = t.id === activeThreadId;
      const previewText = t.lastMessage
        ? `${t.lastMessage.isMine ? 'You: ' : ''}${t.lastMessage.body}`
        : 'No messages yet — say hello!';
      const timeText = t.lastMessage ? formatTime(t.lastMessage.createdAt) : '';
      const thumb = t.listing.img
        ? `<img src="${esc(csAssetUrl(t.listing.img))}" alt="" class="thread-thumb">`
        : '<span class="thread-thumb-ph">📦</span>';

      return `
        <button type="button" class="thread-item ${isActive ? 'active' : ''}" data-thread-id="${t.id}">
          ${thumb}
          <div class="thread-meta">
            <div class="thread-top-row">
              <strong>${esc(t.otherUser.name)}</strong>
              <small>${esc(timeText)}</small>
            </div>
            <div class="thread-listing-name">${esc(t.listing.title)} · ${esc(formatPriceLabel(t.listing))}</div>
            <div class="thread-bottom-row">
              <span class="thread-preview">${esc(previewText)}</span>
              ${t.unreadCount > 0 ? `<span class="thread-unread">${t.unreadCount}</span>` : ''}
            </div>
          </div>
        </button>
      `;
    })
    .join('');
}

function renderActiveMessages(scrollToBottom = false) {
  const el = $('chat-messages');
  if (!currentMessages.length) {
    el.innerHTML = '<p class="chat-no-msgs">No messages yet. Say hello or ask about the item below!</p>';
    return;
  }

  el.innerHTML = currentMessages
    .map(
      (m) => `
      <div class="chat-bubble-row ${m.isMine ? 'mine' : 'theirs'}">
        <div class="chat-bubble">
          <p>${esc(m.body).replace(/\n/g, '<br>')}</p>
          <span class="chat-time">${esc(formatTime(m.createdAt))}</span>
        </div>
      </div>
    `
    )
    .join('');

  if (scrollToBottom) {
    el.scrollTop = el.scrollHeight;
  }
}

function renderActiveHeader(thread) {
  $('chat-empty-state').hidden = true;
  $('chat-active-view').hidden = false;

  $('chat-other-avatar').textContent = (thread.otherUser.name || 'S')[0].toUpperCase();
  $('chat-other-avatar').style.background = thread.otherUser.avatarColor || '#2a3fe0';
  $('chat-other-name').innerHTML = `<a href="/profile?id=${thread.otherUser.id}" class="chat-profile-link">${esc(thread.otherUser.name)}</a>`;
  $('chat-other-role').textContent =
    thread.role === 'buyer' ? 'Seller · College email verified' : 'Buyer · College email verified';

  $('chat-listing-title').textContent = thread.listing.title;
  const isSold = thread.listing.status === 'sold';
  $('chat-listing-meta').textContent = `${isSold ? 'Sold Out · ' : ''}${formatPriceLabel(thread.listing)} · ${thread.listing.spot}`;
  $('chat-listing-link').href = `/browse?q=${encodeURIComponent(thread.listing.title)}`;
  if (thread.listing.img) {
    $('chat-listing-img').src = csAssetUrl(thread.listing.img);
    $('chat-listing-img').hidden = false;
  } else {
    $('chat-listing-img').hidden = true;
  }

  $('chat-input').disabled = isSold;
  $('chat-send-btn').disabled = isSold;
  $('chat-quick-row').hidden = isSold;
  if (isSold) {
    $('chat-send-error').textContent = 'This listing is marked Sold Out. Messaging the seller is disabled.';
    $('chat-send-error').hidden = false;
  } else {
    $('chat-send-error').hidden = true;
  }
}

async function openThread(threadId, pushHistory = true) {
  activeThreadId = Number(threadId);
  $('messages-shell').classList.add('in-room');
  $('chat-send-error').hidden = true;

  if (pushHistory) {
    const url = new URL(window.location.href);
    url.searchParams.set('thread', String(activeThreadId));
    window.history.replaceState({}, '', url.toString());
  }

  try {
    const data = await apiRequest(`/api/threads/${activeThreadId}/messages`);
    currentMessages = data.messages || [];
    renderActiveHeader(data.thread);
    renderActiveMessages(true);
    await fetchThreads();
  } catch (err) {
    $('chat-active-view').hidden = true;
    $('chat-empty-state').hidden = false;
    $('chat-empty-state').innerHTML = `<p><strong>${esc(err.message)}</strong></p>`;
  }
}

async function fetchThreads() {
  if (!currentUser) return;
  try {
    const [data, notifData] = await Promise.all([
      apiRequest('/api/threads'),
      apiRequest('/api/notifications?filter=unread').catch(() => ({ unreadCount: 0 }))
    ]);
    threads = data.threads || [];
    updateUnreadBadge(data.totalUnread || 0, notifData.unreadCount || 0);
    renderThreadList();
  } catch {
    // Ignore transient network errors during background poll
  }
}

async function pollActiveThread() {
  if (!currentUser) return;
  await fetchThreads();
  if (!activeThreadId) return;

  const lastId = currentMessages.length ? currentMessages[currentMessages.length - 1].id : 0;
  try {
    const data = await apiRequest(`/api/threads/${activeThreadId}/messages?after=${lastId}`);
    if (Array.isArray(data.messages) && data.messages.length) {
      currentMessages.push(...data.messages);
      renderActiveMessages(true);
      await fetchThreads();
    }
  } catch {
    // Ignore transient poll errors
  }
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(pollActiveThread, 3500);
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
    renderAuthHeader();
    if (currentUser) {
      await fetchThreads();
      const params = new URLSearchParams(window.location.search);
      const requestedThread = Number(params.get('thread'));
      if (requestedThread > 0) {
        await openThread(requestedThread, false);
      } else if (threads.length && window.innerWidth > 760) {
        await openThread(threads[0].id, false);
      }
      startPolling();
    }
  } catch {
    renderAuthHeader();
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

function showAuthError(elId, message) {
  const el = $(elId);
  el.textContent = message;
  el.hidden = false;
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
      showAuthError('auth-request-error', err.message);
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
      showAuthError('auth-verify-error', err.message);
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
      activeThreadId = null;
      threads = [];
      currentMessages = [];
      stopPolling();
      renderAuthHeader();
    }
  });

  $('thread-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-thread-id]');
    if (!btn) return;
    openThread(Number(btn.dataset.threadId));
  });

  $('chat-back-btn').addEventListener('click', () => {
    $('messages-shell').classList.remove('in-room');
  });

  $('chat-quick-row').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-draft]');
    if (!chip) return;
    $('chat-input').value = chip.dataset.draft;
    $('chat-input').focus();
  });

  $('chat-send-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeThreadId) return;

    const input = $('chat-input');
    const body = input.value.trim();
    if (!body) return;

    const btn = $('chat-send-btn');
    $('chat-send-error').hidden = true;
    btn.disabled = true;

    try {
      const data = await apiRequest(`/api/threads/${activeThreadId}/messages`, 'POST', { body });
      input.value = '';
      currentMessages.push(data.message);
      renderActiveMessages(true);
      await fetchThreads();
    } catch (err) {
      $('chat-send-error').textContent = err.message;
      $('chat-send-error').hidden = false;
    } finally {
      btn.disabled = false;
      input.focus();
    }
  });
}

wireEvents();
loadSession();

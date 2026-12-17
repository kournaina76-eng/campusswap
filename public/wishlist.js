const $ = (id) => document.getElementById(id);

let currentUser = null;
let pendingEmail = '';
let wishlistItems = [];

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

async function apiRequest(url, method = 'GET', payload) {
  const options = {
    method,
    credentials: 'include',
    headers: { 'X-Requested-With': 'CampusSwap' }
  };
  if (payload !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(payload);
  }
  const res = await fetch(csApiUrl(url), options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Request failed.');
  }
  return data;
}

function buildPriceMarkup(item) {
  if (item.deal === 'Free') return '<span class="deal-pill free">Free</span>';
  if (item.deal === 'Swap') return '<span class="deal-pill">Swap</span>';
  const price = Number(item.price) || 0;
  const orig = Number(item.originalPrice) || 0;
  let extra = '';
  if (orig > price && price > 0) {
    const pct = Math.round(((orig - price) / orig) * 100);
    extra = `<span class="card-was">₹${esc(orig)}</span><span class="card-save-tag">${pct}% off</span>`;
  }
  return `<span class="card-price">₹${esc(price)}</span>${extra}`;
}

function renderWishlist() {
  const gate = $('wishlist-signin-gate');
  const grid = $('wishlist-grid');
  const countEl = $('wishlist-count');

  if (!currentUser) {
    gate.hidden = false;
    grid.innerHTML = '';
    countEl.textContent = '0 saved';
    return;
  }

  gate.hidden = true;
  countEl.textContent = `${wishlistItems.length} ${wishlistItems.length === 1 ? 'item' : 'items'} saved`;

  if (!wishlistItems.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <p><strong>Your Wishlist is empty.</strong></p>
        <p>Tap the heart icon ♡ on any listing in Browse to save it here privately.</p>
        <a href="/browse" class="btn-sun browse-cta-link">Browse listings</a>
      </div>
    `;
    return;
  }

  grid.innerHTML = wishlistItems
    .map((item) => {
      const isSold = item.status === 'sold';
      const thumb = item.img
        ? `<img src="${esc(csAssetUrl(item.img))}" alt="${esc(item.title)}">`
        : '<span style="font-size:2rem">📘</span>';
      const meta = [item.condition, item.code, item.spot].filter(Boolean).map(esc).join(' · ');

      let actionButton = '';
      if (item.isOwner && isSold) {
        actionButton = `
          <div class="card-owner-actions">
            <button type="button" class="card-owner-btn relist" data-relist-wish="${item.id}">Mark Available</button>
          </div>
        `;
      } else if (isSold) {
        actionButton = '<div class="card-status-note sold">Sold Out · Unavailable</div>';
      } else if (!item.isOwner) {
        actionButton = `<button type="button" class="card-msg-btn" data-message="${item.id}">Message Seller</button>`;
      }

      return `
        <article class="item-card ${isSold ? 'is-sold' : ''}" data-browse-title="${esc(item.title)}" tabindex="0">
          <div class="card-thumb" style="background:#dbe6ff">
            ${thumb}
            ${isSold ? '<span class="sold-out-stamp" aria-label="Sold Out">SOLD OUT</span>' : ''}
            <div class="card-badges">
              ${item.isOwner ? '<span class="owner-pill">Yours</span>' : ''}
              <button type="button" class="save-btn saved" data-remove-wish="${item.id}" title="Remove from Wishlist" aria-label="Remove from Wishlist">♥</button>
            </div>
          </div>
          <div class="card-top-meta">
            <div class="card-price-row">${buildPriceMarkup(item)} ${isSold ? '<span class="listing-status-badge status-sold">Sold Out</span>' : ''}</div>
            <span class="card-cat-badge">${esc(item.cat)}</span>
          </div>
          <h3 class="card-title">${esc(item.title)}</h3>
          ${item.note ? `<p class="card-note-snippet">${esc(item.note)}</p>` : ''}
          <div class="card-meta">${meta}</div>
          <div class="card-seller">
            ${
              item.sellerId
                ? `<a href="/profile?id=${item.sellerId}" class="seller-info seller-profile-link">
                    <span class="seller-avatar" style="background:${esc(item.avatarColor || '#2a3fe0')}">${esc((item.seller || 'S')[0].toUpperCase())}</span>
                    ${esc(item.seller)}
                  </a>`
                : `<span>${esc(item.seller)}</span>`
            }
            <span>${esc(item.timeAgo)}</span>
          </div>
          ${actionButton}
        </article>
      `;
    })
    .join('');
}

async function loadWishlist() {
  if (!currentUser) {
    wishlistItems = [];
    renderWishlist();
    return;
  }
  try {
    const data = await apiRequest('/api/listings/wishlist');
    wishlistItems = Array.isArray(data.listings) ? data.listings : [];
  } catch {
    wishlistItems = [];
  }
  renderWishlist();
}

async function removeWishlistItem(listingId) {
  try {
    await apiRequest(`/api/listings/${listingId}/save`, 'DELETE');
    wishlistItems = wishlistItems.filter((item) => item.id !== listingId);
    renderWishlist();
  } catch (err) {
    alert(err.message);
  }
}

async function startConversation(listingId) {
  try {
    const data = await apiRequest('/api/threads', 'POST', { listingId });
    window.location.href = `/messages?thread=${encodeURIComponent(data.thread.id)}`;
  } catch (err) {
    alert(err.message);
  }
}

async function refreshBadges() {
  const msgBadge = $('unread-badge');
  const notifBadge = $('notif-badge');
  if (!currentUser) {
    msgBadge.hidden = true;
    notifBadge.hidden = true;
    return;
  }
  try {
    const [tData, nData] = await Promise.all([
      apiRequest('/api/threads'),
      apiRequest('/api/notifications?filter=unread')
    ]);
    const tCount = Number(tData.totalUnread) || 0;
    msgBadge.textContent = String(tCount);
    msgBadge.hidden = tCount === 0;
    const nCount = Number(nData.unreadCount) || 0;
    notifBadge.textContent = String(nCount);
    notifBadge.hidden = nCount === 0;
  } catch {
    // Ignore badge fetch failures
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
  } else {
    $('signin-btn').hidden = false;
    $('user-pill').hidden = true;
    if (adminLink) adminLink.hidden = true;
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
  await Promise.all([loadWishlist(), refreshBadges()]);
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
  $('wishlist-gate-signin').addEventListener('click', openAuthDialog);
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
    $('auth-request-error').hidden = true;
    btn.disabled = true;
    btn.textContent = 'Sending...';
    try {
      const name = $('auth-name').value.trim();
      const email = $('auth-email').value.trim();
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
    $('auth-verify-error').hidden = true;
    btn.disabled = true;
    btn.textContent = 'Verifying...';
    try {
      const data = await apiRequest('/api/auth/verify', 'POST', {
        email: pendingEmail,
        code: $('auth-code').value.trim()
      });
      currentUser = data.user;
      $('auth-dialog').close();
      renderAuthHeader();
      await Promise.all([loadWishlist(), refreshBadges()]);
    } catch (err) {
      $('auth-verify-error').textContent = err.message;
      $('auth-verify-error').hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Verify and sign in';
    }
  });

  $('signout-btn').addEventListener('click', async () => {
    await apiRequest('/api/auth/logout', 'POST');
    currentUser = null;
    wishlistItems = [];
    renderAuthHeader();
    renderWishlist();
    refreshBadges();
  });

  $('wishlist-grid').addEventListener('click', (e) => {
    if (e.target.closest('.seller-profile-link')) {
      e.stopPropagation();
      return;
    }

    const removeBtn = e.target.closest('[data-remove-wish]');
    if (removeBtn) {
      e.stopPropagation();
      removeWishlistItem(Number(removeBtn.dataset.removeWish));
      return;
    }

    const relistBtn = e.target.closest('[data-relist-wish]');
    if (relistBtn) {
      e.stopPropagation();
      apiRequest(`/api/listings/${Number(relistBtn.dataset.relistWish)}/status`, 'PATCH', {
        status: 'Available'
      })
        .then(loadWishlist)
        .catch((err) => alert(err.message));
      return;
    }

    const msgBtn = e.target.closest('[data-message]');
    if (msgBtn) {
      e.stopPropagation();
      startConversation(Number(msgBtn.dataset.message));
      return;
    }

    const card = e.target.closest('[data-browse-title]');
    if (card) {
      window.location.href = `/browse?q=${encodeURIComponent(card.dataset.browseTitle)}`;
    }
  });
}

wireEvents();
loadSession();

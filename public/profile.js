const $ = (id) => document.getElementById(id);

let currentUser = null;
let pendingEmail = '';
let loadedProfile = null;
let loadedListings = [];
let pendingThreadListingId = null;

const editDraft = {
  blob: null,
  previewUrl: '',
  existingAvatarUrl: ''
};

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function getTargetProfileId() {
  const pathMatch = window.location.pathname.match(/^\/profile\/(\d+)\/?$/);
  if (pathMatch) return Number(pathMatch[1]);
  const queryId = new URLSearchParams(window.location.search).get('id');
  if (queryId && /^\d+$/.test(queryId)) return Number(queryId);
  return 'me';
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
    const err = new Error(data.error || 'Request failed. Please try again.');
    err.status = res.status;
    throw err;
  }
  return data;
}

async function uploadAvatarBlob(blob) {
  const res = await fetch(csApiUrl('/api/uploads'), {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': blob.type || 'image/jpeg',
      'X-Requested-With': 'CampusSwap'
    },
    body: blob
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Profile picture upload failed.');
  }
  return data.url;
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

async function refreshUnreadBadge() {
  const badge = $('unread-badge');
  const notifBadge = $('notif-badge');
  if (!currentUser) {
    badge.hidden = true;
    if (notifBadge) notifBadge.hidden = true;
    return;
  }
  try {
    const [threadData, notifData] = await Promise.all([
      apiRequest('/api/threads'),
      apiRequest('/api/notifications?filter=unread').catch(() => ({ unreadCount: 0 }))
    ]);
    const count = Number(threadData.totalUnread) || 0;
    badge.textContent = String(count);
    badge.hidden = count === 0;
    if (notifBadge) {
      const nCount = Number(notifData.unreadCount) || 0;
      notifBadge.textContent = String(nCount);
      notifBadge.hidden = nCount === 0;
    }
  } catch {
    // Ignore transient poll errors
  }
}

function formatPriceMarkup(item) {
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

function renderProfileListings() {
  const grid = $('profile-grid');
  $('profile-listing-count').textContent = `${loadedListings.length} ${
    loadedListings.length === 1 ? 'listing' : 'listings'
  }`;

  if (!loadedListings.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <p><strong>No active listings yet.</strong></p>
        <p>${
          loadedProfile?.isOwner
            ? 'Head to <a href="/browse">Browse</a> and click <strong>+ List an item</strong> to post your books or gear.'
            : 'This student has no active listings at the moment.'
        }</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = loadedListings
    .map((item) => {
      const thumb = item.img
        ? `<img src="${esc(csAssetUrl(item.img))}" alt="${esc(item.title)}">`
        : '<span style="font-size:2rem">📘</span>';
      const isSold = item.status === 'sold';
      const meta = [item.condition, item.code, item.spot].filter(Boolean).map(esc).join(' · ');
      let actionMarkup = '';
      if (item.isOwner && isSold) {
        actionMarkup = `
          <div class="card-owner-actions">
            <button type="button" class="card-owner-btn relist" data-relist="${item.id}">Mark Available</button>
          </div>
        `;
      } else if (!item.isOwner && isSold) {
        actionMarkup = '<div class="card-status-note sold">Sold Out · Unavailable</div>';
      } else if (!item.isOwner) {
        actionMarkup = `<button type="button" class="card-msg-btn" data-message="${item.id}">Message Seller</button>`;
      }
      return `
        <article class="item-card ${isSold ? 'is-sold' : ''}" data-browse-title="${esc(item.title)}" tabindex="0">
          <div class="card-thumb" style="background:#dbe6ff">
            ${thumb}
            ${isSold ? '<span class="sold-out-stamp" aria-label="Sold Out">SOLD OUT</span>' : ''}
            <div class="card-badges">
              ${item.isOwner ? '<span class="owner-pill">Yours</span>' : ''}
              ${item.isNew && !isSold ? '<span class="new-pill">New</span>' : ''}
              <button type="button" class="save-btn ${item.isSaved ? 'saved' : ''}" data-save="${item.id}" aria-label="${item.isSaved ? 'Remove from Wishlist' : 'Save to Wishlist'}">${item.isSaved ? '♥' : '♡'}</button>
            </div>
          </div>
          <div class="card-top-meta">
            <div class="card-price-row">${formatPriceMarkup(item)} ${isSold ? '<span class="listing-status-badge status-sold">Sold Out</span>' : ''}</div>
            <span class="card-cat-badge">${esc(item.cat)}</span>
          </div>
          <h3 class="card-title">${esc(item.title)}</h3>
          ${item.note ? `<p class="card-note-snippet">${esc(item.note)}</p>` : ''}
          <div class="card-meta">${meta}</div>
          ${actionMarkup}
        </article>
      `;
    })
    .join('');
}

function renderProfile(profile, listings) {
  loadedProfile = profile;
  loadedListings = listings || [];

  $('profile-signin-gate').hidden = true;
  $('profile-error-state').hidden = true;
  $('profile-content').hidden = false;

  $('profile-banner-title').textContent = profile.isOwner ? 'Your Profile' : `${profile.name}'s Profile`;
  $('profile-banner-sub').textContent = profile.isOwner
    ? 'Manage your campus identity, bio, course and listed materials.'
    : 'Public CampusSwap student profile and active campus listings.';

  $('profile-name').textContent = profile.name;
  $('profile-verified-badge').textContent = `✓ Verified ${profile.verifiedDomain} student`;
  $('profile-email').textContent = profile.isMaskedEmail
    ? `College email: ${profile.email} (verified)`
    : `College email: ${profile.email}`;

  if (profile.avatarUrl) {
    $('profile-avatar-img').src = csAssetUrl(profile.avatarUrl);
    $('profile-avatar-img').alt = `${profile.name}'s profile picture`;
    $('profile-avatar-img').hidden = false;
    $('profile-avatar-initial').hidden = true;
  } else {
    $('profile-avatar-img').hidden = true;
    $('profile-avatar-initial').hidden = false;
    $('profile-avatar-initial').textContent = (profile.name || 'S')[0].toUpperCase();
    $('profile-avatar-wrap').style.background = profile.avatarColor || '#2a3fe0';
  }

  if (profile.course) {
    $('profile-course-tag').textContent = `Course: ${profile.course}`;
    $('profile-course-tag').hidden = false;
  } else {
    $('profile-course-tag').hidden = true;
  }

  const joinedDate = new Date(profile.joinedAt);
  $('profile-joined-tag').textContent = `Joined ${joinedDate.toLocaleDateString([], {
    month: 'short',
    year: 'numeric'
  })}`;

  $('profile-bio').textContent =
    profile.bio || (profile.isOwner ? 'Add a short bio so buyers and sellers know your branch and pickup preferences.' : 'No bio added yet.');

  $('profile-owner-actions').hidden = !profile.isOwner;
  $('profile-visitor-actions').hidden = profile.isOwner;
  $('profile-listings-heading').textContent = profile.isOwner
    ? 'Your listed items'
    : `Items listed by ${profile.name}`;

  renderProfileListings();
}

async function loadProfilePage() {
  const target = getTargetProfileId();
  if (target === 'me' && !currentUser) {
    $('profile-content').hidden = true;
    $('profile-error-state').hidden = true;
    $('profile-signin-gate').hidden = false;
    return;
  }

  try {
    const endpoint = target === 'me' ? '/api/profiles/me' : `/api/profiles/${target}`;
    const data = await apiRequest(endpoint);
    renderProfile(data.profile, data.listings);
  } catch (err) {
    $('profile-content').hidden = true;
    $('profile-signin-gate').hidden = true;
    $('profile-error-state').hidden = false;
    $('profile-error-text').textContent = err.message;
  }
}

function updateEditAvatarPreview() {
  const imgUrl = editDraft.previewUrl || csAssetUrl(editDraft.existingAvatarUrl);
  const img = $('edit-avatar-preview-img');
  const initial = $('edit-avatar-preview-initial');
  if (imgUrl) {
    img.src = imgUrl;
    img.hidden = false;
    initial.hidden = true;
    $('clear-avatar-btn').hidden = false;
  } else {
    img.hidden = true;
    initial.hidden = false;
    initial.textContent = ($('edit-name').value.trim() || loadedProfile?.name || 'S')[0].toUpperCase();
    $('clear-avatar-btn').hidden = true;
  }
}

function openEditProfileModal() {
  if (!loadedProfile || !loadedProfile.isOwner) return;
  $('edit-profile-error').hidden = true;
  if (editDraft.previewUrl) URL.revokeObjectURL(editDraft.previewUrl);
  editDraft.blob = null;
  editDraft.previewUrl = '';
  editDraft.existingAvatarUrl = loadedProfile.avatarUrl || '';
  $('profile-pic-input').value = '';

  $('edit-name').value = loadedProfile.name || '';
  $('edit-course').value = loadedProfile.course || '';
  $('edit-bio').value = loadedProfile.bio || '';
  updateEditAvatarPreview();
  $('edit-profile-dialog').showModal();
}

function handleAvatarFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    $('edit-profile-error').textContent = 'Please select a JPEG, PNG, or WebP image.';
    $('edit-profile-error').hidden = false;
    return;
  }

  const img = new Image();
  const objUrl = URL.createObjectURL(file);
  img.onload = () => {
    const canvas = document.createElement('canvas');
    const size = 400;
    canvas.width = size;
    canvas.height = size;
    const minSide = Math.min(img.width, img.height);
    const sx = Math.floor((img.width - minSide) / 2);
    const sy = Math.floor((img.height - minSide) / 2);
    canvas.getContext('2d').drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
    URL.revokeObjectURL(objUrl);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        if (editDraft.previewUrl) URL.revokeObjectURL(editDraft.previewUrl);
        editDraft.blob = blob;
        editDraft.previewUrl = URL.createObjectURL(blob);
        $('edit-profile-error').hidden = true;
        updateEditAvatarPreview();
      },
      'image/jpeg',
      0.86
    );
  };
  img.onerror = () => {
    URL.revokeObjectURL(objUrl);
    $('edit-profile-error').textContent = 'Could not read that image file.';
    $('edit-profile-error').hidden = false;
  };
  img.src = objUrl;
}

async function startConversation(listingId) {
  if (!currentUser) {
    pendingThreadListingId = listingId;
    openAuthDialog('Sign in to message seller');
    return;
  }
  const data = await apiRequest('/api/threads', 'POST', { listingId });
  window.location.href = `/messages?thread=${encodeURIComponent(data.thread.id)}`;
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

function openAuthDialog(title = 'Sign in') {
  $('auth-title').textContent = title;
  showAuthStep('request');
  $('auth-dialog').showModal();
  $('auth-name').focus();
}

async function loadSession() {
  try {
    const data = await apiRequest('/api/auth/me');
    currentUser = data.user || null;
  } catch {
    currentUser = null;
  }
  renderAuthHeader();
  await Promise.all([loadProfilePage(), refreshUnreadBadge()]);
}

function wireEvents() {
  $('signin-btn').addEventListener('click', () => {
    pendingThreadListingId = null;
    openAuthDialog();
  });
  $('gate-signin-btn').addEventListener('click', () => {
    pendingThreadListingId = null;
    openAuthDialog();
  });
  $('close-auth-modal').addEventListener('click', () => {
    pendingThreadListingId = null;
    $('auth-dialog').close();
  });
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
      if (pendingThreadListingId) {
        const targetId = pendingThreadListingId;
        pendingThreadListingId = null;
        await startConversation(targetId);
        return;
      }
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
      renderAuthHeader();
      await loadProfilePage();
      await refreshUnreadBadge();
    }
  });

  $('edit-profile-btn').addEventListener('click', openEditProfileModal);
  $('close-edit-profile').addEventListener('click', () => $('edit-profile-dialog').close());
  $('cancel-edit-profile').addEventListener('click', () => $('edit-profile-dialog').close());
  $('profile-pic-input').addEventListener('change', (e) => handleAvatarFile(e.target.files[0]));
  $('edit-name').addEventListener('input', updateEditAvatarPreview);
  $('clear-avatar-btn').addEventListener('click', () => {
    if (editDraft.previewUrl) URL.revokeObjectURL(editDraft.previewUrl);
    editDraft.blob = null;
    editDraft.previewUrl = '';
    editDraft.existingAvatarUrl = '';
    $('profile-pic-input').value = '';
    updateEditAvatarPreview();
  });

  $('edit-profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('save-profile-btn');
    const errEl = $('edit-profile-error');
    errEl.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Saving...';

    try {
      let avatarUrl = editDraft.existingAvatarUrl;
      if (editDraft.blob) {
        avatarUrl = await uploadAvatarBlob(editDraft.blob);
      }

      const data = await apiRequest('/api/profiles/me', 'PATCH', {
        name: $('edit-name').value.trim(),
        course: $('edit-course').value.trim(),
        bio: $('edit-bio').value.trim(),
        avatarUrl
      });

      currentUser.name = data.profile.name;
      renderAuthHeader();
      $('edit-profile-dialog').close();
      renderProfile(data.profile, data.listings);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save profile';
    }
  });

  $('profile-grid').addEventListener('click', async (e) => {
    const saveBtn = e.target.closest('[data-save]');
    if (saveBtn) {
      e.stopPropagation();
      if (!currentUser) {
        openAuthDialog('Sign in to save to Wishlist');
        return;
      }
      const id = Number(saveBtn.dataset.save);
      try {
        const res = await apiRequest(`/api/listings/${id}/save`, 'POST');
        const targetItem = loadedListings.find((entry) => entry.id === id);
        if (targetItem) targetItem.isSaved = Boolean(res.saved);
        renderProfileListings();
      } catch (err) {
        alert(err.message);
      }
      return;
    }

    const relistBtn = e.target.closest('[data-relist]');
    if (relistBtn) {
      e.stopPropagation();
      try {
        await apiRequest(`/api/listings/${Number(relistBtn.dataset.relist)}/status`, 'PATCH', {
          status: 'Available'
        });
        await loadProfile();
      } catch (err) {
        alert(err.message);
      }
      return;
    }

    const msgBtn = e.target.closest('[data-message]');
    if (msgBtn) {
      e.stopPropagation();
      try {
        await startConversation(Number(msgBtn.dataset.message));
      } catch (err) {
        alert(err.message);
      }
      return;
    }
    const card = e.target.closest('[data-browse-title]');
    if (card) {
      window.location.href = `/browse?q=${encodeURIComponent(card.dataset.browseTitle)}`;
    }
  });

  $('report-user-btn').addEventListener('click', () => {
    if (!loadedProfile) return;
    if (!currentUser) {
      openAuthDialog('Sign in to report student');
      return;
    }
    $('report-target-label').textContent = `Reporting student: ${loadedProfile.name}`;
    $('report-error').hidden = true;
    $('report-form').reset();
    $('report-dialog').showModal();
  });

  $('close-report-modal').addEventListener('click', () => $('report-dialog').close());
  $('cancel-report-modal').addEventListener('click', () => $('report-dialog').close());

  $('report-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!loadedProfile) return;
    const btn = $('report-submit-btn');
    const errEl = $('report-error');
    errEl.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Submitting...';

    try {
      const data = await apiRequest('/api/reports', 'POST', {
        targetType: 'user',
        reportedUserId: loadedProfile.id,
        reason: $('report-reason').value,
        details: $('report-details').value.trim()
      });
      $('report-dialog').close();
      alert(data.message);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit report';
    }
  });
}

wireEvents();
loadSession();

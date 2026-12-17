const CATEGORIES = ['Textbooks', 'Notes', 'Calculators', 'Lab gear', 'Stationery', 'Electronics'];

const CATEGORY_STYLES = {
  Textbooks: { bg: '#dbe6ff', icon: 'book' },
  Notes: { bg: '#ede4ff', icon: 'notes' },
  Calculators: { bg: '#fff3a8', icon: 'calc' },
  'Lab gear': { bg: '#d6f4e6', icon: 'coat' },
  Stationery: { bg: '#ffe1ea', icon: 'ruler' },
  Electronics: { bg: '#ffe5d1', icon: 'chip' }
};

let serverItems = [];
let savedIds = new Set();
let categoryCounts = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
let fetchSequence = 0;
let searchTimer = null;
let currentUser = null;
let pendingEmail = '';
let reopenListAfterAuth = false;
let pendingThreadListingId = null;
let pendingSaveListingId = null;

const state = {
  q: '',
  deal: '',
  cat: '',
  condition: '',
  maxPrice: 1500,
  spot: '',
  sort: 'newest',
  favOnly: false,
  editingId: null,
  draftBlob: null,
  draftPreviewUrl: '',
  existingPhotoUrl: ''
};

const $ = (id) => document.getElementById(id);

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function isSaved(id) {
  return Boolean(currentUser) && savedIds.has(Number(id));
}

function renderArtwork(cat) {
  const style = CATEGORY_STYLES[cat] || CATEGORY_STYLES.Textbooks;
  const icons = {
    book: '<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><rect x="14" y="8" width="36" height="48" rx="4" fill="#2a3fe0" stroke="#101636" stroke-width="3"/><rect x="20" y="8" width="5" height="48" fill="#89a8ff"/><rect x="29" y="20" width="14" height="6" rx="2" fill="#ffe04a"/></svg>',
    calc: '<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><rect x="16" y="7" width="32" height="50" rx="5" fill="#fff" stroke="#101636" stroke-width="3"/><rect x="21" y="13" width="22" height="11" rx="2" fill="#d7e7c8" stroke="#101636" stroke-width="2"/><path d="M22 31h5v5h-5zm8 0h5v5h-5zm8 0h5v5h-5zM22 40h5v5h-5zm8 0h5v5h-5zm8 0h5v14h-5zM22 49h5v5h-5zm8 0h5v5h-5z" fill="#101636"/></svg>',
    coat: '<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><path d="M20 12 L27 16 L37 16 L44 12 L53 20 L49 34 L44 33 L44 54 L20 54 L20 33 L15 34 L11 20 Z" fill="#fff" stroke="#101636" stroke-width="3" stroke-linejoin="round"/><line x1="32" y1="16" x2="32" y2="54" stroke="#101636" stroke-width="2.5"/><rect x="35" y="34" width="6" height="8" rx="1" fill="#d6f4e6" stroke="#101636" stroke-width="2"/></svg>',
    notes: '<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><rect x="15" y="9" width="34" height="46" rx="4" fill="#fff" stroke="#101636" stroke-width="3"/><line x1="22" y1="21" x2="42" y2="21" stroke="#2a3fe0" stroke-width="3" stroke-linecap="round"/><line x1="22" y1="30" x2="42" y2="30" stroke="#101636" stroke-width="2.5" stroke-linecap="round"/><line x1="22" y1="39" x2="36" y2="39" stroke="#101636" stroke-width="2.5" stroke-linecap="round"/></svg>',
    ruler: '<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><path d="M14 50 L50 14 L50 50 Z" fill="#ffe04a" stroke="#101636" stroke-width="3" stroke-linejoin="round"/><path d="M29 42 L42 29 L42 42 Z" fill="#ffe1ea" stroke="#101636" stroke-width="2.5" stroke-linejoin="round"/></svg>',
    chip: '<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><rect x="18" y="18" width="28" height="28" rx="4" fill="#2a3fe0" stroke="#101636" stroke-width="3"/><rect x="25" y="25" width="14" height="14" rx="2" fill="#ffe04a" stroke="#101636" stroke-width="2"/><path d="M24 10v8M32 10v8M40 10v8M24 46v8M32 46v8M40 46v8M10 24h8M10 32h8M10 40h8M46 24h8M46 32h8M46 40h8" stroke="#101636" stroke-width="3" stroke-linecap="round"/></svg>'
  };
  return { bg: style.bg, svg: icons[style.icon] || icons.book };
}

function buildPriceMarkup(item) {
  if (item.deal === 'Free') {
    return '<span class="deal-pill free">Free</span>';
  }
  if (item.deal === 'Swap') {
    return '<span class="deal-pill">Swap</span>';
  }
  const price = Number(item.price) || 0;
  const orig = Number(item.originalPrice) || 0;
  let extra = '';
  if (orig > price && price > 0) {
    const pct = Math.round(((orig - price) / orig) * 100);
    extra = `<span class="card-was">₹${esc(orig)}</span><span class="card-save-tag">${pct}% off</span>`;
  }
  return `<span class="card-price">₹${esc(price)}</span>${extra}`;
}

function getStatusLabel(item) {
  if (item.statusLabel) return item.statusLabel;
  if (item.status === 'sold') return 'Sold Out';
  return 'Available';
}

function statusBadgeMarkup(item) {
  const label = getStatusLabel(item);
  const cls = item.status === 'sold' ? 'status-sold' : 'status-available';
  return `<span class="listing-status-badge ${cls}">${esc(label)}</span>`;
}

function cardMarkup(item, isPreview = false) {
  const art = renderArtwork(item.cat);
  const thumb = item.img
    ? `<img src="${esc(csAssetUrl(item.img))}" alt="${esc(item.title)}">`
    : art.svg;
  const fav = !isPreview && isSaved(item.id);
  const isSold = item.status === 'sold';
  const metaParts = [item.condition, item.code, item.spot].filter(Boolean).map(esc).join(' · ');
  const initial = esc((item.seller || 'S')[0].toUpperCase());

  let footerAction = '';
  if (!isPreview) {
    if (item.isOwner) {
      footerAction = isSold
        ? `
        <div class="card-owner-actions">
          <button type="button" class="card-owner-btn relist" data-relist="${item.id}">Mark Available</button>
          <button type="button" class="card-owner-btn danger" data-delete="${item.id}">Delete</button>
        </div>
      `
        : `
        <div class="card-owner-actions">
          <button type="button" class="card-owner-btn" data-edit="${item.id}">Edit</button>
          <button type="button" class="card-owner-btn" data-mark-sold="${item.id}">Mark Sold</button>
          <button type="button" class="card-owner-btn danger" data-delete="${item.id}">Delete</button>
        </div>
      `;
    } else if (isSold) {
      footerAction = '<div class="card-status-note sold">Sold Out · Unavailable</div>';
    } else {
      footerAction = `<button type="button" class="card-msg-btn" data-message="${item.id}">Message Seller</button>`;
    }
  }

  const showHeart = !isPreview;

  return `
    <article class="item-card ${isSold ? 'is-sold' : ''}" ${isPreview ? '' : `data-id="${item.id}" tabindex="0"`}>
      <div class="card-thumb" style="background:${art.bg}">
        ${thumb}
        ${!isPreview && isSold ? '<span class="sold-out-stamp" aria-label="Sold Out">SOLD OUT</span>' : ''}
        <div class="card-badges">
          ${item.isOwner && !isPreview ? '<span class="owner-pill">Yours</span>' : ''}
          ${item.isNew && !isSold ? '<span class="new-pill">New</span>' : ''}
          ${
            showHeart
              ? `<button type="button" class="save-btn ${fav ? 'saved' : ''}" data-save="${item.id}" aria-label="${fav ? 'Remove from Wishlist' : 'Save to Wishlist'}">${fav ? '♥' : '♡'}</button>`
              : ''
          }
        </div>
      </div>
      <div class="card-top-meta">
        <div class="card-price-row">${buildPriceMarkup(item)}</div>
        <span class="card-cat-badge">${esc(item.cat)}</span>
      </div>
      <h3 class="card-title">${esc(item.title || 'Your item title')}</h3>
      ${item.note ? `<p class="card-note-snippet">${esc(item.note)}</p>` : ''}
      <div class="card-meta">${metaParts}</div>
      <div class="card-seller">
        ${
          item.sellerId && !isPreview
            ? `<a href="/profile?id=${item.sellerId}" class="seller-info seller-profile-link" title="View ${esc(item.seller)}'s profile">
                <span class="seller-avatar" style="background:${esc(item.avatarColor || '#2a3fe0')}">${initial}</span>
                ${esc(item.seller || 'You')}
              </a>`
            : `<span class="seller-info">
                <span class="seller-avatar" style="background:${esc(item.avatarColor || '#2a3fe0')}">${initial}</span>
                ${esc(item.seller || 'You')}
              </span>`
        }
        <span>${esc(item.timeAgo || 'just now')}</span>
      </div>
      ${footerAction}
    </article>
  `;
}

function getAllDisplayedItems() {
  let list = [...serverItems];
  if (state.favOnly) {
    list = list.filter((item) => isSaved(item.id));
  }
  return list;
}

function updateSavedBadge() {
  const badge = $('saved-count');
  const count = savedIds.size;
  badge.textContent = String(count);
  badge.hidden = count === 0;
}

function renderCategorySummaryStrip() {
  const strip = $('category-summary-strip');
  if (!strip) return;

  strip.innerHTML = CATEGORIES.map((cat) => {
    const count = categoryCounts[cat] || 0;
    const active = state.cat === cat ? 'active' : '';
    return `
      <button type="button" class="cat-summary-pill ${active}" data-summary-cat="${esc(cat)}">
        <strong>${esc(cat)}</strong>
        <span>${count} ${count === 1 ? 'listing' : 'listings'}</span>
      </button>
    `;
  }).join('');
}

function getActiveFilterChips() {
  const chips = [];
  if (state.q.trim()) chips.push({ key: 'q', label: `Search: "${state.q.trim()}"` });
  if (state.cat) chips.push({ key: 'cat', label: `Category: ${state.cat}` });
  if (state.deal) chips.push({ key: 'deal', label: `Type: ${state.deal}` });
  if (state.condition) chips.push({ key: 'condition', label: `Condition: ${state.condition}` });
  if (state.maxPrice < 1500) chips.push({ key: 'maxPrice', label: `Max: ₹${state.maxPrice}` });
  if (state.spot) chips.push({ key: 'spot', label: `Pickup: ${state.spot}` });
  if (state.favOnly) chips.push({ key: 'favOnly', label: 'Saved only' });
  return chips;
}

function renderActiveFiltersBar() {
  const bar = $('active-filters-bar');
  const chips = getActiveFilterChips();
  const mobileBtn = $('open-filters');
  if (mobileBtn) {
    mobileBtn.textContent = chips.length ? `Filters (${chips.length})` : 'Filters';
  }
  if (!bar) return;
  if (!chips.length) {
    bar.hidden = true;
    bar.innerHTML = '';
    return;
  }
  bar.hidden = false;
  bar.innerHTML =
    chips
      .map(
        (c) =>
          `<button type="button" class="active-filter-pill" data-clear-key="${esc(c.key)}">${esc(c.label)} <span aria-hidden="true">×</span></button>`
      )
      .join('') +
    '<button type="button" class="active-filter-clear" data-clear-key="all">Clear all</button>';
}

function clearAllFilters() {
  state.q = '';
  state.deal = '';
  state.cat = '';
  state.condition = '';
  state.maxPrice = 1500;
  state.spot = '';
  state.sort = 'newest';
  state.favOnly = false;
  $('hero-q').value = '';
  $('hero-cat').value = '';
  $('filter-price').value = '1500';
  $('max-price-label').textContent = 'Any';
  $('filter-spot').value = '';
  $('sort-by').value = 'newest';
  $('fav-toggle').setAttribute('aria-pressed', 'false');
  syncFilterChips();
  fetchListings();
}

function renderGrid() {
  const list = getAllDisplayedItems();
  $('listing-count').textContent = `${list.length} matching ${list.length === 1 ? 'listing' : 'listings'}`;
  updateSavedBadge();
  renderCategorySummaryStrip();
  renderActiveFiltersBar();

  if (!list.length) {
    $('grid').innerHTML = `
      <div class="empty-state">
        <p><strong>No matching items found.</strong></p>
        <p>Try a different keyword, course code, or adjust your active filters.</p>
        <button type="button" class="btn-sun" id="empty-clear-btn">Clear all filters</button>
      </div>
    `;
    const emptyClear = $('empty-clear-btn');
    if (emptyClear) emptyClear.onclick = clearAllFilters;
    return;
  }

  $('grid').innerHTML = list.map((item) => cardMarkup(item)).join('');
}

function syncUrlQueryParams() {
  if (document.body.dataset.page !== 'browse') return;
  const params = new URLSearchParams();
  if (state.q.trim()) params.set('q', state.q.trim());
  if (state.cat) params.set('category', state.cat);
  if (state.deal) params.set('deal', state.deal);
  if (state.condition) params.set('condition', state.condition);
  if (state.spot) params.set('spot', state.spot);
  if (state.maxPrice < 1500) params.set('maxPrice', String(state.maxPrice));
  if (state.sort && state.sort !== 'newest') params.set('sort', state.sort);

  const qs = params.toString();
  const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  window.history.replaceState({}, '', nextUrl);
}

async function fetchListings() {
  syncUrlQueryParams();
  const mySeq = ++fetchSequence;
  const params = new URLSearchParams();
  if (state.q.trim()) params.set('q', state.q.trim());
  if (state.cat) params.set('category', state.cat);
  if (state.deal) params.set('deal', state.deal);
  if (state.condition) params.set('condition', state.condition);
  if (state.spot) params.set('spot', state.spot);
  if (state.maxPrice < 1500) params.set('maxPrice', String(state.maxPrice));
  if (state.sort) params.set('sort', state.sort);

  try {
    const res = await fetch(csApiUrl(`/api/listings?${params.toString()}`), { credentials: 'include' });
    if (!res.ok) throw new Error('Failed to load listings');
    const data = await res.json();
    if (mySeq !== fetchSequence) return;
    serverItems = Array.isArray(data.listings) ? data.listings : [];
    if (currentUser && Array.isArray(data.savedIds)) {
      savedIds = new Set(data.savedIds.map(Number));
    } else if (!currentUser) {
      savedIds = new Set();
    }
    if (data.categoryCounts) categoryCounts = data.categoryCounts;
    renderGrid();
  } catch {
    if (mySeq !== fetchSequence) return;
    renderGrid();
  }
}

function syncFilterChips() {
  document.querySelectorAll('[data-deal]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.deal === state.deal);
  });
  document.querySelectorAll('[data-cat]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cat === state.cat);
  });
  document.querySelectorAll('[data-cond]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cond === state.condition);
  });
}

function populateSelects() {
  $('hero-cat').innerHTML =
    '<option value="">All categories</option>' +
    CATEGORIES.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');

  $('form-cat').innerHTML = CATEGORIES.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');

  $('filter-cat').innerHTML = CATEGORIES.map(
    (c) => `<button type="button" class="filter-chip" data-cat="${esc(c)}">${esc(c)}</button>`
  ).join('');
}

function readInitialQueryParams() {
  const params = new URLSearchParams(window.location.search);
  const q = params.get('q') || '';
  const cat = params.get('category') || '';
  const deal = params.get('deal') || '';
  const condition = params.get('condition') || '';
  const spot = params.get('spot') || '';
  const sort = params.get('sort') || '';
  const maxPrice = params.get('maxPrice') ? Number(params.get('maxPrice')) : NaN;

  if (q) {
    state.q = q;
    $('hero-q').value = q;
  }
  if (cat && CATEGORIES.includes(cat)) {
    state.cat = cat;
    $('hero-cat').value = cat;
  }
  if (deal) {
    state.deal = deal;
  }
  if (condition) {
    state.condition = condition;
  }
  if (spot) {
    state.spot = spot;
    $('filter-spot').value = spot;
  }
  if (Number.isFinite(maxPrice) && maxPrice >= 100 && maxPrice < 1500) {
    state.maxPrice = maxPrice;
    $('filter-price').value = String(maxPrice);
    $('max-price-label').textContent = `Up to ₹${maxPrice}`;
  }
  if (['newest', 'oldest', 'price-asc', 'price-desc'].includes(sort)) {
    state.sort = sort;
    $('sort-by').value = sort;
  }
  syncFilterChips();
}

function updatePriceFieldsVisibility(dealType) {
  const showPrice = dealType === 'Sell';
  $('price-fields').style.display = showPrice ? 'grid' : 'none';
  const priceInput = $('list-form').elements.price;
  if (priceInput) {
    priceInput.required = showPrice;
  }
}

function updateLivePreview() {
  const form = $('list-form');
  const data = Object.fromEntries(new FormData(form).entries());
  const previewItem = {
    title: data.title || 'Data Structures Using C, Reema Thareja',
    cat: data.cat || 'Textbooks',
    deal: data.deal || 'Sell',
    price: Number(data.price) || 0,
    originalPrice: Number(data.originalPrice) || 0,
    condition: data.condition || 'Good',
    code: data.code || '24CSE201',
    spot: data.spot || 'Main library',
    note: data.note || 'Clean copy with light pencil notes.',
    seller: currentUser ? currentUser.name : 'You',
    avatarColor: '#2a3fe0',
    timeAgo: 'just now',
    isNew: true,
    img: state.draftPreviewUrl || state.existingPhotoUrl
  };
  $('live-preview-card').innerHTML = cardMarkup(previewItem, true);
}

function clearDraftPhoto() {
  if (state.draftPreviewUrl) {
    URL.revokeObjectURL(state.draftPreviewUrl);
  }
  state.draftBlob = null;
  state.draftPreviewUrl = '';
  state.existingPhotoUrl = '';
  $('item-pic').value = '';
  $('clear-photo-btn').hidden = true;
  updateLivePreview();
}

function syncListModalAuthState() {
  $('list-auth-banner').hidden = Boolean(currentUser);
  $('list-submit-btn').disabled = !currentUser;
}

function openListModal(itemToEdit = null) {
  const form = $('list-form');
  $('list-form-error').hidden = true;

  if (state.draftPreviewUrl) {
    URL.revokeObjectURL(state.draftPreviewUrl);
  }
  state.draftBlob = null;
  state.draftPreviewUrl = '';
  $('item-pic').value = '';

  if (itemToEdit) {
    state.editingId = itemToEdit.id;
    state.existingPhotoUrl = itemToEdit.img || '';
    $('list-dialog-title').textContent = 'Edit listing';
    $('list-submit-btn').textContent = 'Save changes';
    form.elements.title.value = itemToEdit.title || '';
    form.elements.deal.value = itemToEdit.deal || 'Sell';
    form.elements.condition.value = itemToEdit.condition || 'Good';
    form.elements.price.value = itemToEdit.deal === 'Sell' ? String(itemToEdit.price || '') : '';
    form.elements.originalPrice.value =
      itemToEdit.deal === 'Sell' && itemToEdit.originalPrice ? String(itemToEdit.originalPrice) : '';
    form.elements.cat.value = itemToEdit.cat || 'Textbooks';
    form.elements.code.value = itemToEdit.code || '';
    form.elements.spot.value = itemToEdit.spot || 'Main library';
    form.elements.note.value = itemToEdit.note || '';
    $('clear-photo-btn').hidden = !state.existingPhotoUrl;
  } else {
    state.editingId = null;
    state.existingPhotoUrl = '';
    form.reset();
    $('list-dialog-title').textContent = 'List an item';
    $('list-submit-btn').textContent = 'Publish listing';
    $('clear-photo-btn').hidden = true;
  }

  updatePriceFieldsVisibility(form.elements.deal.value);
  syncListModalAuthState();
  updateLivePreview();
  if (!$('list-dialog').open) {
    $('list-dialog').showModal();
  }
}

async function deleteListingById(itemId) {
  const target = serverItems.find((item) => item.id === itemId);
  const label = target ? `"${target.title}"` : 'this listing';
  if (!window.confirm(`Delete ${label}? This cannot be undone.`)) {
    return;
  }

  try {
    await apiRequest(`/api/listings/${itemId}`, 'DELETE');
    if ($('detail-dialog').open) {
      $('detail-dialog').close();
    }
    await fetchListings();
  } catch (err) {
    showInfoModal('Could not delete listing', err.message);
  }
}

async function updateListingStatus(itemId, statusLabel, keepDialogOpen = false) {
  try {
    await apiRequest(`/api/listings/${itemId}/status`, 'PATCH', { status: statusLabel });
    await fetchListings();
    if (keepDialogOpen && $('detail-dialog').open) {
      await openItemDetail(itemId);
    } else if ($('detail-dialog').open) {
      $('detail-dialog').close();
    }
  } catch (err) {
    showInfoModal('Could not update status', err.message);
  }
}

async function openItemDetail(itemId) {
  let item = serverItems.find((entry) => entry.id === itemId);
  let similar = [];

  try {
    const res = await fetch(csApiUrl(`/api/listings/${itemId}`), { credentials: 'include' });
    if (res.ok) {
      const data = await res.json();
      item = data.listing || item;
      similar = Array.isArray(data.similar) ? data.similar : [];
    }
  } catch {
    // Fall back to local item if request fails
  }

  if (!item) return;

  const isSold = item.status === 'sold';
  const art = renderArtwork(item.cat);
  const rawThumb = item.img
    ? `<img src="${esc(csAssetUrl(item.img))}" alt="${esc(item.title)}" style="width:100%;max-height:220px;object-fit:cover;border-radius:10px">`
    : `<div class="card-thumb" style="background:${art.bg};height:160px">${art.svg}</div>`;
  const thumb = `
    <div class="detail-thumb-wrap ${isSold ? 'is-sold' : ''}">
      ${rawThumb}
      ${isSold ? '<span class="sold-out-stamp" aria-label="Sold Out">SOLD OUT</span>' : ''}
    </div>
  `;

  const savedAmount =
    item.deal === 'Sell' && item.originalPrice > item.price && item.price > 0
      ? `<p class="card-save-tag" style="width:fit-content;margin:10px 0 0">You save ₹${esc(item.originalPrice - item.price)} against buying it new</p>`
      : '';

  const similarMarkup = similar.length
    ? `
      <div class="similar-block">
        <h3>More in ${esc(item.cat)}</h3>
        <div class="similar-grid">
          ${similar
            .slice(0, 2)
            .map(
              (s) => `
              <button type="button" class="similar-item" data-similar-id="${s.id}">
                <div class="card-price-row">${buildPriceMarkup(s)}</div>
                <strong>${esc(s.title)}</strong>
              </button>
            `
            )
            .join('')}
        </div>
      </div>
    `
    : '';

  const saved = isSaved(item.id);
  const statusLabel = getStatusLabel(item);
  const canManageStatus = Boolean(item.isOwner || currentUser?.isAdmin);
  const statusControls = canManageStatus
    ? `
      <div class="detail-status-controls">
        <span class="detail-status-label">Listing status:</span>
        <div class="chip-group">
          ${[
            { value: 'Available', label: 'Available' },
            { value: 'Sold', label: 'Sold Out' }
          ]
            .map(
              (opt) =>
                `<button type="button" class="filter-chip ${statusLabel === opt.label ? 'active' : ''}" data-set-status="${opt.value}">${opt.label}</button>`
            )
            .join('')}
        </div>
      </div>
    `
    : '';

  const availabilityNotice =
    !item.isOwner && item.status === 'sold'
      ? '<p class="detail-unavailable-banner sold">This listing is marked <strong>Sold Out</strong>. Messaging the seller is disabled.</p>'
      : '';

  const actionButtons = item.isOwner
    ? `
      ${isSold ? '<button type="button" class="btn-sun" id="detail-mark-avail-btn">Mark Available</button>' : ''}
      <button type="button" class="${isSold ? 'btn-outline' : 'btn-sun'}" id="detail-edit-btn">Edit listing</button>
      <button type="button" class="btn-danger" id="detail-delete-btn">Delete</button>
    `
    : isSold
      ? `
      <button type="button" class="btn-outline btn-disabled-sold" disabled>Sold Out · Messaging disabled</button>
      <button type="button" class="btn-outline" id="detail-save-btn">${saved ? 'Saved ♥' : 'Save to Wishlist ♡'}</button>
      <button type="button" class="btn-ghost" id="detail-report-btn">Report</button>
    `
      : `
      <button type="button" class="btn-sun" id="detail-msg-btn">Message Seller</button>
      <button type="button" class="btn-outline" id="detail-save-btn">${saved ? 'Saved ♥' : 'Save to Wishlist ♡'}</button>
      <button type="button" class="btn-ghost" id="detail-report-btn">Report</button>
    `;

  $('detail-title').textContent = item.title;
  $('detail-body').innerHTML = `
    <div class="detail-body">
      ${thumb}
      <div class="card-price-row" style="margin-top:14px">${buildPriceMarkup(item)} ${statusBadgeMarkup(item)}</div>
      ${savedAmount}
      <div class="detail-tags">
        <span class="detail-tag">${esc(item.cat)}</span>
        <span class="detail-tag">Condition: ${esc(item.condition)}</span>
        <span class="detail-tag">Pickup: ${esc(item.spot)}</span>
        ${item.code ? `<span class="detail-tag">${esc(item.code)}</span>` : ''}
      </div>
      <p>${esc(item.note || 'No additional notes provided.')}</p>
      <p style="font-size:0.86rem;color:var(--muted)">Seller: ${
        item.sellerId
          ? `<a href="/profile?id=${item.sellerId}" class="seller-profile-link"><strong>${esc(item.seller)}</strong></a>`
          : `<strong>${esc(item.seller)}</strong>`
      } · ${esc(item.timeAgo)}</p>
      ${availabilityNotice}
      ${statusControls}
      <div class="modal-actions">${actionButtons}</div>
      ${similarMarkup}
    </div>
  `;

  $('detail-body').querySelectorAll('[data-set-status]').forEach((btn) => {
    btn.onclick = () => updateListingStatus(item.id, btn.dataset.setStatus, true);
  });

  if (item.isOwner) {
    const availBtn = $('detail-mark-avail-btn');
    if (availBtn) {
      availBtn.onclick = () => updateListingStatus(item.id, 'Available', true);
    }
    $('detail-edit-btn').onclick = () => {
      $('detail-dialog').close();
      openListModal(item);
    };
    $('detail-delete-btn').onclick = () => deleteListingById(item.id);
  } else {
    const saveBtn = $('detail-save-btn');
  if (saveBtn) {
    saveBtn.onclick = async () => {
      await toggleSaveItem(item.id);
      if (currentUser) openItemDetail(item.id);
    };
  }

    const msgBtn = $('detail-msg-btn');
    if (msgBtn) {
      msgBtn.onclick = () => {
        $('detail-dialog').close();
        startConversation(item.id);
      };
    }

    $('detail-report-btn').onclick = () => {
      $('detail-dialog').close();
      openReportModal(item);
    };
  }

  $('detail-body').querySelectorAll('[data-similar-id]').forEach((btn) => {
    btn.onclick = () => openItemDetail(Number(btn.dataset.similarId));
  });

  if (!$('detail-dialog').open) {
    $('detail-dialog').showModal();
  }
}

async function apiRequest(url, method = 'POST', payload) {
  const options = {
    method,
    credentials: 'include',
    headers: {
      'X-Requested-With': 'CampusSwap'
    }
  };
  if (payload !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(payload);
  }
  const res = await fetch(csApiUrl(url), options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Something went wrong. Please try again.');
  }
  return data;
}

async function uploadPhotoBlob(blob) {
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
    throw new Error(data.error || 'Photo upload failed.');
  }
  return data.url;
}

function handleSelectedImageFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    const errEl = $('list-form-error');
    errEl.textContent = 'Please pick an image file (JPEG, PNG, or WebP).';
    errEl.hidden = false;
    return;
  }

  const img = new Image();
  const objUrl = URL.createObjectURL(file);
  img.onload = () => {
    const canvas = document.createElement('canvas');
    const ratio = Math.min(1, 1200 / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * ratio));
    canvas.height = Math.max(1, Math.round(img.height * ratio));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(objUrl);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        if (state.draftPreviewUrl) {
          URL.revokeObjectURL(state.draftPreviewUrl);
        }
        state.draftBlob = blob;
        state.draftPreviewUrl = URL.createObjectURL(blob);
        $('clear-photo-btn').hidden = false;
        $('list-form-error').hidden = true;
        updateLivePreview();
      },
      'image/jpeg',
      0.84
    );
  };
  img.onerror = () => {
    URL.revokeObjectURL(objUrl);
    const errEl = $('list-form-error');
    errEl.textContent = 'Could not read that image file. Try another photo.';
    errEl.hidden = false;
  };
  img.src = objUrl;
}

async function toggleSaveItem(id) {
  const numericId = Number(id);
  if (!currentUser) {
    pendingSaveListingId = numericId;
    pendingThreadListingId = null;
    reopenListAfterAuth = false;
    openAuthDialog('Sign in to save to Wishlist');
    return false;
  }

  try {
    const data = await apiRequest(`/api/listings/${numericId}/save`, 'POST');
    if (data.saved) {
      savedIds.add(numericId);
    } else {
      savedIds.delete(numericId);
    }
    renderGrid();
    return Boolean(data.saved);
  } catch (err) {
    showInfoModal('Wishlist', err.message);
    return false;
  }
}

async function refreshUnreadBadge() {
  const msgBadge = $('unread-badge');
  const notifBadge = $('notif-badge');
  if (!currentUser) {
    if (msgBadge) msgBadge.hidden = true;
    if (notifBadge) notifBadge.hidden = true;
    return;
  }
  try {
    const [threadsRes, notifRes] = await Promise.all([
      fetch(csApiUrl('/api/threads'), { credentials: 'include' }),
      fetch(csApiUrl('/api/notifications?filter=unread'), { credentials: 'include' })
    ]);
    if (msgBadge && threadsRes.ok) {
      const data = await threadsRes.json();
      const count = Number(data.totalUnread) || 0;
      msgBadge.textContent = String(count);
      msgBadge.hidden = count === 0;
    }
    if (notifBadge && notifRes.ok) {
      const nData = await notifRes.json();
      const nCount = Number(nData.unreadCount) || 0;
      notifBadge.textContent = String(nCount);
      notifBadge.hidden = nCount === 0;
    }
  } catch {
    // Ignore transient badge fetch errors
  }
}

async function startConversation(listingId) {
  if (!currentUser) {
    pendingThreadListingId = listingId;
    reopenListAfterAuth = false;
    openAuthDialog('Sign in to message seller');
    return;
  }

  try {
    const data = await apiRequest('/api/threads', 'POST', { listingId });
    window.location.href = `/messages?thread=${encodeURIComponent(data.thread.id)}`;
  } catch (err) {
    showInfoModal('Could not open chat', err.message);
  }
}

let reportListingId = null;

function openReportModal(item) {
  if (!currentUser) {
    reopenListAfterAuth = false;
    pendingThreadListingId = null;
    openAuthDialog('Sign in to report');
    return;
  }
  reportListingId = item.id;
  $('report-target-label').textContent = `Reporting listing: "${item.title}"`;
  $('report-error').hidden = true;
  $('report-form').reset();
  $('report-dialog').showModal();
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
  if ($('list-dialog').open) {
    syncListModalAuthState();
  }
}

async function loadSession() {
  try {
    const res = await fetch(csApiUrl('/api/auth/me'), { credentials: 'include' });
    if (!res.ok) return;
    const data = await res.json();
    currentUser = data.user || null;
    renderAuthHeader();
    fetchListings();
    refreshUnreadBadge();
  } catch {
    // Ignore offline error on initial load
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

function openAuthDialog(title = 'Sign in') {
  $('auth-title').textContent = title;
  showAuthStep('request');
  $('auth-dialog').showModal();
  $('auth-name').focus();
}

function showInfoModal(title, message) {
  $('info-title').textContent = title;
  $('info-body').innerHTML = `
    <p style="margin-top:0">${esc(message)}</p>
    <button type="button" class="btn-sun" id="info-ok">Got it</button>
  `;
  $('info-ok').onclick = () => $('info-dialog').close();
  $('info-dialog').showModal();
}

function wireAuthEvents() {
  $('signin-btn').addEventListener('click', () => {
    reopenListAfterAuth = false;
    pendingThreadListingId = null;
    openAuthDialog();
  });
  $('close-auth-modal').addEventListener('click', () => {
    reopenListAfterAuth = false;
    pendingThreadListingId = null;
    $('auth-dialog').close();
  });

  $('auth-back-btn').addEventListener('click', () => {
    showAuthStep('request');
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
      await fetchListings();
      refreshUnreadBadge();

      if (pendingSaveListingId) {
        const targetId = pendingSaveListingId;
        pendingSaveListingId = null;
        await toggleSaveItem(targetId);
      }

      if (pendingThreadListingId) {
        const targetId = pendingThreadListingId;
        pendingThreadListingId = null;
        await startConversation(targetId);
        return;
      }

      if (reopenListAfterAuth) {
        reopenListAfterAuth = false;
        syncListModalAuthState();
        updateLivePreview();
        $('list-dialog').showModal();
      }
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
      savedIds = new Set();
      state.favOnly = false;
      if ($('fav-toggle')) $('fav-toggle').setAttribute('aria-pressed', 'false');
      renderAuthHeader();
      fetchListings();
      refreshUnreadBadge();
    }
  });
}

function wireEvents() {
  $('hero-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.q = $('hero-q').value;
    state.cat = $('hero-cat').value;
    syncFilterChips();
    fetchListings();
    $('browse').scrollIntoView({ behavior: 'smooth' });
  });

  $('hero-q').addEventListener('input', (e) => {
    state.q = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(fetchListings, 150);
  });

  $('hero-cat').addEventListener('change', (e) => {
    state.cat = e.target.value;
    syncFilterChips();
    fetchListings();
  });

  document.querySelectorAll('.pop-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const term = chip.dataset.pop || '';
      $('hero-q').value = term;
      state.q = term;
      fetchListings();
      $('browse').scrollIntoView({ behavior: 'smooth' });
    });
  });

  const summaryStrip = $('category-summary-strip');
  if (summaryStrip) {
    summaryStrip.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-summary-cat]');
      if (!btn) return;
      const picked = btn.dataset.summaryCat;
      state.cat = state.cat === picked ? '' : picked;
      $('hero-cat').value = state.cat;
      syncFilterChips();
      fetchListings();
    });
  }

  $('filter-deal').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-deal]');
    if (!btn) return;
    state.deal = state.deal === btn.dataset.deal ? '' : btn.dataset.deal;
    syncFilterChips();
    fetchListings();
  });

  $('filter-cat').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    state.cat = state.cat === btn.dataset.cat ? '' : btn.dataset.cat;
    $('hero-cat').value = state.cat;
    syncFilterChips();
    fetchListings();
  });

  $('filter-cond').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cond]');
    if (!btn) return;
    state.condition = state.condition === btn.dataset.cond ? '' : btn.dataset.cond;
    syncFilterChips();
    fetchListings();
  });

  $('filter-price').addEventListener('input', (e) => {
    state.maxPrice = Number(e.target.value);
    $('max-price-label').textContent = state.maxPrice >= 1500 ? 'Any' : `Up to ₹${state.maxPrice}`;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(fetchListings, 100);
  });

  $('filter-spot').addEventListener('change', (e) => {
    state.spot = e.target.value;
    fetchListings();
  });

  $('sort-by').addEventListener('change', (e) => {
    state.sort = e.target.value;
    fetchListings();
  });

  $('clear-filters').addEventListener('click', clearAllFilters);

  const activeBar = $('active-filters-bar');
  if (activeBar) {
    activeBar.addEventListener('click', (e) => {
      const pill = e.target.closest('[data-clear-key]');
      if (!pill) return;
      const key = pill.dataset.clearKey;
      if (key === 'all') {
        clearAllFilters();
        return;
      }
      if (key === 'q') {
        state.q = '';
        $('hero-q').value = '';
      } else if (key === 'cat') {
        state.cat = '';
        $('hero-cat').value = '';
      } else if (key === 'deal') {
        state.deal = '';
      } else if (key === 'condition') {
        state.condition = '';
      } else if (key === 'maxPrice') {
        state.maxPrice = 1500;
        $('filter-price').value = '1500';
        $('max-price-label').textContent = 'Any';
      } else if (key === 'spot') {
        state.spot = '';
        $('filter-spot').value = '';
      } else if (key === 'favOnly') {
        state.favOnly = false;
        $('fav-toggle').setAttribute('aria-pressed', 'false');
        renderGrid();
        return;
      }
      syncFilterChips();
      fetchListings();
    });
  }

  $('fav-toggle').addEventListener('click', () => {
    if (!currentUser) {
      pendingThreadListingId = null;
      reopenListAfterAuth = false;
      openAuthDialog('Sign in to view your Wishlist');
      return;
    }
    state.favOnly = !state.favOnly;
    $('fav-toggle').setAttribute('aria-pressed', String(state.favOnly));
    renderGrid();
    $('browse').scrollIntoView({ behavior: 'smooth' });
  });

  $('theme-toggle').addEventListener('click', () => {
    const root = document.documentElement;
    const current = root.getAttribute('data-theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = current ? current === 'dark' : prefersDark;
    root.setAttribute('data-theme', isDark ? 'light' : 'dark');
  });

  $('open-filters').addEventListener('click', () => {
    $('filters-panel').classList.toggle('open');
  });
  $('close-filters').addEventListener('click', () => {
    $('filters-panel').classList.remove('open');
  });

  $('grid').addEventListener('click', (e) => {
    if (e.target.closest('.seller-profile-link')) {
      e.stopPropagation();
      return;
    }

    const saveBtn = e.target.closest('[data-save]');
    if (saveBtn) {
      e.stopPropagation();
      toggleSaveItem(Number(saveBtn.dataset.save));
      return;
    }

    const editBtn = e.target.closest('[data-edit]');
    if (editBtn) {
      e.stopPropagation();
      const item = serverItems.find((entry) => entry.id === Number(editBtn.dataset.edit));
      if (item) openListModal(item);
      return;
    }

    const relistBtn = e.target.closest('[data-relist]');
    if (relistBtn) {
      e.stopPropagation();
      updateListingStatus(Number(relistBtn.dataset.relist), 'Available');
      return;
    }

    const markSoldBtn = e.target.closest('[data-mark-sold]');
    if (markSoldBtn) {
      e.stopPropagation();
      updateListingStatus(Number(markSoldBtn.dataset.markSold), 'Sold');
      return;
    }

    const deleteBtn = e.target.closest('[data-delete]');
    if (deleteBtn) {
      e.stopPropagation();
      deleteListingById(Number(deleteBtn.dataset.delete));
      return;
    }

    const msgBtn = e.target.closest('[data-message]');
    if (msgBtn) {
      e.stopPropagation();
      startConversation(Number(msgBtn.dataset.message));
      return;
    }

    const card = e.target.closest('[data-id]');
    if (card) {
      openItemDetail(Number(card.dataset.id));
    }
  });

  $('grid').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const card = e.target.closest('[data-id]');
      if (card) {
        e.preventDefault();
        openItemDetail(Number(card.dataset.id));
      }
    }
  });

  // Add / Edit item modal + photo upload + live preview
  $('open-list-modal').addEventListener('click', () => openListModal());
  $('close-list-modal').addEventListener('click', () => $('list-dialog').close());
  $('cancel-list-modal').addEventListener('click', () => $('list-dialog').close());

  $('list-signin-trigger').addEventListener('click', () => {
    reopenListAfterAuth = true;
    $('list-dialog').close();
    openAuthDialog();
  });

  $('form-deal').addEventListener('change', (e) => {
    updatePriceFieldsVisibility(e.target.value);
    updateLivePreview();
  });

  $('list-form').addEventListener('input', updateLivePreview);

  $('item-pic').addEventListener('change', (e) => {
    handleSelectedImageFile(e.target.files[0]);
  });

  $('clear-photo-btn').addEventListener('click', clearDraftPhoto);

  const dropzone = $('photo-dropzone');
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragover');
  });
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleSelectedImageFile(file);
  });

  $('list-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentUser) {
      syncListModalAuthState();
      return;
    }

    const form = e.target;
    const submitBtn = $('list-submit-btn');
    const errEl = $('list-form-error');
    errEl.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = state.editingId ? 'Saving...' : 'Publishing...';

    try {
      let photoUrl = state.existingPhotoUrl;
      if (state.draftBlob) {
        photoUrl = await uploadPhotoBlob(state.draftBlob);
      }

      const data = Object.fromEntries(new FormData(form).entries());
      const payload = {
        title: data.title.trim(),
        description: data.note.trim(),
        category: data.cat,
        dealType: data.deal,
        price: data.deal === 'Sell' ? Number(data.price) : 0,
        originalPrice: data.deal === 'Sell' && data.originalPrice ? Number(data.originalPrice) : 0,
        condition: data.condition,
        courseCode: data.code.trim(),
        pickupSpot: data.spot,
        photoUrl
      };

      if (state.editingId) {
        await apiRequest(`/api/listings/${state.editingId}`, 'PATCH', payload);
      } else {
        await apiRequest('/api/listings', 'POST', payload);
      }

      clearDraftPhoto();
      form.reset();
      state.editingId = null;
      $('list-dialog').close();
      await fetchListings();
      refreshUnreadBadge();
      $('browse').scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = !currentUser;
      submitBtn.textContent = state.editingId ? 'Save changes' : 'Publish listing';
    }
  });

  $('close-detail-modal').addEventListener('click', () => $('detail-dialog').close());
  $('close-info-modal').addEventListener('click', () => $('info-dialog').close());

  $('close-report-modal').addEventListener('click', () => $('report-dialog').close());
  $('cancel-report-modal').addEventListener('click', () => $('report-dialog').close());
  $('report-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!reportListingId) return;
    const btn = $('report-submit-btn');
    const errEl = $('report-error');
    errEl.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Submitting...';

    try {
      const data = await apiRequest('/api/reports', 'POST', {
        targetType: 'listing',
        listingId: reportListingId,
        reason: $('report-reason').value,
        details: $('report-details').value.trim()
      });
      $('report-dialog').close();
      await fetchListings();
      showInfoModal('Report submitted', data.message);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit report';
    }
  });

  wireAuthEvents();
}

populateSelects();
readInitialQueryParams();
wireEvents();
loadSession();

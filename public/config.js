// Runtime API base URL for split hosting (Cloudflare Pages frontend -> Railway backend).
// Leave empty ('') for local or single-origin deployments.
window.CAMPUSSWAP_API_BASE = window.CAMPUSSWAP_API_BASE || '';

window.csApiUrl = function csApiUrl(path) {
  const base = String(window.CAMPUSSWAP_API_BASE || '').replace(/\/+$/, '');
  if (!base || /^https?:\/\//i.test(path)) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
};

window.csAssetUrl = function csAssetUrl(path) {
  if (!path) return '';
  const value = String(path);
  if (value.startsWith('/uploads/')) {
    return window.csApiUrl(value);
  }
  return value;
};

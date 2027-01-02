if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
  sessionStorage.removeItem(REVIEW_CACHE_KEY);
  return;
}
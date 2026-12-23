// Light or dark. Loaded before the page is drawn, so nobody who chose dark sees a white flash.
(() => {
  const night = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    let choice = null;
    try { choice = localStorage.getItem('appearance'); } catch { /* storage is off */ }
    const mode = choice === 'light' || choice === 'dark' ? choice : night.matches ? 'dark' : 'light';
    document.documentElement.dataset.mode = mode;
    dispatchEvent(new Event('mode'));
  };
  night.addEventListener('change', apply);
  addEventListener('storage', apply); // chosen in another tab
  addEventListener('appearance', apply); // chosen here, see js/theme.js
  apply();
  // Somebody signed in on this device waits for the league, not for an introduction to it.
  try { if (localStorage.getItem('league:last:/api/me')) document.documentElement.dataset.known = ''; } catch { /* storage is off */ }
})();

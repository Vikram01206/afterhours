// Before anything is drawn, so a dark page never flashes light. The rest is in src/lib/theme.ts.
(function () {
  var theme = 'auto';
  try {
    theme = JSON.parse(localStorage.getItem('afterhours:prefs')).state.theme || 'auto';
  } catch (e) {}
  var night = theme === 'night' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = night ? 'night' : 'day';
  if (night) document.querySelector('meta[name="theme-color"]').content = '#1b1c17';
})();

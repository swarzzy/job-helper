// Light or dark. Follows the system until the button is used, then remembers.
// Loaded before the page is drawn, so the wrong theme never flashes.

(() => {
  const system = matchMedia('(prefers-color-scheme: light)');
  let saved = null;
  try { saved = localStorage.getItem('theme'); } catch { /* storage is off: follow the system */ }

  function apply() {
    const theme = saved ?? (system.matches ? 'light' : 'dark');
    document.documentElement.dataset.theme = theme;
    const button = document.getElementById('theme');
    if (!button) return;
    button.title = `Switch to ${theme === 'light' ? 'dark' : 'light'} mode`;
    button.setAttribute('aria-label', button.title);
  }

  apply();
  system.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    document.getElementById('theme').onclick = () => {
      saved = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      try { localStorage.setItem('theme', saved); } catch { /* lasts until the page is closed */ }
      apply();
    };
  });
})();

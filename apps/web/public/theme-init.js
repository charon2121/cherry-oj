/* global document, window */
// Apply the saved mode before the first paint, including pre-migration preferences.
(function initializeTheme() {
  const root = document.documentElement;
  try {
    const key = 'cherry-oj.theme';
    const stored = window.localStorage.getItem(key);
    const mode = stored === 'light' || stored === 'cherry-white' ? 'light' : 'dark';
    root.classList.toggle('dark', mode === 'dark');
    root.dataset.theme = mode;
    root.dataset.colorScheme = mode;
    if (stored !== null && stored !== mode) {
      if (stored === 'cherry-white' || stored === 'cherry-black')
        window.localStorage.setItem(key, mode);
      else window.localStorage.removeItem(key);
    }
  } catch {
    // index.html supplies the default if the preference cannot be read.
  }
})();

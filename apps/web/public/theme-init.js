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
  // Only the canvas is visible before React mounts. Restore its tint before first paint.
  try {
    const palette = JSON.parse(window.localStorage.getItem('cherry-oj.palette'));
    if (
      Number.isFinite(palette?.base) &&
      palette.base >= 0 &&
      palette.base <= 0.02 &&
      Number.isFinite(palette.hue) &&
      palette.hue >= 0 &&
      palette.hue <= 360 &&
      (palette.base !== 0.0015 || palette.hue !== 253.83)
    ) {
      root.toggleAttribute('data-palette', true);
      const hue = [70, 235].includes(palette.baseHue) ? palette.baseHue : palette.hue;
      root.style.setProperty('--palette-hue', String(hue));
      root.style.setProperty('--palette-base', String(palette.base));
    } else if (['warm', 'cool', 'accent'].includes(palette?.tone)) {
      root.dataset.tone = palette.tone;
      if (palette.tone !== 'accent') {
        root.toggleAttribute('data-palette', true);
        root.style.setProperty('--palette-hue', palette.tone === 'warm' ? '70' : '235');
        root.style.setProperty('--palette-base', '0.01');
      }
      if (
        palette.tone === 'accent' &&
        typeof palette.accent === 'string' &&
        /^#[0-9a-f]{6}$/i.test(palette.accent)
      ) {
        root.style.setProperty('--accent', palette.accent);
      }
    }
  } catch {
    // Invalid or inaccessible preferences leave the HeroUI canvas untouched.
  }
})();

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';

import type { ThemeId } from '@/lib/theme/preferences';

import {
  applyPalette,
  type Palette,
  paletteStorageKey,
  persistPalette,
  readPalette,
} from './palette';
import {
  createBrowserThemeController,
  type ThemeSetResult,
  type ThemeSnapshot,
} from './theme-runtime';

export type ThemeContextValue = ThemeSnapshot &
  Readonly<{
    setTheme: (themeId: ThemeId) => ThemeSetResult;
    palette: Palette;
    previewPalette: (draft: Palette | null) => void;
    savePalette: (palette: Palette) => boolean;
  }>;

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [saved, setSaved] = useState(readPalette);
  const [draft, previewPalette] = useState<Palette | null>(null);
  const palette = draft ?? saved;
  const savePalette = useCallback((next: Palette) => {
    if (!persistPalette(next)) return false;
    setSaved(next);
    previewPalette(null);
    return true;
  }, []);

  useEffect(() => {
    const synchronize = (event: StorageEvent) => {
      if (event.key !== paletteStorageKey && event.key !== null) return;
      setSaved(readPalette());
    };
    window.addEventListener('storage', synchronize);
    return () => window.removeEventListener('storage', synchronize);
  }, []);

  const [controller] = useState(() => createBrowserThemeController());
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );

  useLayoutEffect(() => {
    applyPalette(document.documentElement, palette);
  }, [palette]);

  // 主题切换、画板预览、取消和跨标签同步都要让前景与背景同帧更新。
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add('theme-switching');
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => root.classList.remove('theme-switching'));
    });
    return () => {
      cancelAnimationFrame(frame);
      root.classList.remove('theme-switching');
    };
  }, [palette, snapshot.themeId]);

  useEffect(() => controller.start(), [controller]);

  const value = useMemo<ThemeContextValue>(
    () => ({ ...snapshot, setTheme: controller.setTheme, palette, previewPalette, savePalette }),
    [controller, snapshot, palette, savePalette],
  );

  return <ThemeContext value={value}>{children}</ThemeContext>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (context === null) {
    throw new Error('useTheme must be used within ThemeProvider.');
  }
  return context;
}

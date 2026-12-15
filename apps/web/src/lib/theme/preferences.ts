export const themeRegistry = [
  { id: 'dark', label: '深色', colorScheme: 'dark' },
  { id: 'light', label: '浅色', colorScheme: 'light' },
] as const;
export function migratePreference(value: unknown) {
  if (value === 'cherry-black') return 'dark';
  if (value === 'cherry-white') return 'light';
  return value;
}

export type ThemeDefinition = (typeof themeRegistry)[number];
export type ThemeId = ThemeDefinition['id'];
export type ThemeColorScheme = ThemeDefinition['colorScheme'];

export const themeSelectorAttribute = 'data-theme';
export const colorSchemeAttribute = 'data-color-scheme';
export const defaultThemeId: ThemeId = 'dark';
export const fallbackThemeId: ThemeId = 'dark';
export const themeStorageKey = 'cherry-oj.theme';
export const followSystemByDefault = false;

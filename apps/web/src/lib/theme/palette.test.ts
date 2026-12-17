import { wcagContrast } from 'culori';
import { afterEach, expect, it } from 'vitest';

import {
  accentHex,
  applyPalette,
  defaultPalette,
  fromHex,
  matchingPreset,
  paletteStorageKey,
  persistPalette,
  presets,
  readPalette,
} from './palette';

afterEach(() => {
  window.localStorage.removeItem(paletteStorageKey);
});

it.each([
  'invalid json',
  'null',
  JSON.stringify({ ...defaultPalette, accent: 'var(--foreground)' }),
  JSON.stringify({ ...defaultPalette, accent: '#12345678' }),
  JSON.stringify({ ...defaultPalette, tone: 'other' }),
  JSON.stringify({ ...defaultPalette, radius: -1 }),
  JSON.stringify({ ...defaultPalette, base: 0.04 }),
  JSON.stringify({ ...defaultPalette, hue: 361 }),
  JSON.stringify({ ...defaultPalette, font: 'not-a-font' }),
  JSON.stringify({ ...defaultPalette, fieldRadius: 80 }),
])('ignores a damaged palette without applying any of its values: %s', (value) => {
  window.localStorage.setItem(paletteStorageKey, value);
  expect(readPalette()).toEqual(defaultPalette);
});

function expectDefaultPalette(root: HTMLElement) {
  const clean = document.createElement('div');
  applyPalette(clean, defaultPalette);
  expect(root.style.cssText).toBe(clean.style.cssText);
  expect(root).not.toHaveAttribute('data-palette');
  expect(root.dataset.accentText).toBe('light');
}

it('keeps field and control radii independent and resets all overrides together', () => {
  const root = document.createElement('div');
  applyPalette(root, { ...defaultPalette, radius: 0, base: 0.02, ...fromHex('#018362', 0) });
  expect(root.style.getPropertyValue('--radius')).toBe('0px');
  expect(root.style.getPropertyValue('--field-radius')).toBe('12px');
  applyPalette(root, defaultPalette);
  expectDefaultPalette(root);
});

it.each([
  ['#ffffff', 'dark'],
  ['#000033', 'light'],
  ['#757575', 'light'],
  ['#767676', 'light'],
  ['#0485f7', 'light'],
  ['#6b00ff', 'light'],
  ['#00cbff', 'dark'],
])('chooses contrasting text on %s', (accent, text) => {
  const root = document.createElement('div');
  applyPalette(root, { ...defaultPalette, ...fromHex(accent, 0) });
  expect(root.dataset.accentText).toBe(text);
  expect(
    wcagContrast(root.style.getPropertyValue('--accent'), text === 'light' ? '#fff' : '#000'),
  ).toBeGreaterThanOrEqual(4.5);
});

it('keeps the raw choice when previewing a saturated out-of-gamut accent', () => {
  const root = document.createElement('div');
  const palette = { ...defaultPalette, ...fromHex('#6b00ff', 0), hue: 224 };
  const hex = accentHex(palette);
  applyPalette(root, palette);
  expect(root.dataset.accentText).toBe('light');
  expect(wcagContrast(root.style.getPropertyValue('--accent'), '#fff')).toBeGreaterThanOrEqual(4.5);
  expect(persistPalette(palette)).toBe(true);
  expect(accentHex(readPalette())).toBe(hex);
});

it.each(presets)(
  'retains $name colors when customizing only typography or shape',
  ({ id, palette }) => {
    const root = document.createElement('div');
    for (const change of [{ font: 'Figtree' }, { radius: 0 }, { fieldRadius: 0 }] as const) {
      const custom = { ...palette, ...change };
      expect(persistPalette(custom)).toBe(true);
      const saved = readPalette();
      expect(saved).toEqual(custom);
      expect(matchingPreset(saved)).toBeUndefined();
      applyPalette(root, saved);
      expect(root).not.toHaveAttribute('data-preset');
      expect(root.dataset.colorPreset).toBe(id);
    }
    for (const change of [{ base: 0.02 }, { hue: 330 }, { baseHue: 70 }] as const) {
      applyPalette(root, palette);
      applyPalette(root, { ...palette, ...change });
      expect(root).not.toHaveAttribute('data-color-preset');
    }
  },
);

it.each(presets)(
  'saves the complete $name preset, including the independent vibrant setting',
  ({ id, palette }) => {
    const root = document.createElement('div');
    expect(persistPalette({ ...palette, vibrant: true })).toBe(true);
    const saved = readPalette();
    expect(saved).toEqual({ ...palette, vibrant: true });
    expect(matchingPreset(saved)?.id).toBe(id);
    applyPalette(root, saved);
    expect(root.dataset.preset).toBe(id);
    expect(root.dataset.vibrantPalette).toBe('true');
    expect(matchingPreset({ ...saved, font: '系统字体' })).toBeUndefined();
    applyPalette(root, defaultPalette);
    expect(root).not.toHaveAttribute('data-vibrant-palette');
    expectDefaultPalette(root);
  },
);

it.each([
  ['warm', 70],
  ['cool', 235],
] as const)('keeps the previous %s background distinct from the accent', (tone, hue) => {
  window.localStorage.setItem(
    paletteStorageKey,
    JSON.stringify({ tone, accent: '#378599', radius: 5, fieldRadius: 10 }),
  );
  const saved = readPalette();
  expect(accentHex(saved)).toBe('#378599');
  expect(persistPalette(saved)).toBe(true);
  const root = document.createElement('div');
  applyPalette(root, readPalette());
  expect(root.style.getPropertyValue('--palette-hue')).toBe(String(hue));
  expect(matchingPreset(saved)).toBeUndefined();
});

it('keeps the adaptive black and white accent after customizing the Uber radius', () => {
  const root = document.createElement('div');
  const uber = presets.find(({ id }) => id === 'uber')!;
  applyPalette(root, { ...uber.palette, radius: 12 });
  expect(root).not.toHaveAttribute('data-preset');
  expect(root).toHaveAttribute('data-adaptive-accent');
  applyPalette(root, defaultPalette);
  expect(root).not.toHaveAttribute('data-adaptive-accent');
});

it.each(['#FFFFFF', '#000000', '#00FF80', '#EAAF40'])(
  'keeps %s through conversion and reload',
  (hex) => {
    const palette = { ...defaultPalette, ...fromHex(hex, 0) };
    expect(persistPalette(palette)).toBe(true);
    expect(accentHex(readPalette())).toBe(hex);
  },
);

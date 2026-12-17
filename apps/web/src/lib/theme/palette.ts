import { converter, formatHex, oklch, wcagLuminance } from 'culori';
import { z } from 'zod';

export const paletteStorageKey = 'cherry-oj.palette';

export const fonts = [
  'Inter',
  'Figtree',
  'Hanken Grotesk',
  'DM Sans',
  'Public Sans',
  'Google Sans',
  'Bricolage Grotesque',
  'Varela Round',
  'Fraunces',
  'IBM Plex Mono',
  'Fredoka',
  'JetBrains Mono',
  'Instrument Sans',
  '系统字体',
] as const;

const radii = { radius: z.int().min(0).max(16), fieldRadius: z.int().min(0).max(24) };
const paletteSchema = z.strictObject({
  lightness: z.number().min(0).max(1),
  chroma: z.number().min(0).max(0.4),
  hue: z.number().min(0).max(360),
  base: z.number().min(0).max(0.02),
  // 仅旧版的冷暖底色独立于强调色。重新调整配色后统一跟随色相。
  baseHue: z.literal([70, 235]).optional(),
  font: z.enum(fonts),
  vibrant: z.boolean(),
  ...radii,
});

export type Palette = Readonly<z.infer<typeof paletteSchema>>;
type Accent = Pick<Palette, 'lightness' | 'chroma' | 'hue'>;

// 与 HeroUI Theme Builder v3.2.9 的 theme-values.ts 对齐。完整精度用于预览与预设匹配。
// https://github.com/heroui-inc/heroui/blob/v3.2.9/apps/docs/src/app/%5Blang%5D/themes/theme-values.ts
export const defaultPalette: Palette = {
  lightness: 0.6204,
  chroma: 0.195,
  hue: 253.83,
  base: 0.0015,
  font: 'Inter',
  radius: 8,
  fieldRadius: 12,
  vibrant: false,
};

function preset(name: string, swatch: string, values: Accent & Partial<Palette>) {
  return { name, swatch, id: name.toLowerCase(), palette: { ...defaultPalette, ...values } };
}

export const presets = [
  preset('Default', '#65a6ea 34%, #1414ff', defaultPalette),
  preset('Sky', '#62d7e7 34%, #006dff', { lightness: 0.78, chroma: 0.16, hue: 225 }),
  preset('Lavender', '#ed81f5 34%, #7100ff', { lightness: 0.77, chroma: 0.13, hue: 305 }),
  preset('Mint', '#55deba 34%, #238b81', { lightness: 0.82, chroma: 0.12, hue: 155 }),
  preset('Netflix', '#ff757b 34%, #ff0010', {
    lightness: 0.5814,
    chroma: 0.2349,
    hue: 27.99,
    base: 0,
    radius: 2,
    fieldRadius: 2,
  }),
  preset('Uber', '#808080 34%, #151515', {
    lightness: 0,
    chroma: 0,
    hue: 0,
    base: 0,
    radius: 4,
    fieldRadius: 4,
  }),
  preset('Spotify', '#52dcac 34%, #09583f', {
    lightness: 0.7697,
    chroma: 0.2124,
    hue: 148.67,
    base: 0.002,
    fieldRadius: 2,
  }),
  preset('Coinbase', '#4c86fa 34%, #1c1a88', {
    lightness: 0.5282,
    chroma: 0.2628,
    hue: 262.87,
    base: 0.002,
    fieldRadius: 2,
  }),
  preset('Airbnb', '#f59598 34%, #ec1020', {
    lightness: 0.6579,
    chroma: 0.2309,
    hue: 17.07,
    base: 0,
  }),
  preset('Discord', '#6e71f7 34%, #4001cd', {
    lightness: 0.5774,
    chroma: 0.2091,
    hue: 273.85,
    base: 0.01,
    radius: 4,
  }),
  preset('Rabbit', '#e8bf5a 34%, #ff2400', {
    lightness: 0.6678,
    chroma: 0.2232,
    hue: 36.66,
    base: 0.01,
    fieldRadius: 16,
  }),
];

// 画板按整套设置显示「自定义」，颜色则只随强调色和底色切换。
function resolvePresets(current: Palette) {
  const colors = presets.find(
    ({ palette }) =>
      current.baseHue === undefined &&
      palette.base === current.base &&
      palette.hue === current.hue &&
      palette.lightness === current.lightness &&
      palette.chroma === current.chroma,
  );
  const matches =
    colors?.palette.font === current.font &&
    colors.palette.radius === current.radius &&
    colors.palette.fieldRadius === current.fieldRadius;
  return { colors, exact: matches ? colors : undefined };
}

export function matchingPreset(current: Palette) {
  return resolvePresets(current).exact;
}

export function accentHex({ lightness, chroma, hue }: Accent) {
  return formatHex({ mode: 'oklch', l: lightness, c: chroma, h: hue }).toUpperCase();
}

const linearRgb = converter('lrgb');
const defaultLuminance = wcagLuminance(accentHex(defaultPalette));

// 默认蓝及更暗的主色使用白字。在线性 RGB 中按比例降低亮度，给 4.5:1 留出 8 位取整余量。
// 只调整绘制用色，预设匹配、画板取色和本地存储都保留原值。
function solidAccent(palette: Palette) {
  const hex = accentHex(palette);
  const luminance = wcagLuminance(hex);
  if (luminance > defaultLuminance) return { background: hex, text: 'dark' };
  const maxLuminance = 1.05 / 4.6 - 0.05;
  if (luminance <= maxLuminance) return { background: hex, text: 'light' };

  const { r, g, b } = linearRgb(hex)!;
  const scale = maxLuminance / luminance;
  return {
    background: formatHex({ mode: 'lrgb', r: r * scale, g: g * scale, b: b * scale }),
    text: 'light',
  };
}

export function fromHex(hex: string, previousHue: number): Accent {
  const converted = oklch(hex);
  if (!converted) throw new Error('Invalid accent color');
  const { l, c, h } = converted;
  return { lightness: Math.min(1, Math.max(0, l)), chroma: c, hue: h ?? previousHue };
}

const previousSchema = z.strictObject({
  accent: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .nullable(),
  tone: z.enum(['default', 'cool', 'warm', 'accent']),
  ...radii,
});

export function readPalette(): Palette {
  try {
    const stored = window.localStorage.getItem(paletteStorageKey);
    if (!stored) return defaultPalette;
    const data: unknown = JSON.parse(stored);
    const palette = paletteSchema.safeParse(data);
    if (palette.success) return palette.data;

    // 旧版只保存 HEX、色调和像素。保留用户的颜色与尺寸，按新滑块的强度换算底色。
    const previous = previousSchema.safeParse(data);
    if (!previous.success) return defaultPalette;
    const { accent, tone, radius, fieldRadius } = previous.data;
    return {
      ...defaultPalette,
      ...(accent && fromHex(accent, defaultPalette.hue)),
      font: '系统字体',
      baseHue: tone === 'cool' ? 235 : tone === 'warm' ? 70 : undefined,
      base: { default: defaultPalette.base, cool: 0.01, warm: 0.01, accent: 0.016 }[tone],
      radius,
      fieldRadius,
    };
  } catch {
    return defaultPalette;
  }
}

export function persistPalette(palette: Palette): boolean {
  try {
    if (matchingPreset(palette)?.id === 'default' && !palette.vibrant) {
      window.localStorage.removeItem(paletteStorageKey);
    } else {
      window.localStorage.setItem(paletteStorageKey, JSON.stringify(palette));
    }
    return true;
  } catch {
    return false;
  }
}

export function applyPalette(root: HTMLElement, palette: Palette) {
  const { hue, chroma, lightness, base, radius, fieldRadius, font, vibrant } = palette;
  const { exact, colors } = resolvePresets(palette);
  if (exact) root.dataset.preset = exact.id;
  else delete root.dataset.preset;
  if (colors) root.dataset.colorPreset = colors.id;
  else delete root.dataset.colorPreset;
  if (vibrant) root.dataset.vibrantPalette = 'true';
  else delete root.dataset.vibrantPalette;

  delete root.dataset.tone;
  const baseHue = palette.baseHue ?? hue;
  const tinted = base !== defaultPalette.base || baseHue !== defaultPalette.hue;
  const adaptive = lightness === 0 && chroma === 0 && hue === 0;
  root.toggleAttribute('data-adaptive-accent', adaptive);
  root.toggleAttribute('data-palette', tinted);
  root.style.setProperty('--palette-hue', tinted ? String(baseHue) : null);
  root.style.setProperty('--palette-base', tinted ? String(base) : null);
  const accent = solidAccent(palette);
  root.dataset.accentText = accent.text;
  root.style.setProperty(
    '--accent',
    adaptive ? 'light-dark(oklch(0 0 0), oklch(0.9848 0 0))' : accent.background,
  );
  root.style.setProperty(
    '--font-sans',
    font === 'Inter'
      ? null
      : font === '系统字体'
        ? 'system-ui, sans-serif'
        : `"${font}", system-ui, sans-serif`,
  );
  root.style.setProperty('--radius', radius === defaultPalette.radius ? null : radius + 'px');
  root.style.setProperty(
    '--field-radius',
    radius === defaultPalette.radius && fieldRadius === defaultPalette.fieldRadius
      ? null
      : fieldRadius + 'px',
  );
}

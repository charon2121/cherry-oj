#!/usr/bin/env node
/* global console, process */
/*
 * Cherry OJ Web Design System — Parametric Theme Config Compiler (v3.0)
 *
 * Reads design-system/theme-config.json (HeroUI-style parametric levers:
 * accent OKLCH, base tint OKLCH, dark surface lightness, radius, formRadius, fontFamily, defaultTheme)
 * and deterministically compiles tokens.foundation.css, themes/*.css,
 * tokens.css, and design-tokens.json while guaranteeing WCAG 2.2 AA contrast.
 */

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateOutputs, resolveInputPath, rootDir } from "./build.mjs";

const scriptFile = fileURLToPath(import.meta.url);

export const RADIUS_PRESETS = Object.freeze({
  none: "0px",
  small: "6px",
  medium: "12px",
  large: "16px"
});

export const FORM_RADIUS_PRESETS = Object.freeze({
  none: "0px",
  small: "6px",
  medium: "10px",
  large: "12px",
  full: "9999px"
});

export const FONT_FAMILY_PRESETS = Object.freeze({
  inter: {
    display:
      '"Inter Variable", "Inter", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "SF Pro Display", -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", Roboto, sans-serif',
    body:
      '"Inter Variable", "Inter", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "SF Pro Display", -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", Roboto, sans-serif'
  },
  system: {
    display:
      '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "SF Pro Display", system-ui, "Segoe UI", Roboto, sans-serif',
    body:
      '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "SF Pro Display", system-ui, "Segoe UI", Roboto, sans-serif'
  },
  mono: {
    display:
      '"Berkeley Mono", "JetBrains Mono Variable", "JetBrains Mono", "PingFang SC", "Microsoft YaHei", ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Monaco, Consolas, monospace',
    body:
      '"Berkeley Mono", "JetBrains Mono Variable", "JetBrains Mono", "PingFang SC", "Microsoft YaHei", ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Monaco, Consolas, monospace'
  }
});

// ---- Pure OKLCH -> sRGB conversion (Björn Ottosson's Oklab matrices) ----

function oklchToLinearRgb(L, C, H) {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return {
    r: +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  };
}

function inSrgbGamut({ r, g, b }) {
  const eps = 1e-6;
  return r >= -eps && r <= 1 + eps && g >= -eps && g <= 1 + eps && b >= -eps && b <= 1 + eps;
}

function linearToSrgbChannel(value) {
  const clamped = Math.min(1, Math.max(0, value));
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;
}

function toHexByte(channel) {
  return Math.round(Math.min(1, Math.max(0, channel)) * 255)
    .toString(16)
    .padStart(2, "0");
}

/**
 * Convert OKLCH (L in [0,1], C >= 0, H in [0,360]) to gamut-mapped #rrggbb hex.
 * Uses binary search on chroma when outside sRGB gamut so hue & lightness stay faithful.
 */
export function oklchToHex(L, C, H) {
  const clampedL = Math.min(1, Math.max(0, L));
  const clampedC = Math.max(0, C);
  const normalizedH = ((H % 360) + 360) % 360;

  let rgb = oklchToLinearRgb(clampedL, clampedC, normalizedH);
  if (!inSrgbGamut(rgb) && clampedC > 0) {
    let low = 0;
    let high = clampedC;
    for (let i = 0; i < 20; i += 1) {
      const mid = (low + high) / 2;
      const candidate = oklchToLinearRgb(clampedL, mid, normalizedH);
      if (inSrgbGamut(candidate)) {
        low = mid;
        rgb = candidate;
      } else {
        high = mid;
      }
    }
  }

  return `#${toHexByte(linearToSrgbChannel(rgb.r))}${toHexByte(linearToSrgbChannel(rgb.g))}${toHexByte(linearToSrgbChannel(rgb.b))}`;
}

// ---- WCAG 2.2 luminance & contrast helpers ----

function parseHex(hex) {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16) / 255,
    g: Number.parseInt(hex.slice(3, 5), 16) / 255,
    b: Number.parseInt(hex.slice(5, 7), 16) / 255
  };
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex) {
  const { r, g, b } = parseHex(hex);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrastRatio(hexA, hexB) {
  const lA = relativeLuminance(hexA);
  const lB = relativeLuminance(hexB);
  return (Math.max(lA, lB) + 0.05) / (Math.min(lA, lB) + 0.05);
}

/**
 * Adjust OKLCH lightness along `direction` (+1 lighter, -1 darker) until `color`
 * achieves at least `minContrast` against every background in `backgrounds`.
 */
function ensureContrast(L, C, H, backgrounds, minContrast, direction) {
  let candidateL = Math.min(0.98, Math.max(0.08, L));
  for (let step = 0; step < 60; step += 1) {
    const hex = oklchToHex(candidateL, C, H);
    const worst = Math.min(...backgrounds.map((bg) => contrastRatio(hex, bg)));
    if (worst >= minContrast) {
      return { hex, L: candidateL };
    }
    candidateL = Math.min(0.98, Math.max(0.08, candidateL + direction * 0.015));
  }
  return { hex: oklchToHex(candidateL, C, H), L: candidateL };
}

export function validateThemeConfig(config) {
  if (config === null || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("theme-config.json must be a JSON object");
  }
  if (config.schemaVersion !== 1) {
    throw new Error("theme-config.json schemaVersion must be 1");
  }
  if (!["cherry-black", "cherry-white"].includes(config.defaultTheme)) {
    throw new Error(`theme-config.json defaultTheme must be "cherry-black" or "cherry-white"`);
  }
  if (!config.accent || typeof config.accent !== "object") {
    throw new Error("theme-config.json must define accent { lightness, chroma, hue }");
  }
  const { lightness, chroma, hue } = config.accent;
  if (typeof lightness !== "number" || lightness < 0.2 || lightness > 0.85) {
    throw new Error("theme-config.json accent.lightness must be a number in [0.2, 0.85]");
  }
  if (typeof chroma !== "number" || chroma < 0 || chroma > 0.37) {
    throw new Error("theme-config.json accent.chroma must be a number in [0, 0.37]");
  }
  if (typeof hue !== "number" || hue < 0 || hue > 360) {
    throw new Error("theme-config.json accent.hue must be a number in [0, 360]");
  }
  if (!config.base || typeof config.base !== "object") {
    throw new Error("theme-config.json must define base { chroma, hue }");
  }
  if (typeof config.base.chroma !== "number" || config.base.chroma < 0 || config.base.chroma > 0.04) {
    throw new Error("theme-config.json base.chroma must be a number in [0, 0.04]");
  }
  if (typeof config.base.hue !== "number" || config.base.hue < 0 || config.base.hue > 360) {
    throw new Error("theme-config.json base.hue must be a number in [0, 360]");
  }
  const { darkSurfaceLightnessOffset } = config;
  if (
    darkSurfaceLightnessOffset !== undefined &&
    (!Number.isFinite(darkSurfaceLightnessOffset) ||
      darkSurfaceLightnessOffset < -0.1 ||
      darkSurfaceLightnessOffset > 0)
  ) {
    throw new Error("theme-config.json darkSurfaceLightnessOffset must be a number in [-0.1, 0]");
  }
  if (!(config.radius in RADIUS_PRESETS)) {
    throw new Error(`theme-config.json radius must be one of: ${Object.keys(RADIUS_PRESETS).join(", ")}`);
  }
  if (!(config.formRadius in FORM_RADIUS_PRESETS)) {
    throw new Error(`theme-config.json formRadius must be one of: ${Object.keys(FORM_RADIUS_PRESETS).join(", ")}`);
  }
  if (!(config.fontFamily in FONT_FAMILY_PRESETS)) {
    throw new Error(`theme-config.json fontFamily must be one of: ${Object.keys(FONT_FAMILY_PRESETS).join(", ")}`);
  }
}

export function renderFoundationCss(config) {
  const fonts = FONT_FAMILY_PRESETS[config.fontFamily];
  const radius = RADIUS_PRESETS[config.radius];
  const fieldRadius = FORM_RADIUS_PRESETS[config.formRadius];

  return `/*
 * Cherry OJ Web Design System — Foundation Tokens (v3.0)
 * Compiled from design-system/theme-config.json via tools/apply-config.mjs.
 */

:root {
  /* Typography (parametric fontFamily: ${config.fontFamily}) */
  --ds-font-display: ${fonts.display};
  --ds-font-body: ${fonts.body};
  --ds-font-mono: "Berkeley Mono", "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace;
  --ds-font-features: "cv01", "ss03";

  --ds-weight-light: 400;
  --ds-weight-regular: 400;
  --ds-weight-body: 500;
  --ds-weight-heading: 600;

  /* Type scale: 14px primary UI text and 15px reading prose for comfortable Chinese legibility */
  --ds-text-tiny: 11px;
  --ds-text-micro: 11px;
  --ds-text-xs: 12px;
  --ds-text-cap: 12px;
  --ds-text-sm: 14px;
  --ds-text-15: 15px;
  --ds-text-base: 15px;
  --ds-text-17: 18px;
  --ds-text-lg: 18px;
  --ds-text-h3: 20px;
  --ds-text-xl: 22px;
  --ds-text-2xl: 26px;
  --ds-text-3xl: 36px;
  --ds-text-display-lg: 48px;
  --ds-text-4xl: 56px;

  --ds-leading-body: 1.55;
  --ds-leading-tight: 1.2;
  --ds-leading-heading: 1.25;
  --ds-leading-h2: 1.3;
  --ds-leading-label: 1.35;
  --ds-leading-relaxed: 1.65;

  --ds-tracking-display: -0.015em;
  --ds-tracking-heading: -0.01em;
  --ds-tracking-body: 0em;
  --ds-tracking-caption: 0em;
  --ds-tracking-eyebrow: 0.06em;

  /* Spacing */
  --ds-space-px: 1px;
  --ds-space-half: 2px;
  --ds-space-1: 4px;
  --ds-space-1x: 6px;
  --ds-space-2: 8px;
  --ds-space-2x: 10px;
  --ds-space-3: 12px;
  --ds-space-4: 16px;
  --ds-space-4x: 18px;
  --ds-space-5: 20px;
  --ds-space-5x: 22px;
  --ds-space-6: 24px;
  --ds-space-7: 28px;
  --ds-space-8: 32px;
  --ds-space-9: 36px;
  --ds-space-12: 48px;

  --ds-section-y-desktop: 64px;
  --ds-section-y-tablet: 40px;
  --ds-section-y-phone: 24px;

  /* Parametric Shape & Radius (radius: ${config.radius}, formRadius: ${config.formRadius}) */
  --ds-radius: ${radius};
  --ds-field-radius: ${fieldRadius};
  --ds-radius-item: calc(var(--ds-radius) * 0.75);
  --ds-radius-card: calc(var(--ds-radius) * 1.25);
  --ds-radius-dialog: calc(var(--ds-radius) * 1.35);
  --ds-radius-badge: min(var(--ds-radius-pill), calc(var(--ds-field-radius) * 0.75));

  /* Legacy & fixed radius ladder */
  --ds-radius-micro: 4px;
  --ds-radius-xs: 6px;
  --ds-radius-sm: 6px;
  --ds-radius-md: 8px;
  --ds-radius-lg: 8px;
  --ds-radius-xl: 14px;
  --ds-radius-2xl: 20px;
  --ds-radius-pill: 9999px;
  --ds-radius-circle: 50%;
  --ds-radius-image-top: var(--ds-radius-card) var(--ds-radius-card) 0 0;
  --ds-focus-width: 1px;
  --ds-focus-offset: -1px;

  /* Overlay & border */
  --ds-overlay-blur: 4px;
  --ds-overlay-blur-strong: 8px;
  --ds-hairline: 1px;

  /* Motion */
  --ds-motion-fast: 150ms;
  --ds-motion-base: 200ms;
  --ds-motion-slow: 280ms;
  --ds-ease-standard: cubic-bezier(0.16, 1, 0.3, 1);

  /* Layout */
  --ds-container-max: 1200px;
  --ds-container-gutter-desktop: 24px;
  --ds-container-gutter-tablet: 16px;
  --ds-container-gutter-phone: 12px;
  --ds-breakpoint-mobile-sm: 600px;
  --ds-breakpoint-mobile: 640px;
  --ds-breakpoint-tablet: 768px;
  --ds-breakpoint-desktop-sm: 1024px;
  --ds-breakpoint-desktop: 1280px;
  --ds-sidebar-width: 240px;
  --ds-admin-sidebar-collapsed-width: 64px;
  --ds-header-height: 56px;
  --ds-shell-inset: 12px;
  --ds-item-height: 36px;
}

@media (prefers-reduced-motion: reduce) {
  :root {
    --ds-motion-fast: 0ms;
    --ds-motion-base: 0ms;
    --ds-motion-slow: 0ms;
  }
}
`;
}

function buildBrandTokens(config, mode, neutralSurfaces) {
  const { lightness: L, chroma: C, hue: H } = config.accent;
  const rawSurface = oklchToHex(L, C, H);
  const whiteContrast = contrastRatio("#ffffff", rawSurface);
  const darkContrast = contrastRatio("#111113", rawSurface);
  const useWhiteOnBrand = whiteContrast >= darkContrast;
  const onBrand = useWhiteOnBrand ? "#ffffff" : "#111113";
  const surfaceDir = useWhiteOnBrand ? -1 : 1;

  const brandSurface = ensureContrast(L, C, H, [onBrand], 4.6, surfaceDir);
  const hoverOffset = mode === "dark" ? 0.035 : -0.04;
  const activeOffset = mode === "dark" ? -0.035 : -0.08;
  const brandHover = ensureContrast(brandSurface.L + hoverOffset, C, H, [onBrand], 4.55, surfaceDir);
  const brandActive = ensureContrast(brandSurface.L + activeOffset, C, H, [onBrand], 4.55, surfaceDir);

  if (mode === "dark") {
    const brandSoft = oklchToHex(0.24, Math.min(C * 0.36, 0.075), H);
    const brandFg = ensureContrast(0.71, Math.min(C, 0.195), H, [...neutralSurfaces, brandSoft], 4.65, 1);
    const brandFgHover = ensureContrast(
      Math.min(0.84, brandFg.L + 0.055),
      Math.min(C * 0.9, 0.175),
      H,
      [...neutralSurfaces, brandSoft],
      4.65,
      1
    );
    const onBrandSoft = ensureContrast(0.74, Math.min(C, 0.19), H, [brandSoft], 4.8, 1);
    return {
      brandSurface: brandSurface.hex,
      brandSurfaceHover: brandHover.hex,
      brandSurfaceActive: brandActive.hex,
      onBrand,
      brandFg: brandFg.hex,
      brandFgHover: brandFgHover.hex,
      brandSoft,
      onBrandSoft: onBrandSoft.hex
    };
  }

  const brandSoft = oklchToHex(0.962, Math.min(C * 0.14, 0.028), H);
  const brandFg = ensureContrast(0.47, Math.min(C, 0.2), H, [...neutralSurfaces, brandSoft], 4.65, -1);
  const brandFgHover = ensureContrast(
    Math.max(0.32, brandFg.L - 0.055),
    Math.min(C * 0.95, 0.19),
    H,
    [...neutralSurfaces, brandSoft],
    4.65,
    -1
  );
  const onBrandSoft = ensureContrast(brandFg.L, Math.min(C, 0.2), H, [brandSoft], 4.8, -1);
  return {
    brandSurface: brandSurface.hex,
    brandSurfaceHover: brandHover.hex,
    brandSurfaceActive: brandActive.hex,
    onBrand,
    brandFg: brandFg.hex,
    brandFgHover: brandFgHover.hex,
    brandSoft,
    onBrandSoft: onBrandSoft.hex
  };
}

export function renderDarkThemeCss(config) {
  const baseC = config.base.chroma;
  const baseH = config.base.hue;
  const subtleC = baseC === 0 ? 0.004 : baseC;
  const effectiveH = baseC === 0 ? 285 : baseH;
  const lightnessOffset = config.darkSurfaceLightnessOffset ?? 0;
  const neutralSurface = (lightness) => oklchToHex(lightness + lightnessOffset, subtleC, effectiveH);

  const canvas = neutralSurface(0.186);
  const surfaceSubtle = neutralSurface(0.218);
  const panel = neutralSurface(0.252);
  const surfaceRaised = neutralSurface(0.278);
  const surface = neutralSurface(0.296);
  const surfaceHover = neutralSurface(0.328);
  const neutralSurfaces = [canvas, panel, surface, surfaceSubtle, surfaceRaised, surfaceHover];

  const fgC = subtleC * 0.55;
  const fg = ensureContrast(0.972, fgC, effectiveH, neutralSurfaces, 7.0, 1).hex;
  const fg2 = ensureContrast(0.892, fgC, effectiveH, neutralSurfaces, 6.0, 1).hex;
  const fgMuted = ensureContrast(0.755, fgC, effectiveH, neutralSurfaces, 4.7, 1).hex;
  const fgMeta = ensureContrast(0.72, fgC, effectiveH, neutralSurfaces, 4.6, 1).hex;
  const fgDisabled = oklchToHex(0.51, fgC, effectiveH);
  const borderSolid = neutralSurface(0.338);
  const borderStrong = ensureContrast(0.64, subtleC, effectiveH, neutralSurfaces, 3.1, 1).hex;
  const focus = ensureContrast(0.565, subtleC, effectiveH, neutralSurfaces, 3.3, 1).hex;
  const lineTertiary = neutralSurface(0.282);

  const brand = buildBrandTokens(config, "dark", neutralSurfaces);
  const selector =
    config.defaultTheme === "cherry-black"
      ? `:root,\n:root[data-theme="cherry-black"]`
      : `:root[data-theme="cherry-black"]`;

  return `/*
 * Cherry OJ Web Design System — Cherry Black Theme (Near-Black Neutral)
 * Compiled from design-system/theme-config.json (accent L=${config.accent.lightness} C=${config.accent.chroma} H=${config.accent.hue}, base C=${config.base.chroma} H=${config.base.hue}, dark surface L offset=${lightnessOffset}).
 */

${selector} {
  color-scheme: dark;

  /* Neutral surfaces */
  --ds-canvas: ${canvas};
  --ds-panel: ${panel};
  --ds-surface: ${surface};
  --ds-surface-subtle: ${surfaceSubtle};
  --ds-surface-raised: ${surfaceRaised};
  --ds-surface-hover: ${surfaceHover};
  --ds-surface-translucent: rgba(255, 255, 255, 0.04);
  --ds-surface-translucent-hover: rgba(255, 255, 255, 0.06);
  --ds-surface-translucent-selected: rgba(255, 255, 255, 0.09);

  /* Foreground */
  --ds-fg: ${fg};
  --ds-fg-2: ${fg2};
  --ds-fg-muted: ${fgMuted};
  --ds-fg-meta: ${fgMeta};
  --ds-fg-disabled: ${fgDisabled};
  --ds-fg-ghost: ${fg2};

  /* Subtle boundaries */
  --ds-border-soft: rgba(255, 255, 255, 0.05);
  --ds-border: rgba(255, 255, 255, 0.08);
  --ds-border-solid: ${borderSolid};
  --ds-border-strong: ${borderStrong};
  --ds-line-tertiary: ${lineTertiary};

  /* Accent / brand interaction */
  --ds-brand-surface: ${brand.brandSurface};
  --ds-brand-surface-hover: ${brand.brandSurfaceHover};
  --ds-brand-surface-active: ${brand.brandSurfaceActive};
  --ds-on-brand: ${brand.onBrand};
  --ds-brand-foreground: ${brand.brandFg};
  --ds-brand-foreground-hover: ${brand.brandFgHover};
  --ds-brand-soft: ${brand.brandSoft};
  --ds-on-brand-soft: ${brand.onBrandSoft};
  --ds-link: var(--ds-brand-foreground);
  --ds-link-hover: var(--ds-brand-foreground-hover);
  --ds-focus: ${focus};
  --ds-selection-surface: var(--ds-brand-soft);
  --ds-selection-foreground: var(--ds-fg);

  /* OJ status: text/necessary border, soft surface, solid, on-solid */
  --ds-success-foreground: #4ade80;
  --ds-success-surface: #13281d;
  --ds-success-border: var(--ds-success-foreground);
  --ds-success-solid: #15803d;
  --ds-success-on-solid: #ffffff;

  --ds-warning-foreground: #fbbf24;
  --ds-warning-surface: #2c2211;
  --ds-warning-border: var(--ds-warning-foreground);
  --ds-warning-solid: #eab308;
  --ds-warning-on-solid: #111113;

  --ds-danger-foreground: #fb7c7c;
  --ds-danger-surface: #31161b;
  --ds-danger-border: var(--ds-danger-foreground);
  --ds-danger-solid: #dc2626;
  --ds-danger-on-solid: #ffffff;

  --ds-info-foreground: #60a5fa;
  --ds-info-surface: #142236;
  --ds-info-border: var(--ds-info-foreground);
  --ds-info-solid: #2563eb;
  --ds-info-on-solid: #ffffff;

  --ds-special-foreground: #c084fc;
  --ds-special-surface: #271a36;
  --ds-special-border: var(--ds-special-foreground);
  --ds-special-solid: #7c3aed;
  --ds-special-on-solid: #ffffff;

  /* System and elevation */
  --ds-overlay: rgba(0, 0, 0, 0.62);
  --ds-elevation-flat: none;
  --ds-elevation-subtle: none;
  --ds-elevation-ring: 0 1px 2px 0 rgba(0, 0, 0, 0.24);
  --ds-elevation-inset: inset 0 1px 2px 0 rgba(0, 0, 0, 0.28);
  --ds-elevation-dialog: 0 24px 56px -12px rgba(0, 0, 0, 0.62), 0 4px 16px -2px rgba(0, 0, 0, 0.4);
  --ds-elevation-raised: 0 10px 28px -6px rgba(0, 0, 0, 0.45), 0 2px 8px -2px rgba(0, 0, 0, 0.3);
}
`;
}

export function renderLightThemeCss(config) {
  const baseC = config.base.chroma;
  const baseH = config.base.hue;
  const subtleC = baseC === 0 ? 0.004 : baseC * 0.7;
  const effectiveH = baseC === 0 ? 265 : baseH;

  const canvas = oklchToHex(0.964, subtleC, effectiveH);
  const panel = "#ffffff";
  const surfaceRaised = "#ffffff";
  const surfaceSubtle = oklchToHex(0.968, subtleC, effectiveH);
  const surface = oklchToHex(0.946, subtleC, effectiveH);
  const surfaceHover = oklchToHex(0.918, subtleC, effectiveH);
  const neutralSurfaces = [canvas, panel, surface, surfaceSubtle, surfaceRaised, surfaceHover];

  const fgC = subtleC * 0.55;
  const fg = ensureContrast(0.168, fgC, effectiveH, neutralSurfaces, 7.0, -1).hex;
  const fg2 = ensureContrast(0.285, fgC, effectiveH, neutralSurfaces, 6.0, -1).hex;
  const fgMuted = ensureContrast(0.425, fgC, effectiveH, neutralSurfaces, 5.0, -1).hex;
  const fgMeta = ensureContrast(0.495, fgC, effectiveH, neutralSurfaces, 4.6, -1).hex;
  const fgDisabled = oklchToHex(0.69, fgC, effectiveH);
  const borderSolid = oklchToHex(0.892, subtleC, effectiveH);
  const borderStrong = ensureContrast(0.545, subtleC, effectiveH, neutralSurfaces, 3.1, -1).hex;
  const focus = ensureContrast(0.58, subtleC, effectiveH, neutralSurfaces, 3.3, -1).hex;
  const lineTertiary = oklchToHex(0.94, subtleC, effectiveH);

  const brand = buildBrandTokens(config, "light", neutralSurfaces);
  const selector =
    config.defaultTheme === "cherry-white"
      ? `:root,\n:root[data-theme="cherry-white"]`
      : `:root[data-theme="cherry-white"]`;

  return `/*
 * Cherry OJ Web Design System — Cherry White Theme (Crisp Neutral Light)
 * Compiled from design-system/theme-config.json (accent L=${config.accent.lightness} C=${config.accent.chroma} H=${config.accent.hue}, base C=${config.base.chroma} H=${config.base.hue}).
 */

${selector} {
  color-scheme: light;

  /* Neutral surfaces */
  --ds-canvas: ${canvas};
  --ds-panel: ${panel};
  --ds-surface: ${surface};
  --ds-surface-subtle: ${surfaceSubtle};
  --ds-surface-raised: ${surfaceRaised};
  --ds-surface-hover: ${surfaceHover};
  --ds-surface-translucent: rgba(15, 15, 18, 0.035);
  --ds-surface-translucent-hover: rgba(15, 15, 18, 0.06);
  --ds-surface-translucent-selected: rgba(15, 15, 18, 0.085);

  /* Foreground */
  --ds-fg: ${fg};
  --ds-fg-2: ${fg2};
  --ds-fg-muted: ${fgMuted};
  --ds-fg-meta: ${fgMeta};
  --ds-fg-disabled: ${fgDisabled};
  --ds-fg-ghost: ${fg2};

  /* Subtle boundaries */
  --ds-border-soft: rgba(15, 15, 18, 0.06);
  --ds-border: rgba(15, 15, 18, 0.1);
  --ds-border-solid: ${borderSolid};
  --ds-border-strong: ${borderStrong};
  --ds-line-tertiary: ${lineTertiary};

  /* Accent / brand interaction */
  --ds-brand-surface: ${brand.brandSurface};
  --ds-brand-surface-hover: ${brand.brandSurfaceHover};
  --ds-brand-surface-active: ${brand.brandSurfaceActive};
  --ds-on-brand: ${brand.onBrand};
  --ds-brand-foreground: ${brand.brandFg};
  --ds-brand-foreground-hover: ${brand.brandFgHover};
  --ds-brand-soft: ${brand.brandSoft};
  --ds-on-brand-soft: ${brand.onBrandSoft};
  --ds-link: var(--ds-brand-foreground);
  --ds-link-hover: var(--ds-brand-foreground-hover);
  --ds-focus: ${focus};
  --ds-selection-surface: var(--ds-brand-soft);
  --ds-selection-foreground: var(--ds-fg);

  /* OJ status: text/necessary border, soft surface, solid, on-solid */
  --ds-success-foreground: #066847;
  --ds-success-surface: #ecfdf5;
  --ds-success-border: var(--ds-success-foreground);
  --ds-success-solid: #066847;
  --ds-success-on-solid: #ffffff;

  --ds-warning-foreground: #854d0e;
  --ds-warning-surface: #fefce8;
  --ds-warning-border: var(--ds-warning-foreground);
  --ds-warning-solid: #eab308;
  --ds-warning-on-solid: #111113;

  --ds-danger-foreground: #b91c1c;
  --ds-danger-surface: #fef2f2;
  --ds-danger-border: var(--ds-danger-foreground);
  --ds-danger-solid: #b91c1c;
  --ds-danger-on-solid: #ffffff;

  --ds-info-foreground: #1d4ed8;
  --ds-info-surface: #eff6ff;
  --ds-info-border: var(--ds-info-foreground);
  --ds-info-solid: #1d4ed8;
  --ds-info-on-solid: #ffffff;

  --ds-special-foreground: #6d28d9;
  --ds-special-surface: #f5f3ff;
  --ds-special-border: var(--ds-special-foreground);
  --ds-special-solid: #6d28d9;
  --ds-special-on-solid: #ffffff;

  /* System and elevation */
  --ds-overlay: rgba(15, 15, 18, 0.36);
  --ds-elevation-flat: none;
  --ds-elevation-subtle: 0 1px 2px 0 rgba(15, 15, 18, 0.04), 0 1px 3px 0 rgba(15, 15, 18, 0.03);
  --ds-elevation-ring: 0 1px 2px 0 rgba(15, 15, 18, 0.05);
  --ds-elevation-inset: inset 0 1px 2px 0 rgba(15, 15, 18, 0.05);
  --ds-elevation-dialog: 0 24px 48px -12px rgba(15, 15, 18, 0.14), 0 4px 12px -2px rgba(15, 15, 18, 0.07);
  --ds-elevation-raised: 0 8px 24px -6px rgba(15, 15, 18, 0.09), 0 2px 6px -2px rgba(15, 15, 18, 0.04);
}
`;
}

async function run() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--check")) {
    throw new Error("apply-config.mjs accepts only the optional --check argument");
  }
  const checkOnly = args[0] === "--check";

  const config = JSON.parse(await readFile(await resolveInputPath("theme-config.json"), "utf8"));
  validateThemeConfig(config);

  const expectedSources = {
    "tokens.foundation.css": renderFoundationCss(config),
    "themes/cherry-black.css": renderDarkThemeCss(config),
    "themes/cherry-white.css": renderLightThemeCss(config)
  };

  if (checkOnly) {
    const stale = [];
    for (const [relativePath, expected] of Object.entries(expectedSources)) {
      const actual = await readFile(await resolveInputPath(relativePath), "utf8");
      if (actual !== expected) stale.push(relativePath);
    }
    if (stale.length > 0) {
      throw new Error(`theme-config.json outputs are stale: ${stale.join(", ")}; run npm run theme:apply`);
    }
    console.log("theme-config.json outputs are current");
    return;
  }

  for (const [relativePath, content] of Object.entries(expectedSources)) {
    await writeFile(path.join(rootDir, relativePath), content, "utf8");
    console.log(`compiled ${relativePath} from theme-config.json`);
  }

  const generated = await generateOutputs();
  for (const [relativePath, content] of Object.entries(generated)) {
    await writeFile(path.join(rootDir, relativePath), content, "utf8");
    console.log(`generated ${relativePath}`);
  }
}

const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedFile === scriptFile) {
  run().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

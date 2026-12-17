import type { editor } from 'monaco-editor/editor/editor.api';

import type { ThemeSnapshot } from '@/lib/theme/theme-runtime';

type ColorScheme = ThemeSnapshot['colorScheme'];

// Monaco shares the active theme across all editors, including the read-only diff view.
export const codeEditorThemeName = 'cherry-semantic-code';

/** Monaco accepts resolved colors, so CSS remains the only authored color source. */
function readColor(
  context: CanvasRenderingContext2D,
  host: HTMLElement,
  token: string,
  forcedColor?: string,
): string {
  const probe = document.createElement('span');
  probe.hidden = true;
  probe.style.forcedColorAdjust = 'none';
  probe.style.color = forcedColor ?? (token.startsWith('--') ? 'var(' + token + ')' : token);
  host.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  // Monaco needs sRGB hex strings, including when the browser returns OKLCH.
  context.fillStyle = value;
  context.clearRect(0, 0, 1, 1);
  context.fillRect(0, 0, 1, 1);
  const rgba = context.getImageData(0, 0, 1, 1).data;
  return (
    '#' +
    Array.from(rgba.slice(0, rgba[3] === 255 ? 3 : 4), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
  );
}

function readNumber(style: CSSStyleDeclaration, token: string): number {
  const value = Number.parseFloat(style.getPropertyValue(token));
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Cannot resolve editor semantic dimension: ${token}`);
  }
  return value;
}

export function readCodeEditorTheme(host: HTMLElement, colorScheme: ColorScheme) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Cannot resolve editor colors');
  const forced = window.matchMedia('(forced-colors: active)').matches;
  const color = (token: string, system = 'CanvasText') =>
    readColor(context, host, token, forced ? system : undefined);
  const foreground = color('--foreground');
  const background = color('--surface', 'Canvas');
  const muted = color('--muted', 'GrayText');
  const panel = color('--surface-secondary', 'Canvas');
  const surface = color('--overlay', 'Canvas');
  const border = color('--border');
  const focus = color('--focus', 'Highlight');
  const selection = color('--default', 'Highlight');
  const selectedText = color('--default-foreground', 'HighlightText');
  const errorText = color('--danger-soft-foreground');
  const secondary = color('--foreground');

  const theme: editor.IStandaloneThemeData = {
    base: colorScheme === 'dark' ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [
      { token: '', foreground },
      {
        token: 'keyword',
        foreground: color('light-dark(var(--color-violet-700), var(--color-violet-400))'),
      },
      {
        token: 'type',
        foreground: color('light-dark(var(--color-violet-700), var(--color-violet-400))'),
      },
      {
        token: 'string',
        foreground: color('light-dark(var(--color-emerald-700), var(--color-emerald-400))'),
      },
      {
        token: 'number',
        foreground: color('light-dark(var(--color-sky-700), var(--color-sky-400))'),
      },
      {
        token: 'comment',
        foreground: color('--muted', 'GrayText'),
        fontStyle: 'italic',
      },
      { token: 'metatag', foreground: muted },
      { token: 'delimiter', foreground: secondary },
      { token: 'invalid', foreground: errorText },
    ],
    colors: {
      focusBorder: focus,
      foreground,
      'editor.foreground': foreground,
      'editor.background': background,
      'editorLineNumber.foreground': muted,
      'editorLineNumber.activeForeground': foreground,
      'editorCursor.foreground': color('--foreground', 'Highlight'),
      'editor.selectionBackground': selection,
      'editor.selectionForeground': selectedText,
      'editor.inactiveSelectionBackground': selection,
      'editor.lineHighlightBackground': panel,
      'editor.lineHighlightBorder': panel,
      'editor.findMatchBackground': selection,
      'editor.findMatchBorder': focus,
      'editor.findMatchHighlightBackground': panel,
      'editor.findMatchHighlightBorder': border,
      'editorBracketMatch.background': panel,
      'editorBracketMatch.border': border,
      'editorGutter.background': background,
      'editorWhitespace.foreground': muted,
      'diffEditor.insertedLineBackground': color('--success-soft', 'transparent'),
      'diffEditor.removedLineBackground': color('--danger-soft', 'transparent'),
      'diffEditor.insertedTextBackground': color('--success-soft-hover', 'transparent'),
      'diffEditor.removedTextBackground': color('--danger-soft-hover', 'transparent'),
      ...(forced
        ? {
            'diffEditor.insertedTextBorder': foreground,
            'diffEditor.removedTextBorder': foreground,
          }
        : {}),
      'editorIndentGuide.background1': panel,
      'editorIndentGuide.activeBackground1': border,
      'editorWidget.background': surface,
      'editorWidget.foreground': foreground,
      'editorWidget.border': border,
      'editorWidget.resizeBorder': border,
      'editorHoverWidget.background': surface,
      'editorHoverWidget.foreground': foreground,
      'editorHoverWidget.border': border,
      'editorSuggestWidget.background': surface,
      'editorSuggestWidget.foreground': foreground,
      'editorSuggestWidget.border': border,
      'editorSuggestWidget.selectedBackground': selection,
      'editorSuggestWidget.selectedForeground': selectedText,
      'editorSuggestWidget.highlightForeground': color('--accent-soft-foreground'),
      'input.background': background,
      'input.foreground': foreground,
      'input.border': border,
      'input.placeholderForeground': muted,
      'inputOption.activeBackground': selection,
      'inputOption.activeForeground': selectedText,
      'inputOption.activeBorder': focus,
      'inputValidation.errorBackground': color('--background', 'Canvas'),
      'inputValidation.errorForeground': errorText,
      'inputValidation.errorBorder': color('--danger'),
      'button.background': color('--accent', 'ButtonFace'),
      'button.foreground': color('--accent-foreground', 'ButtonText'),
      'button.hoverBackground': color('--accent-hover', 'Highlight'),
      'toolbar.hoverBackground': panel,
      'toolbar.activeBackground': selection,
      'scrollbarSlider.background': border,
      'scrollbarSlider.hoverBackground': muted,
      'scrollbarSlider.activeBackground': secondary,
      'scrollbar.shadow': background,
      'widget.shadow': background,
    },
  };

  const metrics = document.createElement('span');
  metrics.className = 'font-mono text-sm leading-6 py-3';
  metrics.hidden = true;
  host.append(metrics);
  const style = getComputedStyle(metrics);
  const fontSize = readNumber(style, 'font-size');
  const fontFamily = style.fontFamily;
  const lineHeight = readNumber(style, 'line-height');
  const padding = readNumber(style, 'padding-top');
  metrics.remove();
  return {
    theme,
    options: {
      fontFamily,
      fontSize,
      lineHeight,
      padding: { top: padding, bottom: padding },
    },
  };
}

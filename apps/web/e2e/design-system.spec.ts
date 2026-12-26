/// <reference lib="dom" />

import type { Locator, Page, Route } from '@playwright/test';
import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { wcagContrast } from 'culori';

import {
  defaultPalette,
  fromHex,
  paletteStorageKey,
  presets as themePresets,
} from '../src/lib/theme/palette.js';
import {
  defaultThemeId,
  fallbackThemeId,
  type ThemeId,
  themeRegistry,
  themeStorageKey,
} from '../src/lib/theme/preferences.js';

type FirstFrameSnapshot = Readonly<{
  backgroundColor: string;
  colorScheme: string;
  themeId: string | null;
}>;

type PreferenceSetup = Readonly<{
  failStorageRead?: boolean;
  value?: string | null;
}>;

const darkTheme = themeRegistry.find((theme) => theme.colorScheme === 'dark');
const lightTheme = themeRegistry.find((theme) => theme.colorScheme === 'light');
const defaultTheme = themeRegistry.find((theme) => theme.id === defaultThemeId);
const alternateTheme = themeRegistry.find((theme) => theme.id !== defaultThemeId);

if (
  darkTheme === undefined ||
  lightTheme === undefined ||
  defaultTheme === undefined ||
  alternateTheme === undefined
) {
  throw new Error('The design-system browser matrix requires dark and light themes.');
}

async function apiSuccess(route: Route, data: object, metadata: object = {}) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'X-Request-Id': 'req_design_system_e2e' },
    body: JSON.stringify({ data, meta: { requestId: 'req_design_system_e2e', ...metadata } }),
  });
}

async function mockAnonymousShell(page: Page) {
  await page.route('**/api/auth/session', (route) => apiSuccess(route, { authenticated: false }));
}

async function mockAdminShell(page: Page) {
  await page.route('**/api/auth/session', (route) =>
    apiSuccess(route, {
      authenticated: true,
      user: {
        id: 'd0e35399-6487-4ac8-8138-8d5bd60eb003',
        username: 'root-admin',
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordChangeRequired: false,
        createdAt: '2026-08-26T01:00:00Z',
        updatedAt: '2026-08-26T01:00:00Z',
        rowVersion: 0,
      },
    }),
  );
}

async function installPreferenceAndFirstFrameProbe(page: Page, setup: PreferenceSetup = {}) {
  await page.addInitScript(
    ({ failStorageRead, storageKey, value }) => {
      if (failStorageRead) {
        Object.defineProperty(window, 'localStorage', {
          configurable: true,
          get() {
            throw new DOMException('Storage access is blocked.', 'SecurityError');
          },
        });
      } else if (value === null || value === undefined) {
        window.localStorage.removeItem(storageKey);
      } else {
        window.localStorage.setItem(storageKey, value);
      }

      const firstFrame = new Promise<FirstFrameSnapshot>((resolve) => {
        window.requestAnimationFrame(() => {
          const root = document.documentElement;
          resolve({
            backgroundColor: getComputedStyle(document.body).backgroundColor,
            colorScheme: getComputedStyle(root).colorScheme,
            themeId: root.getAttribute('data-theme'),
          });
        });
      });

      Object.defineProperty(window, '__cherryOjFirstThemeFrame', {
        configurable: true,
        value: firstFrame,
      });
    },
    {
      failStorageRead: setup.failStorageRead ?? false,
      storageKey: themeStorageKey,
      value: setup.value,
    },
  );
}

async function readFirstFrame(page: Page): Promise<FirstFrameSnapshot> {
  return page.evaluate(() => {
    const browserWindow = window as typeof window & {
      __cherryOjFirstThemeFrame: Promise<FirstFrameSnapshot>;
    };
    return browserWindow.__cherryOjFirstThemeFrame;
  });
}

async function expectTheme(page: Page, themeId: ThemeId) {
  const theme = themeRegistry.find((candidate) => candidate.id === themeId);
  if (theme === undefined) throw new Error('Expected theme is absent from the registry.');

  await expect(page.locator('html')).toHaveAttribute('data-theme', theme.id);
  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme.colorScheme);
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
    .toBe(theme.colorScheme);
}

const firstPaintCases: ReadonlyArray<
  readonly [name: string, setup: PreferenceSetup, expectedTheme: ThemeId, clearsInvalid: boolean]
> = [
  ['missing preference', {}, defaultThemeId, false],
  ['empty preference', { value: '' }, defaultThemeId, true],
  ['explicit dark preference', { value: darkTheme.id }, darkTheme.id, false],
  ['explicit light preference', { value: lightTheme.id }, lightTheme.id, false],
  ['legacy dark preference', { value: 'cherry-black' }, darkTheme.id, false],
  ['legacy light preference', { value: 'cherry-white' }, lightTheme.id, false],
  ['unknown preference', { value: 'unknown-theme' }, fallbackThemeId, true],
  ['unavailable storage', { failStorageRead: true }, fallbackThemeId, false],
];

for (const [name, setup, expectedTheme, clearsInvalid] of firstPaintCases) {
  test(`applies ${name} before the first rendered frame`, async ({ page }) => {
    const docsRequests: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/docs/')) docsRequests.push(request.url());
    });
    await installPreferenceAndFirstFrameProbe(page, setup);
    await mockAnonymousShell(page);

    await page.goto('/');

    const firstFrame = await readFirstFrame(page);
    const expectedDefinition = themeRegistry.find((theme) => theme.id === expectedTheme);
    if (expectedDefinition === undefined) throw new Error('Expected theme metadata is missing.');
    expect(firstFrame.themeId).toBe(expectedDefinition.id);
    expect(firstFrame.colorScheme).toBe(expectedDefinition.colorScheme);
    expect(firstFrame.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    await expectTheme(page, expectedTheme);
    expect(docsRequests).toEqual([]);

    if (clearsInvalid) {
      await expect
        .poll(() =>
          page.evaluate((storageKey) => window.localStorage.getItem(storageKey), themeStorageKey),
        )
        .toBeNull();
    }
  });
}

test('the blocking bootstrap applies a saved theme without the React bundle', async ({ page }) => {
  await installPreferenceAndFirstFrameProbe(page, { value: alternateTheme.id });
  await page.addInitScript((key) => {
    localStorage.setItem(
      key,
      JSON.stringify({ accent: '#308FC5', tone: 'accent', radius: 5, fieldRadius: 8 }),
    );
  }, paletteStorageKey);
  await page.route('**/assets/*.js', (route) => route.abort());

  await page.goto('/', { waitUntil: 'domcontentloaded' });

  const firstFrame = await readFirstFrame(page);
  expect(firstFrame.themeId).toBe(alternateTheme.id);
  expect(firstFrame.colorScheme).toBe(alternateTheme.colorScheme);
  await expectTheme(page, alternateTheme.id);
  await expect(page.locator('html')).toHaveAttribute('data-tone', 'accent');
  await expect(page.locator('html')).toHaveCSS('--accent', '#308FC5');
  await expect(page.locator('#root')).toBeEmpty();
});

test('theme changes converge across tabs and unknown values fall back safely', async ({
  context,
  page,
}) => {
  await mockAnonymousShell(page);
  await page.goto('/');
  await expectTheme(page, defaultThemeId);

  const otherPage = await context.newPage();
  await mockAnonymousShell(otherPage);
  await otherPage.goto('/');
  await otherPage.evaluate(
    ({ storageKey, value }) => window.localStorage.setItem(storageKey, value),
    { storageKey: themeStorageKey, value: alternateTheme.id },
  );
  await expectTheme(page, alternateTheme.id);

  await otherPage.evaluate(
    ({ storageKey }) => window.localStorage.setItem(storageKey, 'unknown-theme'),
    { storageKey: themeStorageKey },
  );
  await expectTheme(page, fallbackThemeId);
  await expect
    .poll(() =>
      page.evaluate((storageKey) => window.localStorage.getItem(storageKey), themeStorageKey),
    )
    .toBeNull();
});

test('the global theme switcher persists its choice and synchronizes another tab', async ({
  context,
  page,
}) => {
  await mockAnonymousShell(page);
  await page.goto('/');
  await expectTheme(page, defaultThemeId);

  const switchToAlternate = page.getByRole('button', { name: `切换到 ${alternateTheme.label}` });
  await switchToAlternate.focus();
  await page.keyboard.press('Enter');

  await expectTheme(page, alternateTheme.id);
  await expect(
    page
      .locator('header')
      .getByRole('status')
      .filter({ hasText: /^已切换到/ }),
  ).toHaveText(`已切换到 ${alternateTheme.label}`);
  await expect
    .poll(() =>
      page.evaluate((storageKey) => window.localStorage.getItem(storageKey), themeStorageKey),
    )
    .toBe(alternateTheme.id);

  await page.reload();
  await expectTheme(page, alternateTheme.id);
  await expect(page.getByRole('button', { name: `切换到 ${defaultTheme.label}` })).toBeVisible();

  const otherPage = await context.newPage();
  await mockAnonymousShell(otherPage);
  await otherPage.goto('/');
  await expectTheme(otherPage, alternateTheme.id);

  await page.getByRole('button', { name: `切换到 ${defaultTheme.label}` }).click();
  await expectTheme(page, defaultTheme.id);
  await expectTheme(otherPage, defaultTheme.id);
});

async function openAccentPicker(page: Page) {
  await page.getByRole('button', { name: '自定义强调色' }).click();
  return page
    .getByRole('dialog', { name: '自定义强调色' })
    .getByRole('textbox', { name: '强调色 HEX' });
}

async function expectAccent(button: Locator, rgba: readonly number[]) {
  // 画板输入的是 sRGB，控件样式使用 OKLCH。按实际绘制的像素比较，避免依赖 CSS 序列化精度。
  await expect
    .poll(() =>
      button.evaluate((element) => {
        const context = document.createElement('canvas').getContext('2d');
        if (!context) throw new Error('Missing canvas color conversion');
        context.fillStyle = getComputedStyle(element).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        return Array.from(context.getImageData(0, 0, 1, 1).data);
      }),
    )
    .toEqual(rgba);
}

test('existing palettes retain their accent and radii when changing fonts', async ({ page }) => {
  await mockAnonymousShell(page);
  await page.goto('/login');
  await page.evaluate((key) => {
    localStorage.setItem(
      key,
      JSON.stringify({ accent: '#308FC5', tone: 'accent', radius: 5, fieldRadius: 8 }),
    );
  }, paletteStorageKey);
  await page.reload();
  const submit = page.locator('form button[type="submit"]');
  const checkSavedValues = async () => {
    await expectAccent(submit, [48, 143, 197, 255]);
    await expect(submit).toHaveCSS('border-radius', '15px');
    await expect(page.getByLabel('用户名')).toHaveCSS('border-radius', '8px');
  };
  await checkSavedValues();
  await expect(submit).toHaveCSS('font-family', /^system-ui/);
  await page.getByRole('button', { name: '主题画板', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '主题画板' });
  await panel.getByRole('button', { name: /字体/ }).click();
  await page.getByRole('option', { name: 'Figtree' }).click();
  await expect(submit).toHaveCSS('font-family', /Figtree/);
  await panel.getByRole('button', { name: '保存' }).click();
  await expect(panel).toBeHidden();
  await page.reload();
  await checkSavedValues();
  await expect(submit).toHaveCSS('font-family', /Figtree/);
});

test('preset colors survive font and radius previews, save and reload', async ({ page }) => {
  await installPreferenceAndFirstFrameProbe(page, { value: darkTheme.id });
  await mockAnonymousShell(page);
  await page.goto('/login');
  const colors = () =>
    page.evaluate(() => {
      const probe = document.createElement('span');
      document.body.append(probe);
      const values = ['--accent', '--focus', '--success', '--warning', '--danger'].map((key) => {
        probe.style.color = 'var(' + key + ')';
        return getComputedStyle(probe).color;
      });
      probe.remove();
      return values;
    });
  await page.getByRole('button', { name: '主题画板', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '主题画板' });
  const preset = panel.getByRole('button', { name: '主题预设' });
  await preset.click();
  await page.getByRole('option', { name: 'Netflix' }).click();
  await expect(preset).toHaveText('Netflix');
  const selected = await colors();
  const canvas = await page
    .locator('body')
    .evaluate((body) => getComputedStyle(body).backgroundColor);
  for (const [control, value] of [
    ['字体', 'Figtree'],
    ['通用圆角', '无圆角'],
    ['表单圆角', '超大'],
  ] as const) {
    await panel.getByRole('button', { name: new RegExp(control) }).click();
    await page.getByRole('option', { name: value, exact: true }).click();
    await expect(preset).toHaveText('自定义');
    expect(await colors()).toEqual(selected);
  }
  await panel.getByRole('button', { name: '保存' }).click();
  await expect(panel).toBeHidden();
  await page.reload();
  expect((await readFirstFrame(page)).backgroundColor).toBe(canvas);
  const submit = page.locator('form button[type="submit"]');
  await expect(submit).toHaveCSS('font-family', /Figtree/);
  await expect(submit).toHaveCSS('border-radius', '0px');
  await expect(page.getByLabel('用户名')).toHaveCSS('border-radius', '16px');
  expect(await colors()).toEqual(selected);
});

test('palette previews locally, saves across shells, survives a reload and resets independently of mode', async ({
  page,
  context,
}) => {
  const admin = await context.newPage();
  await mockAdminShell(admin);
  await admin.goto('/admin');
  const create = admin.getByRole('button', { name: '新建题目' });
  await expect(create).toBeVisible();
  await mockAnonymousShell(page);
  await page.goto('/login');
  const submit = page.locator('form button[type="submit"]');
  const original = await submit.evaluate((button) => getComputedStyle(button).backgroundColor);
  const input = page.getByLabel('用户名');
  await input.fill('draft-user');
  const trigger = page.getByRole('button', { name: '主题画板', exact: true });
  const panel = page.getByRole('dialog', { name: '主题画板' });
  await trigger.press('Enter');
  const hex = await openAccentPicker(page);
  await hex.fill('#402080');
  await hex.press('Enter');
  await hex.press('Escape');
  await expect(hex).toBeHidden();
  const purple = [64, 32, 128, 255];
  await expectAccent(submit, purple);
  const base = panel.getByRole('slider', { name: '底色' });
  await base.press('Home');
  const neutral = await page
    .locator('body')
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  await base.press('End');
  await expect(page.locator('body')).not.toHaveCSS('background-color', neutral);
  await panel.getByRole('button', { name: '通用圆角' }).click();
  await page.getByRole('option', { name: '无圆角', exact: true }).click();
  await panel.getByRole('button', { name: '表单圆角' }).click();
  await page.getByRole('option', { name: '超大', exact: true }).click();
  await expectAccent(submit, purple);
  await expect(submit).toHaveCSS('color', 'oklch(1 0 0)');
  await expect(submit).toHaveCSS('border-radius', '0px');
  await expect(input).toHaveCSS('border-radius', '16px');
  await expect(page.locator('html')).not.toHaveAttribute('data-preset');
  await expect(create).toHaveCSS('background-color', original);
  expect(await page.evaluate((key) => localStorage.getItem(key), paletteStorageKey)).toBeNull();
  await panel.getByRole('button', { name: '保存' }).click();
  await expect(trigger).toBeFocused();
  await expect(input).toHaveValue('draft-user');
  await expectAccent(create, purple);
  await page.reload();
  await expectAccent(submit, purple);
  await expect(input).toHaveCSS('border-radius', '16px');
  await page.getByRole('button', { name: '切换到 浅色' }).click();
  await expectTheme(admin, lightTheme.id);
  await expectAccent(create, purple);

  await trigger.click();
  await panel.getByRole('button', { name: '恢复默认' }).click();
  await expect(submit).toHaveCSS('background-color', original);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expectAccent(submit, purple);
  await admin.getByRole('button', { name: '主题画板', exact: true }).click();
  const adminPanel = admin.getByRole('dialog', { name: '主题画板' });
  await adminPanel.getByRole('button', { name: '恢复默认' }).click();
  await adminPanel.getByRole('button', { name: '保存' }).click();
  await expect(submit).toHaveCSS('background-color', original);
  await expectTheme(page, lightTheme.id);
  await expect(page.locator('html')).toHaveAttribute('data-preset', 'default');
  expect(await page.evaluate((key) => localStorage.getItem(key), paletteStorageKey)).toBeNull();
});

test('the palette applies complete HeroUI presets and keeps the random shortcut inside the panel', async ({
  page,
}) => {
  await mockAnonymousShell(page);
  await page.goto('/login');
  const root = page.locator('html');
  const trigger = page.getByRole('button', { name: '主题画板', exact: true });
  const panel = page.getByRole('dialog', { name: '主题画板' });
  const presets = panel.getByRole('button', { name: '主题预设' });
  const field = page.getByLabel('用户名');
  const submit = page.locator('form button[type="submit"]');
  const names = [
    'Default',
    'Sky',
    'Lavender',
    'Mint',
    'Netflix',
    'Uber',
    'Spotify',
    'Coinbase',
    'Airbnb',
    'Discord',
    'Rabbit',
  ];
  await trigger.click();
  await presets.click();
  await expect(page.getByRole('option')).toHaveCount(names.length);
  for (const name of names) {
    await expect(page.getByRole('option', { name, exact: true })).toBeVisible();
  }
  const vibrant = page.getByRole('switch', { name: '鲜艳配色' });
  await expect(vibrant).not.toBeChecked();
  await vibrant.press('Space');
  await expect(root).toHaveAttribute('data-vibrant-palette', 'true');
  await page.getByRole('option', { name: 'Netflix' }).click();
  await expect(root).toHaveAttribute('data-preset', 'netflix');
  await expect(field).toHaveCSS('border-radius', '2px');
  await expect(submit).toHaveCSS('border-radius', '6px');
  await presets.click();
  await page.getByRole('option', { name: 'Rabbit' }).click();
  await expect(root).toHaveAttribute('data-preset', 'rabbit');
  await expect(field).toHaveCSS('border-radius', '16px');
  await expect(submit).toHaveCSS('border-radius', '24px');
  await panel.getByRole('button', { name: '保存' }).click();
  await expect(trigger).toBeFocused();
  await page.reload();
  await expect(root).toHaveAttribute('data-preset', 'rabbit');
  await expect(root).toHaveAttribute('data-vibrant-palette', 'true');
  await field.press('t');
  await expect(field).toHaveValue('t');
  await expect(root).toHaveAttribute('data-preset', 'rabbit');

  // 从自定义状态开始，随机命中任意预设都能确定快捷键是否生效。
  await trigger.click();
  await panel.getByRole('slider', { name: '底色' }).press('End');
  await expect(root).not.toHaveAttribute('data-preset');
  await presets.press('t');
  await expect(root).toHaveAttribute('data-preset', new RegExp('^(' + names.join('|') + ')$', 'i'));
  await panel.getByRole('button', { name: '取消', exact: true }).click();
  await expect(root).toHaveAttribute('data-preset', 'rabbit');
  await expect(field).toHaveValue('t');
});

test('narrow navigation can try the palette and dismiss it even when saving is blocked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await installPreferenceAndFirstFrameProbe(page, { failStorageRead: true });
  await mockAnonymousShell(page);
  await page.goto('/login');
  await page.getByRole('button', { name: '打开主导航' }).click();
  const trigger = page.getByRole('button', { name: '主题画板', exact: true });
  await trigger.click();
  const panel = page.getByRole('dialog', { name: '主题画板' });
  const hex = await openAccentPicker(page);
  await expect(hex).toBeInViewport({ ratio: 1 });
  const original = await hex.inputValue();
  await hex.press('Escape');
  await panel.getByRole('button', { name: '主题预设' }).click();
  const lavender = page.getByRole('option', { name: 'Lavender' });
  await expect(lavender).toBeInViewport();
  await lavender.click();
  await expect(page.locator('html')).toHaveAttribute('data-preset', 'lavender');
  await openAccentPicker(page);
  await expect(hex).not.toHaveValue(original);
  const preset = await hex.inputValue();
  await hex.press('Escape');
  await panel.getByRole('slider', { name: '色相' }).press('ArrowRight');
  await openAccentPicker(page);
  await expect(hex).not.toHaveValue(preset);
  await hex.press('Escape');
  const save = panel.getByRole('button', { name: '保存' });
  await expect(save).toBeInViewport();
  await save.click();
  await expect(panel.getByRole('alert')).toBeInViewport();
  await expect(panel.getByRole('alert')).toContainText('浏览器无法保存主题');
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await panel.getByRole('button', { name: '取消', exact: true }).click();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await openAccentPicker(page);
  await expect(hex).toHaveValue(original);
});

test('the theme switcher still applies a choice when preference storage rejects writes', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const browserStorage = window.localStorage;
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        clear: browserStorage.clear.bind(browserStorage),
        getItem: browserStorage.getItem.bind(browserStorage),
        get length() {
          return browserStorage.length;
        },
        key: browserStorage.key.bind(browserStorage),
        removeItem: browserStorage.removeItem.bind(browserStorage),
        setItem() {
          throw new DOMException('Storage is full.', 'QuotaExceededError');
        },
      },
    });
  });
  await mockAnonymousShell(page);
  await page.goto('/');

  await page.getByRole('button', { name: `切换到 ${alternateTheme.label}` }).click();

  await expectTheme(page, alternateTheme.id);
  await expect(
    page
      .locator('header')
      .getByRole('status')
      .filter({ hasText: /^已切换到/ }),
  ).toHaveText(`已切换到 ${alternateTheme.label}，但浏览器未能记住选择`);
});

test('reduced motion collapses design-system durations without changing theme', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installPreferenceAndFirstFrameProbe(page, { value: lightTheme.id });
  await mockAnonymousShell(page);

  await page.goto('/');

  await expectTheme(page, lightTheme.id);
  await expect(page.getByRole('link', { name: '登录' })).toHaveCSS('transition-duration', '0s');
  await page.goto('/login');
  await expectTheme(page, lightTheme.id);
  await expect(page.getByRole('heading', { level: 1, name: '登录 Cherry OJ' })).toBeVisible();
});

test('forced colors keeps keyboard navigation and theme metadata usable', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await installPreferenceAndFirstFrameProbe(page, { value: lightTheme.id });
  await mockAnonymousShell(page);

  await page.goto('/');

  await expect(page.locator('html')).toHaveAttribute('data-theme', lightTheme.id);
  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', lightTheme.colorScheme);
  await expect(page.getByRole('link', { name: '登录' })).toBeVisible();
  expect(await page.evaluate(() => window.matchMedia('(forced-colors: active)').matches)).toBe(
    true,
  );

  const loginLink = page.getByRole('link', { name: '登录' });
  for (let index = 0; index < 8; index += 1) {
    if (await loginLink.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(loginLink).toBeFocused();
  const focusIndicator = await loginLink.evaluate((element) => {
    const styles = getComputedStyle(element);
    return { style: styles.outlineStyle, width: styles.outlineWidth };
  });
  expect(focusIndicator.style).not.toBe('none');
  expect(focusIndicator.width).not.toBe('0px');

  await page.goto('/login');
  const username = page.getByLabel('用户名');
  // 从页头末项进入表单，避免把导航中的工具数量写死在用例中。
  await loginLink.press('Tab');
  await expect(username).toBeFocused();
  const fieldFocusIndicator = await username.evaluate((element) => {
    const styles = getComputedStyle(element);
    return { style: styles.outlineStyle, width: styles.outlineWidth };
  });
  expect(fieldFocusIndicator.style).not.toBe('none');
  expect(fieldFocusIndicator.width).not.toBe('0px');
});

test('the router keeps a semantic not-found recovery path', async ({ page }) => {
  await mockAnonymousShell(page);

  await page.goto('/missing-design-system-route');

  await expect(page.getByRole('heading', { level: 1, name: '页面不存在' })).toBeVisible();
  await expect(page.getByRole('link', { name: '返回首页' })).toHaveAttribute('href', '/');
});

// 在同一个生产页面上测量 HeroUI 的各个变体。半透明底色先叠加到画布，再按实际 sRGB 像素验算。
async function formContrasts(submit: Locator) {
  return submit.evaluate((button) => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Missing canvas color conversion');
    const paint = (color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return `rgb(${r}, ${g}, ${b})`;
    };
    const base = getComputedStyle(document.body).backgroundColor;
    const colors = [];
    for (const variant of [
      'primary',
      'secondary',
      'danger',
      'danger-soft',
      'ghost',
      'tertiary',
      'outline',
    ]) {
      const probe = button.cloneNode(false) as HTMLButtonElement;
      if (!probe.classList.replace('button--primary', 'button--' + variant)) {
        throw new Error('Expected the HeroUI primary button variant');
      }
      document.body.append(probe);
      for (const state of ['rest', 'hovered', 'pressed']) {
        delete probe.dataset.hovered;
        if (state !== 'rest') probe.dataset[state] = 'true';
        const style = getComputedStyle(probe);
        paint(base);
        const background = paint(style.backgroundColor);
        const text = paint(style.color);
        colors.push({ variant, state, background, text });
      }
      probe.remove();
    }
    // 校验文案在卡片上，按实际祖先顺序叠加底色，不能直接拿页面背景代替。
    const error = button.closest('form')?.querySelector('.field-error');
    const label = error?.closest('.textfield')?.querySelector('.label');
    if (!error || !label) throw new Error('Expected a visible validation message and its label');
    for (const [variant, element, pseudo] of [
      ['field-error', error, null],
      ['invalid-label', label, null],
      ['required-marker', label, '::after'],
    ] as const) {
      const layers: string[] = [];
      for (let node: Element | null = element; node; node = node.parentElement) {
        layers.unshift(getComputedStyle(node).backgroundColor);
      }
      let background = paint(base);
      for (const layer of layers) background = paint(layer);
      const text = paint(getComputedStyle(element, pseudo).color);
      colors.push({ variant, state: 'invalid', background, text });
    }
    return colors;
  });
}

for (const theme of themeRegistry) {
  test(`${theme.label} keeps button text and field errors legible across palette changes`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await installPreferenceAndFirstFrameProbe(page, { value: theme.id });
    await mockAnonymousShell(page);
    await page.goto('/login');
    const submit = page.locator('form button[type="submit"]');
    await expect(submit).toHaveCSS('color', 'oklch(1 0 0)');
    const username = page.getByLabel('用户名');
    await username.fill('a');
    await submit.click();
    await expect(username).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('form .field-error').first()).toBeVisible();
    const custom = ['#000033', '#ffffff', '#00ff00'].map((name) => ({
      name,
      palette: { ...defaultPalette, ...fromHex(name, 0) },
    }));
    for (const { name, palette } of [...themePresets, ...custom]) {
      for (const vibrant of [false, true]) {
        // 走实际的跨标签同步路径，避免把主题计算逻辑重复到测试里。
        await page.evaluate(
          ({ key, value }) => {
            localStorage.setItem(key, value);
            window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }));
          },
          { key: paletteStorageKey, value: JSON.stringify({ ...palette, vibrant }) },
        );
        const root = page.locator('html');
        if (vibrant) await expect(root).toHaveAttribute('data-vibrant-palette', 'true');
        else await expect(root).not.toHaveAttribute('data-vibrant-palette');
        for (const { variant, state, background, text } of await formContrasts(submit)) {
          expect(
            wcagContrast(background, text),
            [name, vibrant, variant, state, background, text].join(' '),
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  test(`${theme.label} uses the same action, fields and typography on both sides`, async ({
    page,
  }) => {
    await installPreferenceAndFirstFrameProbe(page, { value: theme.id });
    await mockAnonymousShell(page);
    await page.goto('/login');
    const submit = page.locator('form button[type="submit"]');
    await expect(submit).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const appearance = await submit.evaluate((button) => {
      const styles = getComputedStyle(button);
      const probe = document.createElement('span');
      probe.style.borderRadius = 'calc(var(--radius) * 3)';
      probe.style.fontFamily = 'var(--font-sans)';
      document.body.append(probe);
      const readColor = (variable: string) => {
        probe.style.color = `var(${variable})`;
        return getComputedStyle(probe).color;
      };
      const tokens = {
        accent: readColor('--accent'),
        accentForeground: readColor('--accent-foreground'),
        focusBorder: readColor('--field-border-focus'),
        focus: readColor('--focus'),
        buttonRadius: getComputedStyle(probe).borderRadius,
        font: getComputedStyle(probe).fontFamily,
      };
      probe.style.borderRadius = 'var(--field-radius)';
      const field = {
        fieldHover: readColor('--field-hover'),
        fieldRadius: getComputedStyle(probe).borderRadius,
      };
      probe.remove();
      return {
        background: styles.backgroundColor,
        color: styles.color,
        radius: styles.borderRadius,
        font: styles.fontFamily,
        tokens: { ...tokens, ...field },
      };
    });
    expect(appearance.font).toBe(appearance.tokens.font);
    expect(appearance.background).toEqual(appearance.tokens.accent);
    expect(appearance.color).toEqual(appearance.tokens.accentForeground);
    expect(appearance.radius).toBe(appearance.tokens.buttonRadius);
    await expect(submit).toHaveCSS('height', '40px');
    const field = page.getByLabel('用户名');
    await expect(field).toHaveCSS('border-radius', appearance.tokens.fieldRadius);
    await expect(field).toHaveCSS('height', '36px');

    const group = page.locator('[data-slot=textfield]').filter({ has: field });
    const restingShadow = await field.evaluate((input) => getComputedStyle(input).boxShadow);
    await field.hover();
    await expect(field).toHaveCSS('background-color', appearance.tokens.fieldHover);
    await expect(field).toHaveCSS('box-shadow', restingShadow);
    await expect(group).toHaveCSS('box-shadow', 'none');
    await field.focus();
    await expect(field).toBeFocused();
    expect(appearance.tokens.focus).toBe(appearance.tokens.accent);
    await expect(field).toHaveCSS('border-color', appearance.tokens.focusBorder);
    await expect
      .poll(() => field.evaluate((input) => getComputedStyle(input).boxShadow))
      .toContain(`${appearance.tokens.focus} 0px 0px 0px 2px`);
    await expect(group).toHaveCSS('box-shadow', 'none');

    // Read the production button after each state change, including the actual transition.
    await submit.evaluate((button) => button.setAttribute('disabled', ''));
    await expect(submit).toHaveCSS('opacity', '0.5');
    await submit.evaluate((button) =>
      Promise.all(button.getAnimations().map((animation) => animation.finished)),
    );
    const disabledStyle = () =>
      submit.evaluate((button) => {
        const styles = getComputedStyle(button);
        return [styles.backgroundColor, styles.borderColor, styles.color];
      });
    const disabled = await disabledStyle();
    await submit.evaluate((button) => {
      button.setAttribute('aria-pressed', 'true');
      return Promise.all(button.getAnimations().map((animation) => animation.finished));
    });
    expect(await disabledStyle()).toEqual(disabled);

    await mockAdminShell(page);
    await page.goto('/admin');
    const create = page.getByRole('button', { name: '新建题目' });
    await expect(create).toHaveCSS('background-color', appearance.background);
    await expect(create).toHaveCSS('color', appearance.color);
    await expect(create).toHaveCSS('border-radius', appearance.radius);
    await expect(create).toHaveCSS('height', '36px');
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-size', '24px');
  });
}

async function expectPublicHeader(page: Page) {
  const header = page.getByRole('banner');
  await expect(header).toHaveCSS('border-bottom-width', /^(0\.5|1)px$/);
  const colors = await header.evaluate((element) => {
    const reference = document.createElement('span');
    reference.style.cssText =
      'position:absolute;background-color:var(--background);border-bottom-color:var(--border)';
    element.append(reference);
    try {
      const headerStyles = getComputedStyle(element);
      const expectedStyles = getComputedStyle(reference);
      return {
        background: headerStyles.backgroundColor,
        border: headerStyles.borderBottomColor,
        panel: expectedStyles.backgroundColor,
        separator: expectedStyles.borderBottomColor,
      };
    } finally {
      reference.remove();
    }
  });
  expect(colors.background).toBe(colors.panel);
  expect(colors.border).toBe(colors.separator);
}

async function expectCurrentCatalogLink(page: Page, mode: 'desktop' | 'mobile') {
  const nav = page.getByRole('navigation', {
    name: mode === 'mobile' ? '移动主导航' : '主导航',
    exact: true,
  });
  const current = nav.getByRole('link', { name: '题库', exact: true });
  const home = nav.getByRole('link', { name: '首页', exact: true });
  await expect(current).toHaveAttribute('aria-current', 'page');
  await expect(home).not.toHaveAttribute('aria-current', 'page');
  const inactive = await home.evaluate((element) => ({
    background: getComputedStyle(element).backgroundColor,
    marker: getComputedStyle(element, '::after').display,
  }));
  await expect(current).toHaveCSS('background-color', inactive.background);
  expect(inactive.marker).toBe('none');
  const marker = await current.evaluate(
    (element, side) => {
      const linkStyles = getComputedStyle(element);
      const markerStyles = getComputedStyle(element, '::after');
      return {
        content: markerStyles.content,
        display: markerStyles.display,
        width: markerStyles.getPropertyValue(`border-${side}-width`),
        style: markerStyles.getPropertyValue(`border-${side}-style`),
        border: markerStyles.getPropertyValue(`border-${side}-color`),
        foreground: linkStyles.color,
      };
    },
    mode === 'mobile' ? 'left' : 'bottom',
  );
  expect(marker.content).not.toMatch(/^(none|normal)$/);
  expect(marker.display).not.toBe('none');
  expect(marker.width).toBe('2px');
  expect(marker.style).toBe('solid');
  expect(marker.border).toBe(marker.foreground);

  await current.press('Shift+Tab');
  await expect(home).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(current).toBeFocused();
  await expect(current).toHaveCSS('outline-style', 'solid');
  await expect(current).toHaveCSS('outline-width', '2px');
}

for (const theme of themeRegistry) {
  test(`${theme.label} keeps the 320px shell and login usable`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installPreferenceAndFirstFrameProbe(page, { value: theme.id });
    await mockAnonymousShell(page);
    await page.route('**/api/problems?**', (route) =>
      apiSuccess(
        route,
        { items: [] },
        { pagination: { kind: 'cursor', nextCursor: null, hasMore: false } },
      ),
    );

    await page.goto('/problems?sort=TITLE_ASC&size=40');
    await expectTheme(page, theme.id);
    await expectPublicHeader(page);
    await expectCurrentCatalogLink(page, 'desktop');

    await page.setViewportSize({ width: 320, height: 720 });
    const navigationTrigger = page.getByRole('button', { name: '打开主导航' });
    await expect(
      page.getByRole('button', {
        name: `切换到 ${theme.colorScheme === 'dark' ? lightTheme.label : darkTheme.label}`,
      }),
    ).toBeVisible();
    await expect(navigationTrigger).toBeVisible();
    await navigationTrigger.press('Enter');
    await expectCurrentCatalogLink(page, 'mobile');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('navigation', { name: '移动主导航' })).toBeHidden();
    await expect(navigationTrigger).toBeFocused();
    await expect(page.locator('main')).toBeInViewport();
    await expect(page.getByRole('contentinfo')).toHaveCount(0);
    await expectPublicHeader(page);

    await page.goto('/login');
    await expectTheme(page, theme.id);
    await expect(page.getByRole('heading', { level: 1, name: '登录 Cherry OJ' })).toBeInViewport();
    await expect(page.locator('main img:not([alt=""]), main h2')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '登录' })).toBeInViewport();
    const horizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(horizontalOverflow).toBeLessThanOrEqual(1);
  });
}

async function expectAdminNavigationGroups(navigation: Locator) {
  const workspace = navigation.getByRole('group', { name: '工作台', exact: true });
  const platform = navigation.getByRole('group', { name: '平台配置', exact: true });
  for (const name of ['总览', '题目', 'AI 助手']) {
    await expect(workspace.getByRole('link', { name, exact: true })).toBeVisible();
  }
  for (const name of ['语言', '账号']) {
    await expect(platform.getByRole('link', { name, exact: true })).toBeVisible();
  }
}

async function expectAdminFooter(surface: Locator, navigation: Locator, nextTheme: string) {
  const account = surface.getByRole('button', { name: '账号菜单，root-admin', exact: true });
  const themeSwitch = surface.getByRole('button', { name: `切换到 ${nextTheme}`, exact: true });
  const lastLink = navigation.getByRole('link', { name: '账号', exact: true });
  for (const action of [account, themeSwitch]) {
    await expect(action).toBeInViewport();
    await expect(action).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  }
  const [surfaceRect, linkRect, accountRect, themeRect] = await Promise.all([
    surface.boundingBox(),
    lastLink.boundingBox(),
    account.boundingBox(),
    themeSwitch.boundingBox(),
  ]);
  if (!surfaceRect || !linkRect || !accountRect || !themeRect)
    throw new Error('The navigation and footer actions must have a visible layout.');
  const footerTop = Math.min(accountRect.y, themeRect.y);
  const footerBottom = Math.max(accountRect.y + accountRect.height, themeRect.y + themeRect.height);
  expect(footerTop - (linkRect.y + linkRect.height)).toBeGreaterThan(
    surfaceRect.y + surfaceRect.height - footerBottom,
  );
}

test('admin navigation and tools remain available across themes, reload and mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await mockAdminShell(page);
  await page.route('**/api/admin/users?page=1&size=20', (route) =>
    apiSuccess(
      route,
      { items: [] },
      { pagination: { kind: 'page', page: 1, size: 20, totalElements: 0, totalPages: 0 } },
    ),
  );
  await page.goto('/admin');

  const header = page.getByRole('banner');
  const navigation = header.getByRole('navigation', { name: '管理主导航' });
  const overview = navigation.getByRole('link', { name: '总览' });
  await expectAdminNavigationGroups(navigation);
  await expect(overview).toHaveAttribute('aria-current', 'page');
  const before = await page
    .getByRole('main')
    .evaluate((element) => getComputedStyle(element.parentElement!).backgroundColor);
  await overview.focus();
  for (const name of ['题目', 'AI 助手', '语言', '账号']) {
    await page.keyboard.press('Tab');
    const link = navigation.getByRole('link', { name, exact: true });
    await expect(link).toBeVisible();
    await expect(link).toBeFocused();
    await expect(link).toHaveCSS('outline-width', '2px');
  }

  await header.getByRole('button', { name: /账号菜单，root-admin/ }).click();
  await expect(page.getByRole('menuitem', { name: '返回用户端' })).toBeVisible();
  await page.keyboard.press('Escape');
  await header.getByRole('button', { name: `切换到 ${alternateTheme.label}` }).click();
  await expectTheme(page, alternateTheme.id);

  await page.reload();
  await expect(overview).toHaveAttribute('aria-current', 'page');
  await expect
    .poll(() =>
      page
        .getByRole('main')
        .evaluate((element) => getComputedStyle(element.parentElement!).backgroundColor),
    )
    .not.toEqual(before);
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(navigation).toBeHidden();
  const mobileTrigger = page.getByRole('button', { name: '打开管理导航', exact: true });
  await page.mouse.move(319, 0);
  await mobileTrigger.press('Enter');
  const mobileDrawer = page.getByRole('dialog', { name: '管理导航', exact: true });
  const mobileNavigation = mobileDrawer.getByRole('navigation', { name: '移动管理导航' });
  const mobileOverview = mobileNavigation.getByRole('link', { name: '总览' });
  await expect(mobileOverview.getByText('总览')).toBeVisible();
  await expectAdminNavigationGroups(mobileNavigation);
  await expect(mobileOverview).toHaveAttribute('aria-current', 'page');
  await expectAdminFooter(mobileDrawer, mobileNavigation, defaultTheme.label);
  await page.keyboard.press('Escape');
  await expect(mobileDrawer).toBeHidden();
  await expect(mobileTrigger).toBeFocused();
  await mobileTrigger.press('Enter');
  await mobileOverview.click();
  await expect(mobileNavigation).toBeHidden();

  await mobileTrigger.press('Enter');
  const mobileUsers = mobileNavigation.getByRole('link', { name: '账号', exact: true });
  await mobileUsers.press('Enter');
  await expect(page).toHaveURL(
    (url) => url.pathname === '/admin/users' && url.searchParams.get('page') === '1',
  );
  await expect(page.getByRole('heading', { level: 1, name: '账号', exact: true })).toBeVisible();
  await expect(mobileNavigation).toBeHidden();
  await mobileTrigger.press('Enter');
  await expect(mobileUsers).toHaveAttribute('aria-current', 'page');
  await expect(mobileOverview).not.toHaveAttribute('aria-current', 'page');
  await expect(mobileNavigation.locator('[aria-current="page"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(mobileNavigation).toBeHidden();

  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(navigation.getByRole('link', { name: '账号' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(navigation.locator('[aria-current=page]')).toHaveCount(1);
});

test('the 320px admin header keeps navigation, theme, and account actions usable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await mockAdminShell(page);

  await page.goto('/admin');

  const canvasGap = await page.locator('#admin-main').evaluate((main) => {
    return window.innerHeight - main.getBoundingClientRect().bottom;
  });
  expect(Math.abs(canvasGap)).toBeLessThanOrEqual(1);
  const navigationTrigger = page.getByRole('button', { name: '打开管理导航' });
  await expect(navigationTrigger).toBeVisible();
  await expect(navigationTrigger).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.getByRole('link', { name: 'Cherry OJ 管理中心' })).toBeVisible();
  await expect(page.locator('header').getByRole('link', { name: /用户端/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: `切换到 ${alternateTheme.label}` })).toBeVisible();
  await page.getByRole('button', { name: /账号菜单，root-admin/ }).click();
  await expect(page.getByRole('menuitem', { name: '返回用户端' })).toBeVisible();

  const horizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(horizontalOverflow).toBeLessThanOrEqual(1);
});

test.describe('shared visual and accessibility checks', () => {
  test.use({
    viewport: { width: 1280, height: 720 },
    timezoneId: 'Asia/Shanghai',
    locale: 'zh-CN',
  });

  async function checkPage(page: Page, name: string) {
    await page.evaluate(() => document.fonts.ready);
    await page.addScriptTag({ content: axe.source });
    const failures = await page.evaluate(async () => {
      const { violations } = await (window as unknown as { axe: typeof axe }).axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      });
      return violations.flatMap(({ id, nodes }) =>
        nodes.map(({ target, failureSummary }) => ({ id, target, failureSummary })),
      );
    });
    expect.soft(failures).toEqual([]);
    // Allow platform differences in CJK glyphs. Geometry, theme and focus are also tested directly.
    await expect(page).toHaveScreenshot(name + '.png', {
      maxDiffPixelRatio: 0.008,
      animations: 'disabled',
    });
  }

  for (const theme of themeRegistry) {
    test(theme.label + ' login and language list', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await installPreferenceAndFirstFrameProbe(page, { value: theme.id });
      await mockAnonymousShell(page);
      await page.goto('/login');
      await expect(page.getByLabel('用户名')).toBeVisible();
      await checkPage(page, 'login-' + theme.colorScheme);

      await mockAdminShell(page);
      await page.route('**/api/admin/languages', (route) =>
        apiSuccess(route, {
          items: [
            {
              id: 'cpp',
              displayName: 'C++',
              solutionPrefix: '#include <iostream>\n',
              updatedAt: '2026-10-18T01:22:51.534471',
            },
            {
              id: 'python',
              displayName: 'Python 3',
              solutionPrefix: 'import sys\n',
              updatedAt: '2026-10-19T01:22:51.534471',
            },
          ],
        }),
      );
      await page.goto('/admin/languages');
      await expect(page.getByRole('link', { name: 'C++' })).toBeVisible();
      await checkPage(page, 'languages-' + theme.colorScheme);
    });
  }
});

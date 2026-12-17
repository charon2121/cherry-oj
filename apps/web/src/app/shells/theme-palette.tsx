import {
  Button,
  Description,
  Drawer,
  Kbd,
  Label,
  labelVariants,
  ListBox,
  Popover,
  Select,
  selectVariants,
  Switch,
  Tooltip,
  Typography,
} from '@heroui/react';
import {
  CaseSensitive,
  ChevronsUpDown,
  PaintBucket,
  Palette as PaletteIcon,
  RotateCcw,
  Shuffle,
} from 'lucide-react';
import { useEffect, useEffectEvent, useState } from 'react';

import { useTheme } from '@/lib/theme';
import { defaultPalette, fonts, matchingPreset, type Palette, presets } from '@/lib/theme/palette';

import { ThemeColors } from './theme-colors';

type Preset = (typeof presets)[number];
const triggerStyle = selectVariants({ fullWidth: true }).trigger({
  className: 'flex min-w-0 items-center gap-2 forced-colors:border',
});

const radii = [
  { size: 0, code: '–', label: '无圆角' },
  { size: 2, code: 'XS', label: '极小' },
  { size: 4, code: 'S', label: '小' },
  { size: 8, code: 'M', label: '中' },
  { size: 12, code: 'L', label: '大' },
  { size: 16, code: 'XL', label: '超大' },
];

function RadiusPicker({
  label,
  value,
  onChange,
}: {
  label: '表单圆角' | '通用圆角';
  value: number;
  onChange: (radius: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const options = label === '表单圆角' ? radii : radii.slice(0, -1);
  const current = options.find((option) => option.size === value);
  return (
    <div className="grid min-w-0 gap-1.5">
      <span className={labelVariants()}>{label}</span>
      <Popover isOpen={open} onOpenChange={setOpen}>
        <Popover.Trigger aria-label={label} className={triggerStyle}>
          <span className="text-muted font-semibold">{current?.code}</span>
          <span className="mr-auto truncate">{current?.label ?? value + ' px'}</span>
          <ChevronsUpDown aria-hidden className="text-muted size-4" />
        </Popover.Trigger>
        <Popover.Content
          placement="top"
          className="w-72 max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain forced-colors:border"
        >
          <Popover.Dialog aria-label={label} className="p-3">
            <ListBox
              aria-label={label}
              layout="grid"
              className="grid grid-cols-3 gap-2 p-0"
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={current ? [value] : []}
              onSelectionChange={(keys) => {
                if (keys === 'all') return;
                const selected = options.find((option) => keys.has(option.size));
                if (selected) onChange(selected.size);
                setOpen(false);
              }}
            >
              {options.map(({ size, code, label: name }) => (
                <ListBox.Item
                  aria-label={name}
                  key={size}
                  id={size}
                  textValue={name}
                  className="border-border data-selected:border-foreground mt-0 flex flex-col justify-center gap-1 border px-1 py-2"
                  style={{ borderRadius: size }}
                >
                  <span className="font-medium">{code}</span>
                  <span className="text-muted text-xs">{name}</span>
                </ListBox.Item>
              ))}
            </ListBox>
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
    </div>
  );
}

function ThemePresets({
  palette,
  choose,
  onVibrant,
}: {
  palette: Palette;
  choose: (preset: Preset) => void;
  onVibrant: (selected: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = matchingPreset(palette);
  return (
    <div className="grid min-w-0 gap-1.5">
      <span className={labelVariants()}>主题预设</span>
      <Popover isOpen={open} onOpenChange={setOpen}>
        <Popover.Trigger aria-label="主题预设" className={triggerStyle}>
          <PaintBucket aria-hidden className="text-muted size-4" />
          <span className="mr-auto truncate">{selected?.name ?? '自定义'}</span>
          <ChevronsUpDown aria-hidden className="text-muted size-4" />
        </Popover.Trigger>
        <Popover.Content
          placement="top end"
          className="w-80 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain forced-colors:border"
        >
          <Popover.Dialog aria-label="主题预设" className="grid gap-4">
            <ListBox
              layout="grid"
              aria-label="主题预设"
              selectionMode="single"
              className="grid grid-cols-4 gap-x-1 gap-y-3 overflow-visible p-0"
              selectedKeys={selected ? [selected.id] : []}
              disallowEmptySelection
              onSelectionChange={(keys) => {
                if (keys === 'all') return;
                const next = presets.find((preset) => keys.has(preset.id));
                if (next) choose(next);
                setOpen(false);
              }}
            >
              {presets.map(({ name, id, swatch }) => (
                <ListBox.Item
                  key={id}
                  id={id}
                  textValue={name}
                  aria-label={name}
                  className="group mt-0 flex min-w-0 flex-col items-center gap-1.5 p-0.5 hover:bg-transparent data-hovered:bg-transparent forced-colors:data-selected:outline-2"
                >
                  <span
                    aria-hidden
                    className="palette-sample group-data-selected:ring-accent group-data-selected:ring-offset-overlay size-9 rounded-full group-data-selected:ring-2 group-data-selected:ring-offset-2"
                    style={{
                      backgroundImage: `linear-gradient(142deg, ${swatch})`,
                    }}
                  />
                  <span className="text-muted group-data-selected:text-foreground max-w-full text-center text-xs font-medium wrap-anywhere">
                    {name}
                  </span>
                </ListBox.Item>
              ))}
            </ListBox>
            <Switch
              className="w-full border-t pt-3"
              isSelected={palette.vibrant}
              onChange={onVibrant}
            >
              <Switch.Content className="w-full justify-between gap-2">
                <span>
                  <Label>鲜艳配色</Label>
                  <Description className="mt-0.5 block">饱和度更高，对比度较低</Description>
                </span>
                <Switch.Control className="forced-colors:border">
                  <Switch.Thumb className="forced-colors:border-2" />
                </Switch.Control>
              </Switch.Content>
            </Switch>
            <div className="text-muted hidden items-center gap-1.5 text-xs sm:flex">
              按{' '}
              <Kbd>
                <Kbd.Content>T</Kbd.Content>
              </Kbd>{' '}
              随机选择主题
            </div>
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
    </div>
  );
}

function PaletteEditor({ close }: { close: () => void }) {
  const { palette, previewPalette, savePalette } = useTheme();
  const [failed, setFailed] = useState(false);
  useEffect(() => () => previewPalette(null), [previewPalette]);

  function update(changes: Partial<Palette>) {
    setFailed(false);
    const baseHue =
      changes.base === undefined && changes.hue === undefined ? palette.baseHue : undefined;
    previewPalette({ ...palette, ...changes, baseHue });
  }
  function choose(preset: Preset) {
    update({ ...preset.palette, vibrant: palette.vibrant });
  }
  function shuffle() {
    const current = matchingPreset(palette);
    const choices = presets.filter((item) => item !== current);
    const next = choices[Math.floor(Math.random() * choices.length)];
    if (next) choose(next);
  }
  const onShortcut = useEffectEvent(shuffle);
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.key.toLowerCase() !== 't' ||
        (event.target instanceof HTMLElement &&
          (event.target.isContentEditable ||
            event.target.closest('input,textarea,select,[role=combobox]')))
      )
        return;
      event.preventDefault();
      onShortcut();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  return (
    <>
      <Drawer.Header className="sr-only">
        <Drawer.Heading>主题画板</Drawer.Heading>
      </Drawer.Header>
      <Drawer.Body className="text-foreground mx-0 p-0">
        <div className="mx-auto grid max-w-7xl grid-cols-2 items-end gap-x-4 gap-y-3 px-4 py-3 sm:grid-cols-3 sm:px-6 lg:grid-cols-[1.25fr_1fr_1.15fr_1fr_1fr_1.1fr] lg:py-5">
          <ThemeColors palette={palette} update={update} />
          <Select
            className="min-w-0 gap-1.5"
            value={palette.font}
            onChange={(key) => {
              const font = fonts.find((item) => item === key);
              if (font) update({ font });
            }}
          >
            <Label>字体</Label>
            <Select.Trigger className="gap-2">
              <CaseSensitive aria-hidden className="text-muted size-5 shrink-0" />
              <Select.Value className="truncate" />
              <Select.Indicator>
                <ChevronsUpDown aria-hidden className="size-4" />
              </Select.Indicator>
            </Select.Trigger>
            <Select.Popover placement="top" className="min-w-56">
              <ListBox aria-label="字体">
                {fonts.map((font) => (
                  <ListBox.Item key={font} id={font} textValue={font}>
                    {font}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
          <RadiusPicker
            label="通用圆角"
            value={palette.radius}
            onChange={(radius) => update({ radius })}
          />
          <RadiusPicker
            label="表单圆角"
            value={palette.fieldRadius}
            onChange={(fieldRadius) => update({ fieldRadius })}
          />
          <ThemePresets
            palette={palette}
            choose={choose}
            onVibrant={(vibrant) => update({ vibrant })}
          />
        </div>
      </Drawer.Body>
      <Drawer.Footer className="mx-auto mt-0! w-full max-w-7xl gap-1 border-t px-3 py-2 sm:gap-2 sm:px-6">
        {failed && (
          <Typography type="body-sm" role="alert" className="text-danger-soft-foreground w-full">
            浏览器无法保存主题。请允许本地存储后重试。
          </Typography>
        )}
        <Button variant="ghost" onPress={() => update(defaultPalette)}>
          <RotateCcw aria-hidden />
          恢复默认
        </Button>
        <Button
          isIconOnly
          className="mr-auto"
          variant="ghost"
          aria-label="随机主题"
          onPress={shuffle}
        >
          <Shuffle aria-hidden />
        </Button>
        <Button variant="tertiary" slot="close">
          取消
        </Button>
        <Button
          onPress={() => {
            if (savePalette(palette)) close();
            else setFailed(true);
          }}
        >
          保存
        </Button>
      </Drawer.Footer>
    </>
  );
}

export function ThemePalette({
  mobile = false,
  className = '',
}: {
  mobile?: boolean;
  className?: string;
}) {
  return (
    <Drawer>
      <Tooltip isDisabled={mobile}>
        <Button aria-label="主题画板" variant="ghost" isIconOnly={!mobile} className={className}>
          <PaletteIcon aria-hidden />
          {mobile && '主题画板'}
        </Button>
        <Tooltip.Content>主题画板</Tooltip.Content>
      </Tooltip>
      <Drawer.Backdrop variant="transparent">
        <Drawer.Content placement="bottom">
          <Drawer.Dialog className="border-t p-0 forced-colors:[&_button]:border">
            {({ close }) => <PaletteEditor close={close} />}
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>
    </Drawer>
  );
}

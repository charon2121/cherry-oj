import {
  Button,
  type Color,
  ColorArea,
  ColorField,
  ColorSlider,
  ColorSwatch,
  ColorSwatchPicker,
  labelVariants,
  parseColor,
  Popover,
  Slider,
} from '@heroui/react';
import { useState } from 'react';

import { accentHex, defaultPalette, fromHex, type Palette, presets } from '@/lib/theme/palette';

const swatches = presets.slice(0, 7).map(({ palette }) => accentHex(palette));

type Controls = Readonly<{
  palette: Palette;
  update: (change: Partial<Palette>) => void;
}>;

function AccentPicker({ palette, update }: Controls) {
  // 灰阶没有独立色相，保留拾色器内的 HSB 值，使拖回彩色时还能接着调。
  const [picked, setPicked] = useState<Color | null>(null);
  const hex = accentHex(palette);
  const color =
    picked?.toString('hex').toUpperCase() === hex ? picked : parseColor(hex).toFormat('hsb');

  function choose(next: Color | null) {
    if (!next) return;
    setPicked(next.toFormat('hsb'));
    update(fromHex(next.toString('hex'), palette.hue));
  }

  return (
    <Popover>
      <Button isIconOnly variant="ghost" size="sm" className="shrink-0" aria-label="自定义强调色">
        <span aria-hidden className="palette-wheel size-6 rounded-full" />
      </Button>
      <Popover.Content
        placement="top"
        className="w-72 max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain forced-colors:border"
      >
        <Popover.Dialog aria-label="自定义强调色" className="grid gap-3">
          <ColorArea
            aria-label="饱和度与亮度"
            className="h-[clamp(4rem,100dvh_-_27.5rem,9rem)] max-w-none forced-color-adjust-none"
            colorSpace="hsb"
            xChannel="saturation"
            yChannel="brightness"
            value={color}
            onChange={choose}
          >
            <ColorArea.Thumb />
          </ColorArea>
          <ColorSlider
            aria-label="色相"
            channel="hue"
            colorSpace="hsb"
            value={color}
            onChange={choose}
          >
            <ColorSlider.Track className="forced-color-adjust-none">
              <ColorSlider.Thumb />
            </ColorSlider.Track>
          </ColorSlider>
          <ColorSwatchPicker
            aria-label="预设强调色"
            className="justify-between gap-1"
            value={color}
            onChange={choose}
          >
            {swatches.map((value) => (
              <ColorSwatchPicker.Item key={value} color={value}>
                <ColorSwatchPicker.Swatch className="forced-color-adjust-none" />
                <ColorSwatchPicker.Indicator />
              </ColorSwatchPicker.Item>
            ))}
          </ColorSwatchPicker>
          <ColorField aria-label="强调色 HEX" value={color} onChange={choose}>
            <ColorField.Group variant="secondary">
              <ColorField.Prefix>
                <ColorSwatch color={color} size="xs" />
              </ColorField.Prefix>
              <ColorField.Input className="font-mono" />
            </ColorField.Group>
          </ColorField>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

export function ThemeColors({ palette, update }: Controls) {
  const { hue, base, baseHue = hue } = palette;
  // 纯灰色没有可见色相。允许从黑白预设直接拖回彩色。
  const { lightness, chroma } = palette.chroma === 0 ? defaultPalette : palette;
  const gradient = Array.from(
    { length: 17 },
    (_, step) => `oklch(${lightness} ${chroma} ${step * 22.5})`,
  ).join(',');
  return (
    <>
      <div className="grid min-w-0 grid-rows-[auto_1fr] gap-1.5 self-stretch">
        <span className={labelVariants()}>强调色</span>
        <div className="flex min-w-0 items-center gap-2">
          <Slider
            aria-label="色相"
            className="palette-slider min-w-0"
            value={hue}
            minValue={0}
            maxValue={360}
            onChange={(value) => {
              if (typeof value === 'number') update({ hue: value, lightness, chroma });
            }}
          >
            <Slider.Track style={{ backgroundImage: `linear-gradient(to right, ${gradient})` }}>
              <Slider.Thumb />
            </Slider.Track>
          </Slider>
          <AccentPicker palette={palette} update={update} />
        </div>
      </div>
      <div className="grid min-w-0 grid-rows-[auto_1fr] gap-1.5 self-stretch">
        <span className={labelVariants()}>底色</span>
        <Slider
          aria-label="底色"
          className="palette-slider min-w-0 items-center"
          value={Math.round(base * 10000)}
          minValue={0}
          maxValue={200}
          onChange={(value) => {
            if (typeof value === 'number') update({ base: value / 10000 });
          }}
        >
          <Slider.Track
            style={{
              backgroundImage: `linear-gradient(to right, oklch(0.7 0 ${baseHue}), oklch(0.7 0.02 ${baseHue}))`,
            }}
          >
            <Slider.Thumb />
          </Slider.Track>
        </Slider>
      </div>
    </>
  );
}

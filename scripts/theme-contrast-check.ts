import assert from 'node:assert/strict';
import type { Page } from '@playwright/test';

export async function checkDarkTextContrast(page: Page) {
  const failures = await page.evaluate(() => {
    type Color = [number, number, number, number];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    const colors = new Map<string, Color>();
    const math = {
      color(value: string): Color {
        const saved = colors.get(value);
        if (saved) return saved;
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = value;
        context.fillRect(0, 0, 1, 1);
        const rgba = context.getImageData(0, 0, 1, 1).data;
        const parsed: Color = [rgba[0], rgba[1], rgba[2], rgba[3] / 255];
        colors.set(value, parsed);
        return parsed;
      },
      over(front: Color, back: Color): Color {
        return [
          front[0] * front[3] + back[0] * (1 - front[3]),
          front[1] * front[3] + back[1] * (1 - front[3]),
          front[2] * front[3] + back[2] * (1 - front[3]),
          1,
        ];
      },
      luminance(value: Color) {
        const linear = value.slice(0, 3).map((channel) => {
          const s = channel / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
      },
    };
    const issues: { element: string; text: string; color: string; ratio: number }[] = [];
    for (const element of document.querySelectorAll<HTMLElement>('body *')) {
      if (element.closest('svg, script, style, .visually-hidden')) continue;
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const bounds = element.getBoundingClientRect();
      if (!bounds.width || !bounds.height) continue;
      const input = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
      const select = element instanceof HTMLSelectElement;
      if (input && ['checkbox', 'radio', 'file', 'hidden'].includes(element.type)) continue;
      const text = input
        ? element.value || element.placeholder
        : select
          ? [...element.selectedOptions]
              .map((option) => option.textContent)
              .join(' ')
              .trim()
          : [...element.childNodes]
              .filter((node) => node.nodeType === Node.TEXT_NODE)
              .map((node) => node.textContent)
              .join('')
              .trim();
      if (!text) continue;
      const style = getComputedStyle(element);
      const foreground =
        input && !element.value && element.placeholder
          ? getComputedStyle(element, '::placeholder')
          : style;
      const ink = math.color(
        foreground.getPropertyValue('-webkit-text-fill-color') || foreground.color,
      );
      const ancestors: HTMLElement[] = [];
      for (let node: HTMLElement | null = element; node; node = node.parentElement)
        ancestors.unshift(node);
      let background: Color = [255, 255, 255, 1];
      let opacity = Number(foreground.opacity);
      for (const ancestor of ancestors) {
        const ancestorStyle = getComputedStyle(ancestor);
        const surface = math.color(ancestorStyle.backgroundColor);
        background = math.over(
          [surface[0], surface[1], surface[2], surface[3] * Number(ancestorStyle.opacity)],
          background,
        );
        if (ancestor !== element) opacity *= Number(ancestorStyle.opacity);
      }
      const painted = math.over([ink[0], ink[1], ink[2], ink[3] * opacity], background);
      const textLuminance = math.luminance(painted);
      const backgroundLuminance = math.luminance(background);
      const ratio =
        (Math.max(textLuminance, backgroundLuminance) + 0.05) /
        (Math.min(textLuminance, backgroundLuminance) + 0.05);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      if (ratio + 0.01 < (large ? 3 : 4.5)) {
        issues.push({
          element: `${element.tagName.toLowerCase()}.${element.className}`,
          text: text.slice(0, 70),
          color: foreground.color,
          ratio: Number(ratio.toFixed(2)),
        });
      }
    }
    return issues;
  });
  assert.deepEqual(failures, [], `Unreadable dark-mode text at ${page.url()}`);
}

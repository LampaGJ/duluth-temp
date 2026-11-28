import { describe, expect, it } from 'vitest';
import { ICON_SVG, isIconName } from '../../src/ui/icons';

describe('bundled icons', () => {
  it('every icon is real SVG text from the local package, with a viewBox and a path', () => {
    const names = Object.keys(ICON_SVG);
    expect(names.length).toBeGreaterThan(20);
    for (const name of names) {
      const svg = ICON_SVG[name as keyof typeof ICON_SVG];
      expect(svg, name).toMatch(/^<svg[^>]+viewBox="0 -960 960 960"/);
      expect(svg, name).toContain('<path');
      // Inline SVG must not pull anything from another host.
      expect(svg, name).not.toMatch(/href=|url\(|<script|<image/);
    }
  });

  it('isIconName accepts known names and rejects everything else', () => {
    expect(isIconName('refresh')).toBe(true);
    expect(isIconName('not_an_icon')).toBe(false);
    expect(isIconName('toString')).toBe(false);
  });
});

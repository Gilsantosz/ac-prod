import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const file = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const channel = (value) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex) => {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// Fundos medidos no teste de usabilidade (axe-core) em cada tema.
const DARK_CARD = '#15252e';
const DARK_TINTED = '#2f3e55'; // o selo translúcido mais claro medido no tema escuro
const LIGHT_PAGE = '#eef4f8';

describe('paleta de contraste (WCAG AA, 4,5:1)', () => {
  const dark = file('src/styles/contrast-dark.css');
  const light = file('src/styles/contrast-light.css');
  const shared = file('src/styles/contrast-shared.css');

  it('carrega as três folhas depois do desenho do sistema', () => {
    const index = file('src/index.css');
    const order = ['workspace-design.css', 'contrast-shared.css', 'contrast-light.css', 'contrast-dark.css']
      .map(name => index.indexOf(name));
    expect(order.every(position => position >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('cada tom de texto do tema escuro passa sobre o cartão e sobre o selo translúcido', () => {
    const tones = [...dark.matchAll(/--lf-dk-([a-z]+):\s*(#[0-9a-f]{6});/g)];
    expect(tones.length).toBeGreaterThanOrEqual(18);
    for (const [, name, hex] of tones) {
      expect(contrast(hex, DARK_CARD), `${name} sobre o cartão`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex, DARK_TINTED), `${name} sobre o selo`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('o tema escuro só troca a cor quando não há variante dark: e fora de superfície clara', () => {
    const rules = [...dark.matchAll(/:root\.dark \.text-[a-z]+-\d00([^{]*)\{ color: var\(--lf-dk-[a-z]+, #[0-9a-f]{6}\); \}/g)];
    expect(rules.length).toBe(17 * 4);
    expect(rules.every(([, guard]) => guard.includes(':not([class*="dark:text-"])'))).toBe(true);
    expect(dark).toContain('):not([class*="dark:bg-"]) {');
    expect(dark).toContain('--lf-dk-brand: initial;');
  });

  it('os tons que substituem o 600 no tema claro passam sobre branco e sobre o fundo da página', () => {
    const tones = [...light.matchAll(/:root:not\(\.dark\) \.text-[a-z]+-600 \{ color: (#[0-9a-f]{6}); \}/g)];
    expect(tones.length).toBe(11);
    for (const [rule, hex] of tones) {
      expect(contrast(hex, '#ffffff'), rule).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex, LIGHT_PAGE), rule).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('texto branco passa sobre cada fundo colorido ajustado e sobre o azul da marca dos dois temas', () => {
    const backgrounds = [...shared.matchAll(/\.text-white[^{]*\{ background-color: (#[0-9a-f]{6}); \}/g)].map(([, hex]) => hex);
    expect(backgrounds.length).toBeGreaterThanOrEqual(10);
    for (const hex of [...backgrounds, '#005ef5', '#0a68ff', '#15803d', '#008558']) {
      expect(contrast('#ffffff', hex), hex).toBeGreaterThanOrEqual(4.5);
    }
  });
});

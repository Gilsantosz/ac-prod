import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';

const read = (file) => readFileSync(resolve(process.cwd(), file), 'utf8');
const css = read('src/styles/dark-theme.css');

describe('Tema escuro global, sem mudar o modo claro', () => {
  it('carrega o tema pelo CSS global, e não apenas pela página Painel', () => {
    expect(read('src/index.css')).toContain("@import './styles/dark-theme.css'");
    expect(read('src/main.jsx')).toContain('<ThemeRoot><App /></ThemeRoot>');
  });
  it('mantém todas as regras de aparência restritas à raiz escura', () => {
    postcss.parse(css).walkRules((rule) => expect(rule.selectors.every((selector) => selector.trim().startsWith(':root.dark'))).toBe(true));
  });
  it('preserva a base clara e compartilha o gradiente aprovado', () => {
    const light = postcss.parse(read('src/index.css')).nodes.flatMap((n) => n.nodes || []).find((n) => n.selector === ':root');
    const values = Object.fromEntries(light.nodes.filter((n) => n.type === 'decl').map((n) => [n.prop, n.value]));
    expect(values).toMatchObject({ '--background': '0 0% 93%', '--card': '0 0% 100%', '--foreground': '0 0% 0%', '--muted-foreground': '220 8% 46%' });
    expect(css).toContain('--card-gradient: linear-gradient(135deg, hsl(var(--card)) 55%, hsl(var(--app-surface-end)))');
    expect(css).toContain('--app-surface-end: 222 35% 15%');
    expect(css).not.toMatch(/\.bg-(red|green|amber|emerald|rose)|\.text-(red|green|amber|emerald|rose)/);
  });
});

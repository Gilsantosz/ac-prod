import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import Gamification from './Gamification';

const { list } = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('@/lib/localDb', () => ({ base44: { entities: { ProductionEntry: { list } } } }));
const clients = [];
const read = file => readFileSync(path.resolve(process.cwd(), file), 'utf8');
function mount(entries) {
  list.mockResolvedValue(entries);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return render(<QueryClientProvider client={client}><Gamification /></QueryClientProvider>);
}
afterEach(() => {
  cleanup(); clients.splice(0).forEach(client => client.clear());
  document.documentElement.classList.remove('dark'); vi.clearAllMocks();
});

vi.mock('@/components/gamification/ProductionLeaderboard', () => ({ default: () => null }));

describe('Gamificação: tema escuro sem alterar produção nem modo claro', () => {
  it('limita todas as regras ao modo escuro da página ou ao seu portal', () => {
    const css = postcss.parse(read('src/styles/gamification-theme.css'));
    let rules = 0;
    css.walkRules(rule => {
      rules++;
      rule.selectors.forEach(selector => {
        expect(selector).toMatch(/^:root\.dark \.gamification-(?:page|month-menu)(?:\s|\[|$)/);
      });
    });
    expect(rules).toBeGreaterThan(20);
    expect(css.toString()).toContain('background-image: var(--card-gradient)');
    expect(css.toString()).toContain('hsl(var(--muted-foreground))');
  });

  it('marca o menu portado fora da página e associa o rótulo ao seletor', () => {
    const source = read('src/pages/Gamification.jsx');
    expect(source).toContain('gamification-page');
    expect(source).toContain('gamification-month-menu');
    expect(source).toContain('htmlFor="gamification-month"');
    expect(source).toContain('SelectTrigger id="gamification-month"');
  });

  it.each(['light', 'dark'])('mantém ranking e filtro mensal no tema %s', async theme => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const date = new Date();
    const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    mount([
      { cell: 'Embalagem teste', shift: '1º Turno', date: `${month}-01`, produced: 100, target: 100, scrap: 0 },
      { cell: 'Outro mês', shift: '2º Turno', date: '2000-01-01', produced: 9999, target: 1, scrap: 0 },
    ]);
    expect(screen.getByRole('heading', { name: 'Gamificação' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Mês' })).toBeInTheDocument();
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Embalagem teste')).toBeInTheDocument();
    expect(within(table).getByText('100%')).toBeInTheDocument();
    expect(within(table).getByText('130')).toBeInTheDocument();
    expect(screen.queryByText('Outro mês')).not.toBeInTheDocument();
    expect(list).toHaveBeenCalledWith('-created_date', 2000);
    expect(document.documentElement.classList.contains('dark')).toBe(theme === 'dark');
  });

  it('mantém o estado vazio sem inventar equipes', async () => {
    mount([]);
    expect(await screen.findByText('Nenhum dado de produção para o mês selecionado.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

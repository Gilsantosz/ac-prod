import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import Gamification from './Gamification';
const { snapshot } = vi.hoisted(() => ({ snapshot: { target: 100, status: 'ready', entries: true } }));
vi.mock('@/components/gamification/ProductionLeaderboard', () => ({ default: () => <section data-testid="participant-rankings">Rankings de operadores, duplas e equipes preservados</section> }));
vi.mock('@/hooks/useGoalProgressData', () => ({ useGoalProgressData: (from, to) => {
  const day = from.slice(0, 7) + '-28';
  const calendar = Array.from({ length: Number(to.slice(-2)) }, (_, i) => ({ date: from.slice(0, 7) + '-' + String(i + 1).padStart(2, '0'), is_workday: i === 27 }));
  return { status: snapshot.status, context: { goals: snapshot.entries ? [{ date: day, cell_name: 'Embalagem teste', shift: '1º Turno', metric_unit: 'pieces', target: snapshot.target }] : [], calendar }, entries: snapshot.entries ? [{ date: day, cell: 'Embalagem teste', shift: '1º Turno', metric_unit: 'pieces', produced: 100, target: 9999 }] : [], refresh: vi.fn(), updatedAt: Date.now(), error: snapshot.status === 'unavailable' ? new Error('denied') : null };
} }));
afterEach(() => { cleanup(); document.documentElement.classList.remove('dark'); Object.assign(snapshot, { target: 100, status: 'ready', entries: true }); });
describe('Gamificação: metas vigentes e temas preservados', () => {
  it('mantém a camada escura isolada à página e ao seu portal', () => {
    const css = postcss.parse(readFileSync('src/styles/gamification-theme.css', 'utf8'));
    let rules = 0; css.walkRules(rule => { rules++; rule.selectors.forEach(selector => expect(selector).toMatch(/^:root\.dark \.gamification-(?:page|month-menu)(?:\s|\[|$)/)); });
    expect(rules).toBeGreaterThan(20);
  });
  it.each(['light', 'dark'])('recalcula atingimento e pontos no tema %s mantendo os rankings de participantes', theme => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const rendered = render(<Gamification />);
    expect(screen.getByRole('heading', { name: 'Gamificação' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Mês' })).toBeInTheDocument();
    expect(screen.getByTestId('participant-rankings')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Ranking de metas vigentes' });
    expect(within(table).getByText('100%')).toBeInTheDocument();
    expect(within(table).getByText('130')).toBeInTheDocument();
    snapshot.target = 200; rendered.rerender(<Gamification />);
    expect(within(table).getByText('50%')).toBeInTheDocument();
    expect(within(table).getByText('40')).toBeInTheDocument();
    expect(document.documentElement.classList.contains('dark')).toBe(theme === 'dark');
  });
  it('mostra estado vazio sem inventar equipes ou metas', () => {
    snapshot.entries = false; render(<Gamification />);
    expect(screen.getByText('Nenhum apontamento ou meta aplicável aos filtros.')).toBeInTheDocument();
  });
  it('suspende os indicadores quando falha a consulta de metas', () => {
    snapshot.status = 'unavailable'; render(<Gamification />);
    expect(screen.getByRole('alert')).toHaveTextContent('percentuais estão suspensos');
    expect(screen.queryByRole('table', { name: 'Ranking de metas vigentes' })).not.toBeInTheDocument();
  });
});

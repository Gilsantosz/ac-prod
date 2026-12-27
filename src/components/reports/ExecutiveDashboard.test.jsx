import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import ExecutiveDashboard, { ExecutiveGoalCoverage } from './ExecutiveDashboard';
import { buildDashboardGoalAnalysis } from '@/lib/dashboardGoalAnalysis';

const date = '2026-09-21';
const analysis = buildDashboardGoalAnalysis(
  [{ id: 'record', date, cell: 'Corte', shift: '1º Turno', metric_unit: 'pieces', produced: 50, downtime: 2 }],
  [{ id: 'goal', date, cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target: 100 }],
  { period: { from: date, to: date }, validCells: ['Corte'] },
);
it('mantém a cobertura no componente padrão e permite apresentar o mesmo disclosure fora dos KPIs', () => {
  const { rerender } = render(<ExecutiveDashboard analysis={analysis} />);
  expect(within(screen.getByTestId('executive-kpis')).getByText('1/1 grupos com meta compatível')).toBeInTheDocument();
  rerender(<><ExecutiveDashboard analysis={analysis} showCoverage={false} /><aside aria-label="Informações"><ExecutiveGoalCoverage analysis={analysis} /></aside></>);
  expect(within(screen.getByTestId('executive-kpis')).queryByText('1/1 grupos com meta compatível')).not.toBeInTheDocument();
  expect(within(screen.getByRole('complementary', { name: 'Informações' })).getByText('1/1 grupos com meta compatível')).toBeInTheDocument();
  expect(screen.getByText(/Restam 50 para a meta/)).toBeInTheDocument();
  expect(screen.getAllByText('50')).toHaveLength(2);
});
it('preserva o estado pendente e a ausência de cobertura ao mudar apenas sua posição', () => {
  const { rerender } = render(<ExecutiveGoalCoverage analysis={{ ...analysis, status: 'loading' }} />);
  expect(screen.getByText('Base aguardando confirmação')).toBeInTheDocument();
  rerender(<ExecutiveGoalCoverage analysis={null} />);
  expect(screen.queryByText('Base aguardando confirmação')).not.toBeInTheDocument();
});
it('reserva o minigráfico enquanto os 7 dias carregam e o desenha quando chegam', () => {
  const { rerender } = render(<ExecutiveDashboard analysis={analysis} compact trendLoading />);
  expect(screen.getAllByTestId('kpi-sparkline-loading')).toHaveLength(4);
  expect(screen.getByRole('img', { name: 'Produção registrada: carregando os últimos 7 dias' })).toBeInTheDocument();
  const trend = { produced: [10, 20, 30, null, 40, 50, 60], target: [100, 100, 100, 100, 100, 100, 100], attainment: [null, null, null, null, null, null, 50], downtime: [] };
  rerender(<ExecutiveDashboard analysis={analysis} compact trend={trend} />);
  expect(screen.queryByTestId('kpi-sparkline-loading')).not.toBeInTheDocument();
  expect(screen.getByRole('img', { name: /^Produção registrada, últimos 7 dias/ })).toBeInTheDocument();
  expect(screen.getByRole('img', { name: /^Meta vigente do período, últimos 7 dias/ })).toBeInTheDocument();
  // Sem dois pontos conhecidos não há linha para desenhar.
  expect(screen.queryByRole('img', { name: /^Atingimento da meta, últimos/ })).not.toBeInTheDocument();
});

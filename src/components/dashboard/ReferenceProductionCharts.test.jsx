import { expect, it, vi } from 'vitest';
import { buildReferenceHourlySeries } from './ReferenceProductionCharts';

it('acumula somente horários confirmados e mantém o volume sem hora em categoria explícita', () => {
  const source = [{ key: 'Sem hora no relatório', produced: 5 }, { key: '10:00', produced: 7 }, { key: '08:00', produced: 13 }];
  expect(buildReferenceHourlySeries(source)).toEqual([
    { hour: '08:00', volume: 13, accumulated: 13 },
    { hour: '10:00', volume: 7, accumulated: 20 },
    { hour: 'Sem hora no relatório', volume: 5, accumulated: null },
  ]);
  expect(source[0]).toEqual({ key: 'Sem hora no relatório', produced: 5 });
});

it('desenha um degradê sob a linha das confirmações por hora sem item extra na legenda', async () => {
  const { cloneElement } = await import('react');
  vi.resetModules();
  vi.doMock('./PanelResponsiveContainer', () => ({ default: ({ children }) => cloneElement(children, { width: 480, height: 220 }) }));
  const { render } = await import('@testing-library/react');
  const { ReferenceHourlyChart } = await import('./ReferenceProductionCharts');
  const { container } = render(<ReferenceHourlyChart title="Confirmações por hora" unitLabel="peças" compact
    grouped={[{ key: '11:00', produced: 1500 }, { key: '12:00', produced: 20 }, { key: '13:00', produced: 120 }]} />);
  const fill = [...container.querySelectorAll('linearGradient')].find(gradient => gradient.id.endsWith('-hourly-fill'));
  expect(fill?.getAttribute('y2')).toBe('100%');
  expect([...fill.querySelectorAll('stop')].map(stop => Number(stop.getAttribute('stop-opacity')))).toEqual([0.22, 0.025]);
  const area = container.querySelector('.reference-line-fill path.recharts-area-area');
  expect(area?.getAttribute('fill')).toBe(`url(#${fill.id})`);
  expect(container.querySelector('.recharts-line-curve')?.getAttribute('stroke')).toMatch(/-hourly\)$/);
  expect(container.textContent).not.toContain('Acumulado com hora');
  vi.doUnmock('./PanelResponsiveContainer');
});

import { expect, it } from 'vitest';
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

import { describe, expect, it } from 'vitest';
import { barsChart, insightCharts, sanitizeChatCharts } from './chatCharts';

describe('gráficos do chat', () => {
  it('aceita só rótulos e números, limita tamanho e percentual', () => {
    const [chart] = sanitizeChatCharts([{ type: 'progress', title: '<b>x</b>', items: [{ label: 'A<script>', value: 140, tone: 'hack' }, { label: 'B', value: -1 }, { label: 'C', value: 'x' }] }]);
    expect(chart).toEqual({ type: 'progress', title: 'b x /b', items: [{ label: 'A script', value: 100 }] });
    expect(sanitizeChatCharts([{ type: 'pie', items: [{ label: 'A', value: 1 }] }])).toBeUndefined();
    expect(sanitizeChatCharts('x')).toBeUndefined();
  });
  it('barras ordenadas sem zeros', () => {
    expect(barsChart('T', [['a', 0], ['b', 5], ['c', 9]]).items.map(item => item.label)).toEqual(['c', 'b']);
    expect(barsChart('T', [['a', 0]])).toBeNull();
  });
  it('análise operacional vira eficiência por célula e paradas', () => {
    const charts = insightCharts({ kpis: {}, byCell: [{ cell: 'Corte', produced: 90, target: 100, efficiency: 90 }], topReasons: [{ reason: 'Setup', minutes: 30 }] });
    expect(charts.map(chart => chart.type)).toEqual(['progress', 'bars']);
    expect(charts[0].items[0]).toEqual(expect.objectContaining({ label: 'Corte', value: 90, tone: 'amber' }));
    expect(insightCharts({}, 'quality')).toEqual([]);
  });
});

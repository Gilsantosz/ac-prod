// Gráficos leves do chat: só dados agregados (rótulo + número), sem HTML nem URL.
// Tipos: 'bars' (comparação) e 'progress' (percentual 0–100).
const TONES = new Set(['green', 'amber', 'red', 'blue', 'slate']);
const text = (value, max = 60) => String(value ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export function sanitizeChatCharts(charts) {
  if (!Array.isArray(charts)) return undefined;
  const safe = charts.slice(0, 3).map(chart => {
    if (!chart || !['bars', 'progress'].includes(chart.type) || !Array.isArray(chart.items)) return null;
    const items = chart.items.slice(0, 12).map(item => {
      const value = Number(item?.value);
      if (!item || !Number.isFinite(value) || value < 0) return null;
      return { label: text(item.label) || '—', value: chart.type === 'progress' ? Math.min(100, value) : value,
        ...(item.hint ? { hint: text(item.hint, 40) } : {}), ...(TONES.has(item.tone) ? { tone: item.tone } : {}) };
    }).filter(Boolean);
    if (!items.length) return null;
    return { type: chart.type, title: text(chart.title, 80), ...(chart.unit ? { unit: text(chart.unit, 12) } : {}), items };
  }).filter(Boolean);
  return safe.length ? safe : undefined;
}

export const progressTone = percent => percent >= 90 ? 'green' : percent >= 50 ? 'blue' : percent >= 20 ? 'amber' : 'slate';

/** Barras ordenadas a partir de pares [rótulo, valor], ignorando zeros. */
export function barsChart(title, pairs, { unit = '', limit = 8, tone } = {}) {
  const items = pairs.filter(([, value]) => Number(value) > 0).sort((a, b) => b[1] - a[1]).slice(0, limit)
    .map(([label, value, hint]) => ({ label, value: Number(value), ...(hint ? { hint } : {}), ...(tone ? { tone } : {}) }));
  return items.length ? { type: 'bars', title, ...(unit ? { unit } : {}), items } : null;
}

/** Gráficos da análise operacional, conforme o foco da pergunta. */
export function insightCharts(analysis, focus = 'production') {
  if (!analysis || typeof analysis !== 'object') return [];
  const kpis = analysis.kpis || {};
  const charts = [];
  if (focus === 'quality') {
    charts.push(barsChart('🧪 Pareto de defeitos', (analysis.quality?.topDefects || []).map(item => [item.label, item.quantity]), { unit: 'peças', tone: 'red' }));
    charts.push(barsChart('🏭 Não conformidades por célula', (analysis.quality?.topCells || []).map(item => [item.label, item.quantity]), { unit: 'peças', tone: 'amber' }));
  } else if (focus === 'downtime') {
    charts.push(barsChart('⏱️ Minutos de parada por causa', (analysis.topReasons || []).map(item => [item.reason, item.minutes]), { unit: 'min', tone: 'red' }));
  } else if (focus === 'lots') {
    charts.push(barsChart('📦 Lotes no período', [['Concluídos', kpis.completedLots], ['Em atraso', kpis.lateLots], ['Bloqueados', kpis.blockedLots]], { unit: 'lotes' }));
  } else if (focus !== 'predictive') {
    const cells = (analysis.byCell || []).filter(cell => cell.target > 0).slice(0, 8)
      .map(cell => ({ label: cell.cell, value: Math.round(cell.efficiency * 10) / 10, hint: `${Number(cell.produced).toLocaleString('pt-BR')} de ${Number(cell.target).toLocaleString('pt-BR')}`,
        tone: cell.efficiency >= 95 ? 'green' : cell.efficiency >= 80 ? 'amber' : 'red' }));
    if (cells.length) charts.push({ type: 'progress', title: '🎯 Eficiência por célula (% da meta)', items: cells });
    else charts.push(barsChart('🏭 Produção por célula', (analysis.byCell || []).map(cell => [cell.cell, cell.produced]), { unit: 'peças' }));
    charts.push(barsChart('⏱️ Principais paradas', (analysis.topReasons || []).map(item => [item.reason, item.minutes]), { unit: 'min', tone: 'red', limit: 5 }));
  }
  return charts.filter(Boolean);
}

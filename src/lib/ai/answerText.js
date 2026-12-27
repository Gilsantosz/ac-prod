import { splitTables } from '@/components/assistant/ChatTable';

/** Resposta do Copilot em texto simples, pronta para colar em mensagem ou e-mail. */
export function plainAnswerText({ content, charts } = {}) {
  const body = splitTables(content).map((segment) => (segment.type === 'table'
    ? segment.rows.map((row) => `• ${segment.header.map((title, index) => `${title}: ${row[index] ?? ''}`).join(' | ')}`).join('\n')
    : segment.text.replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/^\s*---+\s*$/gm, '')))
    .join('\n');
  const graphs = (Array.isArray(charts) ? charts : []).map((chart) => [chart.title,
    ...(chart.items || []).map((item) => `• ${item.label}: ${item.value}${chart.type === 'progress' ? '%' : chart.unit ? ` ${chart.unit}` : ''}`)].filter(Boolean).join('\n'));
  return [body, ...graphs].join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

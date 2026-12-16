// Página sintética do relatório "Cartão Ponto", com as posições (pt) do PDF real do sistema de ponto.
// Nomes e números são fictícios. Gera os itens { str, x, y, w } que o pdfjs devolve em getTextContent.
const COLUMN_LEFT = {
  worked: 159.4, night: 193.8, night_bonus: 224, reduced: 254.1, excused: 284.2, absence_late: 310.6,
  certificate_morning: 327.2, certificate_afternoon: 349.2, overtime_50: 380, overtime_60: 404.8, overtime_80: 428.3,
  overtime_100: 454.3, bank_credit: 478, bank_debit: 503.8, comp_credit: 530.5, comp_debit: 554.7,
};
const width = text => Math.round(String(text).length * 4.5 * 10) / 10;
const item = (str, x, y, w = width(str)) => ({ str, x, y, w });

/**
 * @param {{ code?: string, name?: string, role?: string, team?: string, from?: string, to?: string,
 *   rows: { dt: string, weekday: string, code: string, marks?: string, values?: Record<string, string> }[],
 *   totals?: [string, string][] | null, header?: boolean }} card
 */
export function timecardPageItems({ code = '900001', name = 'MARIA EXEMPLO DA SILVA', role = 'OPERADOR PRODUCAO I', team = 'EQP - INDUSTRIA TESTE',
  from = '15/11/2026', to = '15/12/2026', rows, totals = [], header = true }) {
  const items = [
    item('Cartão Ponto', 112.7, 806.6, 72.1),
    item(`Período : ${from} a ${to}`, 253.3, 808.8, 141.7),
    item('Pág.:', 518.5, 808.8, 20.5), item('1', 560.8, 808.8, 4.8),
    item('Empregador:', 128.9, 792, 43.7), item('1000', 174.1, 792, 17.6), item('EMPRESA EXEMPLO LTDA', 197.8, 792),
    item('Empregado:', 41.4, 743.2, 41.1), item(code, 93.9, 743.2, 21.9), item(name, 150.4, 743.2),
    item('Cargo:', 59.3, 730.1, 23.1), item(role, 85.8, 730.1), item('CTPS:', 359.9, 730.1, 21.5), item('000000000 -', 391.5, 730.1, 45.7),
    item('Localização:', 38.5, 717, 43.9), item('1.4.3.02.01.01.01.1', 85.8, 717, 66.7), item(team, 240.8, 717, 78.1), item('Categoria: Mensalista', 345.6, 717, 75.9),
    item('Horários:', 55, 705.4, 26.8), item('0241', 85.8, 705.4, 14.4), item('14:30 19:30 20:00 22:30', 116, 705.4, 72.2),
    item('0242', 85.8, 694.5, 14.4), item('09:30 12:00 12:30 16:30', 116, 694.5, 72.2),
  ];
  if (header) {
    items.push(
      item('DT', 13.4, 681.4, 8.6), item('Sem', 27.7, 681.4, 13.6), item('Hor', 50, 681.4, 12.1), item('Marcações de Ponto', 68.6, 681.4, 64.2),
      item('Horas', 157.6, 681.4, 18.3), item('Hora', 192.2, 681.4, 14.7), item('Adic.', 223.2, 681.4, 15.8), item('Hora', 252.9, 681.4, 14.7),
      item('Hora', 283.9, 681.4, 14.7), item('Falta/', 310.3, 681.4, 16.9), item('Atest 1/2 Per', 334.1, 681.4, 40.2),
      item('HE', 383.6, 681.4, 9), item('HE', 406.6, 681.4, 9), item('HE', 431.9, 681.4, 9), item('HE', 459.5, 681.4, 9),
      item('Crédito Débito', 477.7, 681.4, 45), item('Crédito Débito', 527.4, 681.4, 45),
      item('Trabalhada Noturna Noturno Reduzida Abonada Atraso', 148.3, 670.4, 173.1), item('Manhã Tarde', 326.1, 670.4, 40.4),
      item('50%', 376.1, 670.4, 12.9), item('60%', 401, 670.4, 12.9), item('80%', 425.9, 670.4, 12.9), item('100%', 450.8, 670.4, 16.5),
      item('BH', 479.2, 670.4, 9.3), item('BH', 505.3, 670.4, 9.3), item('Comp', 529, 670.4, 18.3), item('Comp', 554.5, 670.4, 18.3),
    );
  }
  rows.forEach((row, index) => {
    const y = Math.round((659.5 - index * 13.1) * 10) / 10;
    items.push(item(row.dt, 14.1, y, 7.2), item(row.weekday, 27.7, y, 13.6), item(row.code, 48.5, y, 14.4));
    if (row.marks) items.push(item(row.marks, 71.1, y));
    for (const [column, value] of Object.entries(row.values || {})) items.push(item(value, COLUMN_LEFT[column], y, 16.2));
  });
  if (totals) {
    const positions = [[17, 103.1], [148.3, 232.2], [277.4, 387.2], [432.4, 540]];
    totals.forEach(([label, value], index) => {
      const [labelX, valueX] = positions[Math.floor(index / 6)] || positions[0];
      const y = Math.round((249.7 - (index % 6) * 15.3) * 10) / 10;
      items.push(item(`${label}:`, labelX, y), item(value, valueX, y, 23.5));
    });
  }
  // A ordem do pdfjs não segue a leitura visual: embaralha de forma estável para não depender dela.
  return items.map((value, index) => ({ value, index, key: (index * 7919) % 1009 })).sort((a, b) => a.key - b.key || a.index - b.index).map(({ value }) => value);
}

export const FULL_DAY = { worked: '07:00', night: '00:30', night_bonus: '00:30', reduced: '00:04' };

import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { unzipSync, strFromU8 } from 'fflate';
import {
  buildReplacementHistoryWorkbook, crc32, plantDateTime, replacementHistoryFileName, zipFiles,
} from '../../supabase/functions/_shared/replacementHistoryWorkbook.mjs';

const orders = [
  { id: 'a', replacement_code: 'REP-2', status: 'completed', created_at: '2026-01-31T20:00:00Z', completed_at: '2026-02-01T02:30:00Z',
    general_lot_code: '16081', lot_code: 'CLI-1', order_number: '147892', customer_name: 'Cliente <Teste> & Filhos', priority: 'high',
    reason: 'Lascou\u0007 na borda', original_piece_id: 'p1' },
  { id: 'b', replacement_code: 'REP-1', status: 'cancelled', created_at: '2026-01-02T12:00:00Z', cancelled_at: '2026-01-03T12:00:00Z', original_piece_id: 'p2' },
  { id: 'c', replacement_code: 'REP-3', status: 'Finalizada', created_at: '2026-12-31T23:00:00Z', updated_at: '2027-01-01T02:59:00Z' },
];
const pieces = new Map([['p1', { piece_name: 'PAINEL SINTÉTICO 1', piece_code: 'PNL01', traceability_code: '10200001' }]]);

describe('planilha anual do histórico de reposições', () => {
  it('abre no Excel com histórico em ordem de conclusão, resumo mensal no horário de Brasília e texto escapado', async () => {
    const { bytes, rows, completed, cancelled } = await buildReplacementHistoryWorkbook({ year: 2026, orders, pieces, generatedAt: '2027-01-01T03:10:00Z' });
    expect({ rows, completed, cancelled }).toEqual({ rows: 3, completed: 2, cancelled: 1 });
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes);
    expect(book.worksheets.map(sheet => sheet.name)).toEqual(['Histórico 2026', 'Resumo por mês', 'Sobre esta cópia']);
    const history = book.getWorksheet('Histórico 2026');
    expect(history.getRow(1).getCell(1).value).toBe('Código da reposição');
    expect(history.getRow(1).font?.bold || history.getCell('A1').font?.bold).toBe(true);
    const codes = [2, 3, 4].map(row => history.getRow(row).getCell(1).value);
    expect(codes).toEqual(['REP-1', 'REP-2', 'REP-3']);
    const rep2 = history.getRow(3);
    expect(rep2.getCell(3).value).toBe('Janeiro/2026'); // 01/02 02:30 UTC = 31/01 23:30 em Brasília
    expect(rep2.getCell(5).value).toBe('31/01/2026 23:30');
    expect(rep2.getCell(9).value).toBe('Cliente <Teste> & Filhos');
    expect(rep2.getCell(11).value).toBe('PAINEL SINTÉTICO 1');
    expect(rep2.getCell(14).value).toBe('Lascou na borda');
    expect(rep2.getCell(16).value).toBe('Alta');
    expect(history.getRow(4).getCell(3).value).toBe('Dezembro/2026');
    const summary = book.getWorksheet('Resumo por mês');
    expect(summary.getRow(2).values.slice(1)).toEqual(['Janeiro/2026', 1, 1, 2]);
    expect(summary.getRow(13).values.slice(1)).toEqual(['Dezembro/2026', 1, 0, 1]);
    expect(summary.getRow(14).values.slice(1)).toEqual(['Total 2026', 2, 1, 3]);
    expect(book.getWorksheet('Sobre esta cópia').getRow(4).getCell(2).value).toMatch(/Ano encerrado/);
  });

  it('gera zip válido também sem compressão e nomeia o arquivo pelo ano', async () => {
    const stored = await zipFiles([{ name: 'a.txt', data: 'olá' }, { name: 'b/c.xml', data: '<x/>' }], { deflateRaw: async () => null });
    const files = unzipSync(stored);
    expect(strFromU8(files['a.txt'])).toBe('olá');
    expect(strFromU8(files['b/c.xml'])).toBe('<x/>');
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xCBF43926);
    expect(replacementHistoryFileName(2026)).toBe('Reposicoes-historico-2026.xlsx');
    expect(plantDateTime('2026-03-01T02:59:00Z')).toBe('28/02/2026 23:59');
  });
});

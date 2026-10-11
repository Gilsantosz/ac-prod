import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { importedGoalDate, readGoalSpreadsheet } from './goalSpreadsheetImport';

const file = (name, bytes) => ({
  name,
  size: bytes.byteLength,
  arrayBuffer: async () =>
    bytes instanceof ArrayBuffer ? bytes : Uint8Array.from(bytes).buffer,
});
describe('importação de metas em português', () => {
  it('preserva acentos, turno, unidade e data ISO de CSV UTF-8 sem BOM', async () => {
    const bytes = new TextEncoder().encode(
      'Célula,Turno,Unidade,Data,Meta\nFuração,1º Turno,peças,2026-10-11,300\n',
    );
    const { rows } = await readGoalSpreadsheet(file('metas.csv', bytes));
    expect(rows).toEqual([
      {
        Célula: 'Furação',
        Turno: '1º Turno',
        Unidade: 'peças',
        Data: '2026-10-11',
        Meta: '300',
      },
    ]);
  });
  it('aceita CSV legado Windows-1252 sem corromper a célula', async () => {
    const text =
      'Célula,Turno,Unidade,Data\nFuração,1º Turno,peças,11/10/2026\n';
    const bytes = Uint8Array.from([...text].map((c) => c.charCodeAt(0)));
    const { rows } = await readGoalSpreadsheet(file('metas.csv', bytes));
    expect(rows[0].Célula).toBe('Furação');
    expect(importedGoalDate(rows[0].Data, '2026-10-01')).toBe('2026-10-11');
  });
  it('interpreta a data numérica de uma planilha XLSX sem mudar a vigência', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet([{ Célula: 'Corte', Data: 46306, Meta: 300 }]),
      'Metas',
    );
    const { rows } = await readGoalSpreadsheet(
      file(
        'metas.xlsx',
        XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }),
      ),
    );
    expect(importedGoalDate(rows[0].Data, '2026-10-01')).toBe('2026-10-11');
  });
  it('preserva a época 1904 do Excel e usa a seleção somente quando a data está vazia', () => {
    expect(importedGoalDate(44844, '2026-10-01', { date1904: true })).toBe(
      '2026-10-11',
    );
    expect(importedGoalDate('', '2026-10-11')).toBe('2026-10-11');
  });
  it('rejeita datas impossíveis antes de gravar metas', () => {
    expect(() => importedGoalDate('31/02/2026', '2026-10-11')).toThrow(
      'Data inválida',
    );
    expect(() => importedGoalDate('46306', '2026-10-11')).toThrow(
      'Informe a data',
    );
  });
});

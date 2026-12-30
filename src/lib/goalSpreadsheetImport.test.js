import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { goalSheetTemplate, goalsFromSheet, importedGoalDate, readGoalSpreadsheet } from './goalSpreadsheetImport';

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

describe('conferência da planilha de metas, linha a linha', () => {
  const cells = [{ name: 'Corte' }, { name: 'Bordo' }, { name: 'Furação ' }, { name: 'Usinagem CNC' }], base = { cells, date: '2026-12-28', shift: '1º Turno' };
  const check = (...rows) => goalsFromSheet(rows, base);
  it('lê milhar, turno curto e nome sem acento, e grava com o nome do cadastro', () => {
    const { goals, problems } = check({ Célula: 'corte', Turno: 1, Meta: '1.650', Capacidade: '2.000' }, { Célula: 'FURACAO', Turno: '2', Meta: 1200 }, { Célula: 'Usinagem', Turno: 'T1', Meta: '1.400,5' });
    expect(problems).toEqual([]);
    expect(goals.map((g) => [g.cell_name, g.shift, g.metric_unit, g.target, g.capacity, g.date])).toEqual([
      ['Corte', '1º Turno', 'sheets', 1650, 2000, '2026-12-28'], ['Furação ', '2º Turno', 'pieces', 1200, 0, '2026-12-28'], ['Usinagem CNC', '1º Turno', 'pieces', 1400.5, 0, '2026-12-28']]);
  });
  it('aceita volumes na planilha e assume volumes quando a linha de Capas Fechadas não diz a unidade', () => {
    const { goals, problems } = goalsFromSheet([{ Célula: 'capas fechadas', Turno: 1, Meta: 25 }, { Célula: 'Capas Fechadas', Turno: 2, Meta: 30, Unidade: 'Volumes' }, { Célula: 'Capas Fechadas', Turno: 3, Meta: 8, Unidade: 'capas' }], { ...base, cells: [{ name: 'Capas Fechadas' }] });
    expect(problems).toEqual([]);
    expect(goals.map((g) => [g.shift, g.metric_unit, g.target])).toEqual([['1º Turno', 'volumes', 25], ['2º Turno', 'volumes', 30], ['3º Turno', 'covers', 8]]);
  });
  it('diz a linha e o motivo, sem gravar meta zero nem inventar célula ou turno', () => {
    const { goals, problems } = check({ Célula: 'Cortte', Meta: 900 }, { Célula: 'Bordo', Meta: '' }, { Célula: 'Bordo', Turno: '4º Turno', Meta: 10 }, { Célula: 'Bordo', Meta: 'mil' }, { Célula: 'Bordo', Meta: 10, Data: '31/02/2026' }, { Célula: 'Bordo', Meta: 10, Unidade: 'caixas' }, { Meta: 10 });
    expect(goals).toEqual([]);
    expect(problems.map((p) => p.line)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(problems.map((p) => p.text).join(' | ')).toMatch(/"Cortte" não existe neste setor\. Você quis dizer Corte\?.*meta de Bordo está em branco.*turno "4º Turno" não existe.*"mil" não é um número.*Data inválida.*unidade "caixas" não existe.*Falta o nome/);
  });
  it('linha repetida igual conta uma vez; com outra meta, avisa', () => {
    expect(check({ Célula: 'Bordo', Meta: 10 }, { Célula: 'bordo', Meta: 10 })).toMatchObject({ goals: [{ target: 10 }], problems: [] });
    expect(check({ Célula: 'Bordo', Meta: 10 }, { Célula: 'bordo', Meta: 12 }).problems).toEqual([{ line: 3, text: 'Repete a linha 2 (Bordo, 1º Turno) com outra meta. Deixe só uma.' }]);
  });
  it('o modelo volta pela mesma leitura e só pede as metas', async () => {
    const { rows } = await readGoalSpreadsheet(file('modelo.csv', new TextEncoder().encode(goalSheetTemplate(base))));
    expect(rows).toHaveLength(8);
    expect(goalsFromSheet(rows.map((row) => ({ ...row, Meta: '1.000' })), base)).toMatchObject({ problems: [], goals: Array(8).fill({ target: 1000 }) });
  });
});

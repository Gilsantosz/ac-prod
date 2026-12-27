import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  buildOperatorImportPlan, importRequestId, mapHeader, parseClock, parseCorporateId, parseShift, readOperatorWorkbook, rowsFromSheet, shiftDefaults,
} from './operatorImport';

const cells = [{ id: 'c1', name: 'Embalagem' }, { id: 'c2', name: 'Usinagem CNC' }];
const machines = [{ id: 'm1', name: 'Seccionadora 1', cell_id: 'c2' }];
const operators = [{ id: 'o1', name: 'Pessoa Antiga', login_name: 'pembalagem', corporate_id: '900001' }];
const candidates = [
  { id: 'e1', name: 'Pessoa Antiga', corporate_id: '900001', operator_id: 'o1', revision: 1 },
  { id: 'e2', name: 'Bruno Exemplo', corporate_id: '900003', operator_id: null, revision: 4 },
];
const templates = [{ code: 'T1', starts: '06:00:00', ends: '14:45:00', active: true }];
const context = { cells, machines, operators, candidates, employers: [{ id: 'emp', name: 'Empresa Modelo' }], personnelAvailable: true, shiftTemplates: templates };

describe('leitura da planilha', () => {
  it('reconhece o cabeçalho com outros nomes e acentos, mesmo abaixo de um título', () => {
    expect(mapHeader(['NOME COMPLETO', 'Matrícula', 'Setor', 'Turno', 'Hora entrada', 'Hora saída', 'E-mail'])).toEqual({ name: 0, corporate_id: 1, cell: 2, shift: 3, start: 4, end: 5, contact_email: 6 });
    const parsed = rowsFromSheet([['Equipe de dezembro'], [], ['Nome', 'Matricula', 'Celula', 'Turno'], ['Ana Teste', 900002, 'Embalagem', 'T1'], ['', '', '', ''], ['Bruno Exemplo', '900003', 'Usinagem CNC', '2']]);
    expect(parsed.headerLine).toBe(3);
    expect(parsed.rows).toEqual([
      { line: 4, name: 'Ana Teste', corporate_id: 900002, cell: 'Embalagem', shift: 'T1' },
      { line: 6, name: 'Bruno Exemplo', corporate_id: '900003', cell: 'Usinagem CNC', shift: '2' },
    ]);
    expect(rowsFromSheet([['Pessoa', 'Código']]).error).toMatch(/Nome.*Matrícula/);
  });

  it('lê um arquivo Excel de verdade', async () => {
    const sheet = XLSX.utils.aoa_to_sheet([['Nome', 'Matrícula', 'Célula', 'Turno', 'Entrada'], ['Ana Teste', 900002, 'Embalagem', '1º Turno', 0.25]]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Equipe');
    const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
    const file = { arrayBuffer: async () => bytes };
    const parsed = await readOperatorWorkbook(file, { loadSpreadsheet: async () => XLSX });
    expect(parsed.sheet).toBe('Equipe');
    expect(parsed.rows[0]).toMatchObject({ line: 2, name: 'Ana Teste', corporate_id: 900002, cell: 'Embalagem', shift: '1º Turno' });
    expect(parseClock(parsed.rows[0].start)).toBe('06:00');
  });

  it.each([['Google Planilhas (UTF-8 sem marca)', (text) => new TextEncoder().encode(text)], ['Excel em português (Windows-1252)', (text) => Uint8Array.from([...text].map((c) => c.charCodeAt(0)))]])('lê o CSV do %s com acentos e zero à esquerda', async (_, encode) => {
    const bytes = encode('Nome;Matrícula;Célula;Turno;Entrada\nJoão Conceição;00123;Furação;1;06:00\n');
    const parsed = await readOperatorWorkbook({ name: 'equipe.CSV', arrayBuffer: async () => bytes }, { loadSpreadsheet: async () => XLSX });
    expect(parsed.error).toBeUndefined();
    expect(parsed.rows).toEqual([{ line: 2, name: 'João Conceição', corporate_id: '00123', cell: 'Furação', shift: '1', start: '06:00' }]);
  });

  it('entende turno, horário e matrícula escritos de vários jeitos', () => {
    expect(['1º Turno', '1° turno', 'T2', '2', 'Turno 3', 'segundo', '2o turno'].map(parseShift)).toEqual(['1º Turno', '1º Turno', '2º Turno', '2º Turno', '3º Turno', '2º Turno', '2º Turno']);
    expect(parseShift('comercial')).toBeNull();
    expect(['06:00', '6h', '6:30', '14:45:00', '22h30', 0.5, '25:00', 'manhã'].map(parseClock)).toEqual(['06:00', '06:00', '06:30', '14:45', '22:30', '12:00', null, null]);
    expect([900101, '900101', '900.101', '00123', 'A123', ''].map(parseCorporateId)).toEqual(['900101', '900101', '900101', '00123', null, null]);
    expect(shiftDefaults('1º Turno', templates)).toEqual({ start: '06:00', end: '14:45', source: 'capacidade' });
    expect(shiftDefaults('2º Turno', templates)).toEqual({ start: '14:15', end: '23:00', source: 'padrao' });
    expect(shiftDefaults('3º Turno', templates)).toEqual({ start: '21:45', end: '06:30', source: 'padrao' });
  });
});

describe('buildOperatorImportPlan', () => {
  const rows = [
    { line: 2, name: 'Ana Teste', corporate_id: 900002, cell: 'embalagem', shift: 'T1', job_title: 'Auxiliar', replacement: 'Sim' },
    { line: 3, name: 'Bruno Exemplo', corporate_id: '900003', cell: 'Usinagem CNC', machine: 'seccionadora 1', shift: '2', start: '14:15', end: '23:00' },
    { line: 4, name: 'Pessoa Antiga', corporate_id: '900001', cell: 'Embalagem', shift: '1' },
    { line: 5, name: 'Ana Repetida', corporate_id: '900002', cell: 'Embalagem', shift: '1' },
    { line: 6, name: 'Carla Modelo', corporate_id: 'abc', cell: 'Pintura X', machine: 'Robô', shift: 'noite', contact_email: 'carla@' },
    { line: 7, name: 'Diego Fictício', corporate_id: '900004', cell: 'Almoxarifado', shift: '1º Turno' },
    { line: 8, name: 'Ana Outra', corporate_id: '900005', cell: 'Embalagem', shift: '1º Turno', end: '14:45' },
  ];

  it('separa prontos, já cadastrados, repetidos e linhas para corrigir', () => {
    const plan = buildOperatorImportPlan(rows, context);
    expect(plan.items.map((item) => [item.line, item.status])).toEqual([[2, 'ready'], [3, 'link'], [4, 'exists'], [5, 'duplicate'], [6, 'error'], [7, 'ready'], [8, 'ready']]);
    expect(plan.counts).toEqual({ ready: 3, link: 1, exists: 1, duplicate: 1, error: 1 });
    expect(plan.toCreate).toBe(4);
    expect(plan.items[4].problems).toEqual([
      'Matrícula "abc" precisa ter só números.',
      'Máquina informada sem célula cadastrada.',
      'Turno "noite" não reconhecido (use 1º, 2º ou 3º Turno).',
      'E-mail "carla@" inválido.',
    ]);
    expect(plan.items[4].notes[0]).toMatch(/Pintura X.*entra como área/);
  });

  it('monta o mesmo cadastro do "Novo Operador"', () => {
    const plan = buildOperatorImportPlan(rows, context);
    expect(plan.items[0].payload).toEqual({
      employee_id: null, employee_revision: null, corporate_id: '900002', employer_id: 'emp', job_title: 'Auxiliar', contact_phone: '', contact_email: '', area_name: '',
      name: 'Ana Teste', login_name: 'aembalagem', registration: '900002', shift: '1º Turno', shift_start_time: '06:00:00', shift_end_time: '14:45:00',
      primary_cell_id: 'c1', primary_machine_id: null, cell_ids: ['c1'], machine_ids: [], replacement_enabled: true, active: true,
    });
    expect(plan.items[0].notes).toEqual(['Horário do 1º Turno configurado na Capacidade: 06:00–14:45.']);
    // Liga ao colaborador que já está em Pessoas, com a máquina da célula.
    expect(plan.items[1].payload).toMatchObject({ employee_id: 'e2', employee_revision: 4, primary_cell_id: 'c2', primary_machine_id: 'm1', machine_ids: ['m1'], login_name: 'bseccionadora1', shift_start_time: '14:15:00', shift_end_time: '23:00:00' });
    // Área administrativa e login sem repetir ("aembalagem" já foi usado na linha 2).
    expect(plan.items[5].payload).toMatchObject({ area_name: 'Almoxarifado', primary_cell_id: null, cell_ids: [], login_name: 'dalmoxarifado' });
    expect(plan.items[6].payload.login_name).toBe('aembalagem2');
  });

  it('sem o cadastro de pessoas, célula desconhecida é erro e não manda dados de pessoas', () => {
    const plan = buildOperatorImportPlan([rows[5], rows[0]], { ...context, personnelAvailable: false });
    expect(plan.items[0].problems).toEqual(['Célula "Almoxarifado" não encontrada.']);
    expect(plan.items[1].payload).not.toHaveProperty('employee_id');
    expect(plan.items[1].payload).not.toHaveProperty('corporate_id');
  });

  it('pede a empresa quando há mais de uma', () => {
    const plan = buildOperatorImportPlan([rows[0], { ...rows[6], employer: 'Empresa B' }], { ...context, employers: [{ id: 'a', name: 'Empresa A' }, { id: 'b', name: 'Empresa B' }] });
    expect(plan.items[0].problems).toEqual(['Informe a empresa (há mais de uma cadastrada).']);
    expect(plan.items[1].payload.employer_id).toBe('b');
  });

  it('gera o mesmo identificador para a mesma matrícula no setor', async () => {
    const id = await importRequestId('setor', '900002');
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await importRequestId('setor', '900002')).toBe(id);
    expect(await importRequestId('setor', '900003')).not.toBe(id);
  });
});

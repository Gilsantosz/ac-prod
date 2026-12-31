import { newDailyReport } from '@/lib/manualDailyReport';
import { describe, it, expect, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { manualReportMachineCandidates, machineForReportRow, linkReportMachines, openDailyReport, reportUnitForMachine, withRegisteredMachines } from './manualReportMachines';
import { REPORT_FIELDS, buildManualReportText } from '@/lib/manualDailyReport';
import { machineDayGoal } from './machineGoals';

const cells = [{ id: 'bordo', name: 'Bordo' }, { id: 'corte', name: 'Corte' }, { id: 'usi', name: 'Usinagem CNC' }, { id: 'emb', name: 'Embalagem' }];
describe('máquinas do relatório manual no cadastro', () => {
  it('propõe as máquinas na célula correspondente, sem Embalagem nem duplicar as existentes', () => {
    const list = manualReportMachineCandidates(cells, [{ id: 'm1', name: 'homag  1', cell_name: 'Bordo ' }]);
    expect(list.find((item) => item.name === 'Homag 1')).toMatchObject({ cell_name: 'Bordo', metric_unit: 'metros', existing: { id: 'm1' } });
    expect(list.find((item) => item.name === 'Biesse 1')).toMatchObject({ cell_name: 'Corte', metric_unit: 'chapas', existing: null });
    expect(list.find((item) => item.name === 'Rover A')).toMatchObject({ cell_name: 'Usinagem CNC', metric_unit: 'peças' });
    expect(list.some((item) => item.cell_name === 'Embalagem' || /Sobra/.test(item.name))).toBe(false);
    expect(manualReportMachineCandidates([{ id: 'x', name: 'Outra', active: true }], [])).toEqual([]);
    // Setor sem nenhuma dessas máquinas (CS): a lista fixa do LSM não é oferecida.
    expect(manualReportMachineCandidates([{ id: 'c', name: 'Corte ‹CS›' }, { id: 'd', name: 'Coladeira' }], [{ id: 's', name: 'Seccionadora 01', cell_name: 'Corte ‹CS›' }])).toEqual([]);
  });

  it('liga linha e máquina pelo nome na mesma célula e preserva vínculo existente', () => {
    const machines = [{ id: 'a', name: 'Nanxing', cell_name: 'Bordo' }, { id: 'b', name: 'Nanxing', cell_name: 'Usinagem CNC' }, { id: 'c', name: 'Velha', cell_name: 'Bordo', active: false }];
    expect(machineForReportRow({ label: 'Nanxing', kind: 'production' }, machines, 'Usinagem CNC').id).toBe('b');
    expect(machineForReportRow({ label: 'Velha', kind: 'production' }, machines, 'Bordo')).toBeNull();
    expect(machineForReportRow({ label: 'Sobra', kind: 'detail' }, machines, 'Bordo')).toBeNull();
    const report = { rows: [{ key: '1', label: 'Nanxing', kind: 'production', cell_id: 'bordo' }, { key: '2', label: 'Nanxing', kind: 'production', cell_id: 'usi', machine_id: 'manual' }, { key: '3', label: 'X', kind: 'production', cell_id: '' }] };
    const linked = linkReportMachines(report, cells, machines);
    expect(linked.rows.map((row) => row.machine_id)).toEqual(['a', 'manual', undefined]);
    expect(linkReportMachines(linked, cells, machines)).toBe(linked);
  });

  it('soma meta e capacidades dos turnos vigentes da máquina na unidade da linha', () => {
    const goals = [
      { machine_id: 'a', shift: '1º Turno', date: '2026-10-01', metric_unit: 'meters', target: 900, capacity: 1000, nominal_capacity: 1200 },
      { machine_id: 'a', shift: '1º Turno', date: '2026-10-20', metric_unit: 'meters', target: 950, capacity: 1050, nominal_capacity: 1200 },
      { machine_id: 'a', shift: '2º Turno', date: '2026-10-01', metric_unit: 'meters', target: 800, capacity: null, nominal_capacity: 1100 },
      { machine_id: 'a', shift: '3º Turno', date: '2026-10-25', metric_unit: 'meters', target: 500 },
    ];
    expect(machineDayGoal(goals, 'a', 'meters', '2026-10-21')).toEqual({ target: 1750, capacity: null, nominal_capacity: 2300, shifts: 2 });
    expect(machineDayGoal(goals, 'a', 'pieces', '2026-10-21')).toBeNull();
    expect(machineDayGoal(goals, 'b', 'meters', '2026-10-21')).toBeNull();
  });
});

import { withNotesOccurrence } from './manualReportOccurrence';
describe('observações do relatório como ocorrência', () => {
  it('sugere a célula Embalagem uma vez e mantém o mesmo ID nas edições', () => {
    const first = withNotesOccurrence({ notes: '' }, 'Texto', cells);
    expect(first.notesOccurrence).toEqual({ id: expect.any(String), cell: 'Embalagem' });
    const again = withNotesOccurrence(first, 'Texto alterado', cells);
    expect(again.notesOccurrence).toBe(first.notesOccurrence);
    expect(withNotesOccurrence({ notes: '' }, '   ', cells).notesOccurrence).toBeUndefined();
  });
});

describe('máquinas cadastradas entram sozinhas no relatório novo', () => {
  const cells = [{ id: 'bordo', name: 'Bordo', active: true }, { id: 'emb', name: 'Embalagem', active: true }, { id: 'fur', name: 'Furação ', active: true }, { id: 'old', name: 'Corte', active: false }];
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const machines = [
    { id: id(1), name: 'Homag 1', cell_name: 'Bordo', metric_unit: 'metros', active: true },
    { id: id(2), name: 'Coladeira Nova', cell_name: 'bordo', metric_unit: 'peças', active: true },
    { id: id(3), name: 'Furadeira 2', cell_name: 'Furação', metric_unit: 'peças', active: true },
    { id: id(4), name: 'Seladora', cell_name: 'Embalagem', metric_unit: 'peças', active: true },
    { id: id(5), name: 'Parada', cell_name: 'Bordo', metric_unit: 'metros', active: false },
    { id: id(6), name: 'Serra', cell_name: 'Corte', metric_unit: 'chapas', active: true },
  ];

  it('usa a unidade da célula em código, mesmo com o cadastro em português ou divergente', () => {
    expect(reportUnitForMachine({ metric_unit: 'metros' }, 'Bordo')).toBe('meters');
    expect(reportUnitForMachine({ metric_unit: 'peças' }, 'Bordo')).toBe('meters');
    expect(reportUnitForMachine({ metric_unit: 'peças' }, 'Furação')).toBe('pieces');
    expect(reportUnitForMachine({ metric_unit: 'capas' }, 'Embalagem')).toBe('covers');
    expect(reportUnitForMachine({ metric_unit: 'volumes' }, 'Embalagem')).toBe('volumes');
    expect(reportUnitForMachine(null, 'Capas Fechadas ')).toBe('volumes');
    expect(reportUnitForMachine({ metric_unit: 'peças' }, 'Capas Fechadas')).toBe('pieces');
    expect(reportUnitForMachine({ metric_unit: 'metros' }, 'Capas Fechadas')).toBe('volumes');
    expect(reportUnitForMachine(null, 'Corte')).toBe('sheets');
  });

  it('acrescenta só a máquina ativa que ainda não tem linha, junto das irmãs, e não mexe no que aponta por total', () => {
    const report = newDailyReport('2026-12-23', cells);
    const next = withRegisteredMachines(report, cells, machines);
    const added = next.rows.filter(row => row.key.startsWith('custom-'));
    expect(added.map(row => [row.label, row.section, row.unit, row.cell_id, row.machine_id])).toEqual([
      ['Coladeira Nova', 'Coladeira', 'meters', 'bordo', id(2)],
      ['Furadeira 2', 'Furação ', 'pieces', 'fur', id(3)],
    ]);
    // Formato de chave que o banco aceita para linha fora do catálogo.
    for (const row of added) expect(row.key).toMatch(/^custom-[0-9a-f-]{36}$/);
    const sections = next.rows.map(row => row.section);
    expect(sections.indexOf('Coladeira') + sections.filter(item => item === 'Coladeira').length - 1).toBe(next.rows.findIndex(row => row.label === 'Coladeira Nova'));
    expect(next.rows.some(row => row.label === 'Seladora' || row.label === 'Parada' || row.label === 'Serra')).toBe(false);
    expect(report.rows.some(row => row.key.startsWith('custom-'))).toBe(false);
    // Repetir não duplica.
    expect(withRegisteredMachines(next, cells, machines)).toBe(next);
  });
});

describe('setor sem a lista fixa do LSM', () => {
  const cells = [{ id: 'col', name: 'Coladeira' }, { id: 'cut', name: 'Corte ‹CS›' }, { id: 'emb', name: 'Embalagem ‹CS›' }];
  const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const machines = [
    ...Array.from({ length: 13 }, (_, i) => ({ id: uuid(i + 1), name: `Coladeira ${String(i + 1).padStart(2, '0')}`, cell_name: 'Coladeira', metric_unit: 'metros' })),
    ...Array.from({ length: 15 }, (_, i) => ({ id: uuid(i + 21), name: `Seccionadora ${String(i + 1).padStart(2, '0')}`, cell_name: 'Corte ‹CS›', metric_unit: 'chapas' })),
    { id: uuid(50), name: 'Embalagem de Capas', cell_name: 'Embalagem ‹CS›', metric_unit: 'volumes' },
  ];
  const data = { report: null, fixed_rows: false, cells, machines, supervisor_defaults: { '1º Turno': 'Responsável do Turno' }, leaves: [] };

  it('abre com as máquinas do próprio setor, na ordem do fluxo, e nenhuma do LSM', () => {
    const report = openDailyReport('2026-12-30', data);
    expect(report.rows).toHaveLength(29);
    expect([...new Set(report.rows.map(row => row.section))]).toEqual(['Corte', 'Coladeira', 'Embalagem']);
    expect(report.rows[0]).toMatchObject({ label: 'Seccionadora 01', unit: 'sheets', cell_id: 'cut', machine_id: uuid(21) });
    expect(report.rows.at(-1)).toMatchObject({ label: 'Embalagem de Capas', unit: 'volumes', section: 'Embalagem' });
    expect(report.rows.every(row => /^custom-[0-9a-f-]{36}$/.test(row.key))).toBe(true);
    expect(report.rows.some(row => REPORT_FIELDS.some(field => field.key === row.key || field.label === row.label))).toBe(false);
    expect(report.supervisors['1º Turno']).toBe('Responsável do Turno');
  });

  it('célula sem máquina recebe uma linha única; setor sem célula abre vazio', () => {
    const only = openDailyReport('2026-12-30', { ...data, machines: machines.slice(0, 13) });
    expect(only.rows.filter(row => row.cell_id === 'cut')).toEqual([expect.objectContaining({ label: 'Corte', section: 'Corte', unit: 'sheets', machine_id: null })]);
    expect(openDailyReport('2026-12-30', { ...data, cells: [], machines: [] }).rows).toEqual([]);
  });

  it('o LSM, e o servidor que ainda não informa a regra, continuam com as linhas fixas', () => {
    for (const fixed_rows of [true, undefined]) {
      const report = openDailyReport('2026-12-30', { report: null, fixed_rows, cells: [{ id: 'bordo', name: 'Bordo' }], machines: [], leaves: [] });
      expect(report.rows).toHaveLength(REPORT_FIELDS.length);
    }
  });

  it('a mensagem sai com os nomes que a pessoa conhece', () => {
    const report = openDailyReport('2026-12-30', data);
    report.rows[0].values = { '1º Turno': '42' };
    report.absences = [{ id: 'a', name: 'Pessoa de Teste', cell_name: 'Embalagem ‹CS›', shift: '1º Turno', type: 'falta', reason: 'Sem justificativa' }];
    const text = buildManualReportText(report, { sectorName: 'CS', layout: 'cells', cells });
    expect(text).toContain('Corte');
    expect(text).toContain('Embalagem');
    expect(text).not.toContain('‹');
  });
});

describe('relatório salvo espelha o cadastro de agora', () => {
  const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const cells = [{ id: 'bordo', name: 'Bordo' }, { id: 'atr', name: 'ATR' }, { id: 'emb', name: 'Embalagem' }, { id: 'fur', name: 'Furação' }];
  const homag = { id: uuid(1), name: 'Homag 1', cell_name: 'Bordo', metric_unit: 'metros' };
  const open = (report, machines) => openDailyReport('2026-12-30', { report, cells, machines, fixed_rows: true, leaves: [] });
  const saved = machines => open(newDailyReport('2026-12-30', cells), machines);
  const row = (report, label) => report.rows.find(item => item.label === label);

  it('posições do ATR são ligadas à célula e à máquina, sem virar linha repetida nem somar na produção', () => {
    const old = newDailyReport('2026-12-30', cells);
    for (const item of old.rows) if (item.section === 'ATR') item.cell_id = ''; // Como os relatórios antigos foram salvos.
    const report = open(old, [homag, { id: uuid(9), name: 'sec.  matic', cell_name: 'ATR', metric_unit: 'peças' }]);
    expect(row(report, 'Sec. Matic')).toMatchObject({ cell_id: 'atr', machine_id: uuid(9), kind: 'detail' });
    expect(report.rows.filter(item => item.section === 'ATR')).toHaveLength(old.rows.filter(item => item.section === 'ATR').length);
    const missing = manualReportMachineCandidates(cells, [homag]).filter(item => item.cell_name === 'ATR').map(item => item.name);
    expect(missing).toEqual(['Sec. Matic', 'Coladeira SCM', 'Furadeira BHX']);
  });

  it('entra a máquina cadastrada depois e muda o nome da renomeada; a que tem produção fica como foi salva', () => {
    const before = saved([homag, { id: uuid(2), name: 'Furadeira 2', cell_name: 'Furação' }, { id: uuid(3), name: 'Furadeira 3', cell_name: 'Furação' }]);
    row(before, 'Furadeira 3').values = { '1º Turno': '15' }; row(before, 'Furadeira 3').total = '15';
    const after = open(before, [homag, { id: uuid(2), name: 'Furadeira 2B', cell_name: 'Furação' }, { id: uuid(3), name: 'Furadeira 3X', cell_name: 'Furação' }, { id: uuid(4), name: 'Furadeira 1', cell_name: 'Furação' }]);
    expect(after.rows.filter(item => item.section === 'Furação').map(item => item.label)).toEqual(['Furadeira 1', 'Furadeira 2B', 'Furadeira 3']);
    expect([...new Set(after.rows.map(item => item.section))]).toEqual([...new Set(before.rows.map(item => item.section))]);
    expect(open(after, [homag, { id: uuid(2), name: 'Furadeira 2B', cell_name: 'Furação' }, { id: uuid(3), name: 'Furadeira 3X', cell_name: 'Furação' }, { id: uuid(4), name: 'Furadeira 1', cell_name: 'Furação' }])).toEqual(after);
  });

  it('a desativada sai se estava sem lançamento e fica se já tinha produção', () => {
    const before = saved([homag, { id: uuid(2), name: 'Furadeira 2', cell_name: 'Furação' }, { id: uuid(3), name: 'Furadeira 3', cell_name: 'Furação' }]);
    row(before, 'Furadeira 3').values = { '1º Turno': '15' };
    const after = open(before, []);
    expect(row(after, 'Furadeira 2')).toBeUndefined();
    expect(row(after, 'Furadeira 3')).toMatchObject({ machine_id: uuid(3), values: { '1º Turno': '15' } });
    expect(row(after, 'Homag 1').machine_id).toBeNull(); // Linha fixa fica, só perde o vínculo.
  });

  it('máquina que a pessoa tirou deste relatório não volta sozinha', () => {
    const machines = [homag, { id: uuid(2), name: 'Furadeira 2', cell_name: 'Furação' }];
    const before = saved(machines);
    expect(row(open({ ...before, rows: before.rows.filter(item => item.label !== 'Furadeira 2') }, machines), 'Furadeira 2')).toBeDefined();
    expect(row(open({ ...before, hiddenMachines: [uuid(2)], rows: before.rows.filter(item => item.label !== 'Furadeira 2') }, machines), 'Furadeira 2')).toBeUndefined();
  });

  it('"Peças embaladas" usa a única máquina da Embalagem; com duas, ou se a pessoa escolheu nenhuma, não adivinha', () => {
    const projepack = { id: uuid(5), name: 'Projepack', cell_name: 'Embalagem', metric_unit: 'peças' };
    expect(row(saved([projepack]), 'Peças embaladas').machine_id).toBe(uuid(5));
    expect(row(saved([projepack, { ...projepack, id: uuid(6), name: 'Outra' }]), 'Peças embaladas').machine_id).toBeFalsy();
    const chosen = newDailyReport('2026-12-30', cells); row(chosen, 'Peças embaladas').machine_choice = 'none';
    expect(row(open(chosen, [projepack]), 'Peças embaladas').machine_id).toBeFalsy();
  });

  it('máquina ou posto digitado em relatório salvo vai para a lista a registrar, em qualquer setor, e some depois de cadastrado', () => {
    const typed = [{ cell_name: 'Furação', name: 'Furadeira 7', unit: 'pieces' }, { cell_name: 'Furação', name: 'furadeira  7', unit: 'pieces' }, { cell_name: 'Célula de outro setor', name: 'X', unit: 'pieces' }];
    expect(manualReportMachineCandidates(cells, [], typed)).toEqual([expect.objectContaining({ name: 'Furadeira 7', cell_name: 'Furação', metric_unit: 'peças', existing: null })]);
    expect(manualReportMachineCandidates(cells, [{ id: 'f7', name: 'Furadeira 7', cell_name: 'Furação' }], typed)[0].existing).toMatchObject({ id: 'f7' });
    // Depois de cadastrada, a linha digitada passa a usar o cadastro.
    const report = saved([homag]); report.rows.push({ key: 'custom-' + uuid(77), label: 'Furadeira 7', section: 'Furação', unit: 'pieces', kind: 'production', cell_id: 'fur', machine_id: null, values: { '1º Turno': '9' }, total: '9' });
    const after = open(report, [homag, { id: uuid(7), name: 'Furadeira 7', cell_name: 'Furação' }]);
    expect(after.rows.filter(item => item.label === 'Furadeira 7')).toEqual([expect.objectContaining({ machine_id: uuid(7), values: { '1º Turno': '9' } })]);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const scope = vi.hoisted(() => ({ current: { id: 'cs', name: 'CS' } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => scope.current }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { cellNameWithSector, plainCellName, plainCellRows, plainCellTexts } from '@/lib/cellNames';
import { friendlyErrorMessage } from '@/lib/friendlyErrors';
import { createReportDefinition } from '@/lib/reports/reportDefinition';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';
import { stageCodeForCell, stageRankForCell } from '@/lib/shiftCenter';
import { reportCellKey } from '@/lib/manualReportPeople';
import { getProductionUnitForCell } from '@/lib/productionUnitRules';

const CUT = 'Corte ‹CS›';
beforeEach(() => { scope.current = { id: 'cs', name: 'CS' }; });

describe('nome de célula igual em dois setores', () => {
  it('tira a marca de um nome, de um texto e de tabelas, sem copiar o que não muda', () => {
    expect(plainCellName(CUT)).toBe('Corte');
    expect(plainCellName('Meta de Corte ‹CS› e Embalagem ‹CS›: 10')).toBe('Meta de Corte e Embalagem: 10');
    expect(cellNameWithSector(CUT)).toBe('Corte (CS)');
    expect(plainCellName(null)).toBeNull();
    const rows = [{ cell: CUT, produced: 3 }, { cell: 'Bordo', produced: 1 }];
    const plain = plainCellRows(rows);
    expect(plain).toEqual([{ cell: 'Corte', produced: 3 }, { cell: 'Bordo', produced: 1 }]);
    expect(plain[1]).toBe(rows[1]);
    const lsm = [{ cell: 'Corte' }];
    expect(plainCellRows(lsm)).toBe(lsm);
    expect(plainCellTexts(lsm)).toBe(lsm);
    const date = new Date();
    expect(plainCellTexts({ a: [CUT], date }).date).toBe(date);
  });

  it('mostra só o nome dentro do setor e o setor entre parênteses na visão geral', () => {
    const view = render(<h2 title={CUT}>{CUT}</h2>);
    expect(screen.getByRole('heading', { name: 'Corte' })).toHaveAttribute('title', 'Corte');
    scope.current = null;
    view.rerender(<h2>{CUT}</h2>);
    expect(screen.getByRole('heading', { name: 'Corte (CS)' })).toBeInTheDocument();
  });

  it('limpa o texto no meio de outros elementos e mantém o valor gravado na lista de opções', () => {
    render(<div><p data-testid="t">Célula {CUT} · <b>{CUT}</b></p>
      <select aria-label="Célula" defaultValue={CUT}><option>{CUT}</option><option value="x">{CUT} 2</option></select>
      <input aria-label="Nome guardado" defaultValue={CUT} /></div>);
    expect(screen.getByTestId('t')).toHaveTextContent('Célula Corte · Corte');
    expect(screen.getByLabelText('Célula')).toHaveValue(CUT);
    expect(screen.getAllByRole('option').map((item) => item.textContent)).toEqual(['Corte', 'Corte 2']);
    expect(screen.getByLabelText('Nome guardado')).toHaveValue(CUT);
  });

  it('reconhece etapa, unidade e ordem do fluxo como as da célula de mesmo nome', () => {
    expect(getCanonicalCellKey(CUT)).toBe(getCanonicalCellKey('Corte'));
    expect(stageCodeForCell(CUT)).toBe('cut');
    expect(stageCodeForCell('Coladeira')).toBe('edge');
    expect(stageRankForCell('Embalagem ‹CS›')).toBe(stageRankForCell('Embalagem'));
    expect(stageRankForCell('Coladeira')).toBe(stageRankForCell('Bordo'));
    expect(reportCellKey('Embalagem ‹CS›')).toBe('embalagem');
    expect([CUT, 'Coladeira'].map((cell) => getProductionUnitForCell(cell))).toEqual(['sheets', 'meters']);
  });

  it('não leva a marca para avisos nem para PDF, Excel e CSV', () => {
    expect(friendlyErrorMessage(new Error('"Serra" já está cadastrada em Corte ‹CS›.'))).toBe('"Serra" já está cadastrada em Corte.');
    const report = createReportDefinition({ id: 'r', title: 'Produção', period: { from: '2026-12-30', to: '2026-12-30' },
      filters: { Células: CUT }, tables: [{ id: 't', title: 'Células', columns: [{ key: 'cell', label: 'Célula', type: 'text' }], rows: [{ cell: CUT }] }] });
    expect(JSON.stringify(report)).not.toContain('‹');
    expect(report.tables[0].rows[0].cell).toBe('Corte');
  });
});

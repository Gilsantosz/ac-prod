import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ build: vi.fn(), menu: null }));
vi.mock('@/lib/peopleCapacityReport', () => ({ createPeopleCapacityReport: mocks.build }));
vi.mock('@/components/reports/ExportReportMenu', () => ({
  default: props => {
    mocks.menu = props;
    return <button disabled={props.disabled}>Exportar capacidade</button>;
  },
}));
import PeopleCapacityExport from './PeopleCapacityExport';

const makeData = () => ({
  sector_id: 'sector-one', revision: 1,
  workspace_scope: { id: 'sector-one', accountId: 'actor', generation: 1 },
  permissions: { view_capacity: true },
  capacity: { rows: Array.from({ length: 1000 }, (_, i) => ({ id: `row-${i}`, available_hours: 8 })) },
});
const makeFilters = () => ({ from: '2026-10-01', to: '2026-10-31', cells: ['cut'], shifts: ['1º Turno'] });
const workspace = data => ({ data, user: { id: 'actor', name: 'Responsável' }, isFetching: false });

beforeEach(() => {
  mocks.menu = null;
  mocks.build.mockReset().mockReturnValue({ id: 'capacity-report' });
});

describe('capacity report preparation is explicit', () => {
  it('does not prepare report rows during initial render or ordinary page updates', () => {
    const data = makeData();
    const page = render(<PeopleCapacityExport workspace={workspace(data)} filters={makeFilters()} />);
    expect(screen.getByRole('button', { name: 'Exportar capacidade' })).toBeEnabled();
    expect(mocks.build).not.toHaveBeenCalled();
    expect(mocks.menu.report).toBeFalsy();
    expect(mocks.menu.getReport).toEqual(expect.any(Function));
    page.rerender(<PeopleCapacityExport workspace={workspace(data)} filters={makeFilters()} />);
    page.rerender(<PeopleCapacityExport workspace={workspace({ ...data })} filters={makeFilters()} />);
    expect(mocks.build).not.toHaveBeenCalled();
  });

  it('prepares the validated report only after an explicit export request', async () => {
    const data = makeData();
    const before = structuredClone(data);
    render(<PeopleCapacityExport workspace={workspace(data)} filters={makeFilters()} className="capacity-export" />);
    await expect(Promise.resolve().then(() => mocks.menu.getReport('pdf'))).resolves.toEqual({ id: 'capacity-report' });
    expect(mocks.build).toHaveBeenCalledExactlyOnceWith(data, expect.objectContaining({
      from: '2026-10-01', to: '2026-10-31', cells: ['cut'], shifts: ['1º Turno'], generatedBy: 'Responsável',
    }));
    expect(mocks.menu.formats).toEqual(['pdf', 'xlsx', 'csv']);
    expect(mocks.menu.className).toBe('capacity-export');
    expect(data).toEqual(before);
  });

  it('uses the current snapshot, filters and author rather than a previous render', async () => {
    const first = makeData();
    const page = render(<PeopleCapacityExport workspace={workspace(first)} filters={makeFilters()} />);
    const second = { ...makeData(), revision: 2 };
    const filters = { ...makeFilters(), from: '2026-11-01', to: '2026-11-30', cells: ['edge'] };
    page.rerender(<PeopleCapacityExport workspace={{ ...workspace(second), user: { id: 'other-actor', name: 'Outro responsável' } }} filters={filters} />);
    expect(mocks.build).not.toHaveBeenCalled();
    await mocks.menu.getReport('xlsx');
    expect(mocks.build).toHaveBeenCalledExactlyOnceWith(second, expect.objectContaining({
      from: '2026-11-01', to: '2026-11-30', cells: ['edge'], generatedBy: 'Outro responsável',
    }));
  });

  it.each([
    undefined,
    { permissions: { view_capacity: false }, capacity: { rows: [] } },
    { permissions: { view_capacity: true } },
  ])('does not expose a report factory without permission and a confirmed projection: %j', data => {
    render(<PeopleCapacityExport workspace={workspace(data)} filters={makeFilters()} />);
    expect(screen.getByRole('button', { name: 'Exportar capacidade' })).toBeDisabled();
    expect(mocks.menu.getReport).toBeFalsy();
    expect(mocks.build).not.toHaveBeenCalled();
  });

  it('keeps export disabled while the authoritative snapshot is refreshing', () => {
    render(<PeopleCapacityExport workspace={{ ...workspace(makeData()), isFetching: true }} filters={makeFilters()} />);
    expect(screen.getByRole('button', { name: 'Exportar capacidade' })).toBeDisabled();
    expect(mocks.build).not.toHaveBeenCalled();
  });

  it('propagates late scope validation failures to the export menu', async () => {
    const error = new Error('O setor ou a identidade mudou. Atualize a consulta antes de exportar.');
    mocks.build.mockImplementation(() => { throw error; });
    render(<PeopleCapacityExport workspace={workspace(makeData())} filters={makeFilters()} />);
    expect(mocks.build).not.toHaveBeenCalled();
    await expect(Promise.resolve().then(() => mocks.menu.getReport('csv'))).rejects.toBe(error);
  });
});

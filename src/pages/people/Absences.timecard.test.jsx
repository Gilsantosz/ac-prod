import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Absences from './Absences';
import TimecardPanel from '@/components/people/timecard/TimecardPanel';
import { FULL_DAY, timecardPageItems } from '@/test/fixtures/timecardPage';

const state = vi.hoisted(() => ({ reads: 0 }));
vi.mock('@/hooks/usePeopleWorkspace', () => ({ usePeopleWorkspace: () => ({ data: { sector_id: 'LSM', from: '2026-12-01', to: '2026-12-31', config: { pilot_enabled: true }, permissions: { manage_hr_records: true }, employees: [], employments: [], allocations: [], schedules: [], absences: [] }, refetch: vi.fn(), user: { id: 'manager', role: 'admin', full_name: 'Gestora' } }) }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'LSM', name: 'LSM', generation: 1, cells: [] }) }));
vi.mock('@/components/people/peopleLazy', () => ({
  LazyPeopleRecordEditor: () => null,
  LazyTimecardPanel: (props) => <TimecardPanel {...props} />,
}));
vi.mock('@/lib/timecard/timecardPdfReader', () => ({
  readTimecardFiles: async (files, { onProgress }) => {
    state.reads += 1;
    const { parseTimecardPage, mergeTimecards } = await import('@/lib/timecard/timecardParser');
    onProgress?.({ done: 0, total: files.length, current: 'ponto/maria.pdf' });
    const totals = (balance, credit, debit) => [['Horas Trabalhadas', '100:00'], ['Hora Noturna', '010:00'], ['Adicional Noturno', '010:00'], ['Hora Reduzida', '001:00'], ['Horas Abonadas', '000:00'], ['Horas Falta', '000:00'],
      ['Horas Atraso', '000:00'], ['Extras 50%', '000:00'], ['Extras 60%', '000:00'], ['Extras 80%', '000:00'], ['Extras 100%', '000:00'], ['Falta Atest 1/2 Per. Manhã', '000:00'],
      ['Falta Atest 1/2 Per. Tarde', '000:00'], ['Horas Crédito no Mês', credit], ['Horas Débito no Mês', debit], ['Saldo Atual Banco Horas', balance]];
    const maria = parseTimecardPage(timecardPageItems({ rows: [
      { dt: '15', weekday: 'DOM', code: '9997', marks: 'Feriado' },
      { dt: '16', weekday: 'SEG', code: '0241', marks: '16:15 19:42 20:13 22:30', values: { worked: '05:14', night: '00:30', bank_debit: '01:46' } },
    ], totals: totals('005:58-', '000:00', '001:46') }), { pageNumber: 1 });
    const joao = parseTimecardPage(timecardPageItems({ code: '900002', name: 'JOAO TESTE SOUZA', rows: [
      { dt: '15', weekday: 'DOM', code: '9997', marks: 'Feriado' },
      { dt: '16', weekday: 'SEG', code: '0241', marks: 'Debito Banco Horas', values: { bank_debit: '07:30' } },
      { dt: '17', weekday: 'TER', code: '0241', marks: '14:30 19:41 20:07 22:30', values: { ...FULL_DAY, bank_credit: '00:20' } },
    ], totals: totals('017:30', '000:20', '007:30') }), { pageNumber: 1 });
    return {
      cards: mergeTimecards([{ ...maria, source: 'ponto/maria.pdf' }, { ...joao, source: 'ponto/joao.pdf' }]).cards,
      duplicates: [],
      files: [{ name: 'ponto/maria.pdf', status: 'ok', pages: 1, cards: 1 }, { name: 'ponto/joao.pdf', status: 'ok', pages: 1, cards: 1 }, { name: 'ponto/notas.txt', status: 'skipped', message: 'Não é PDF' }],
    };
  },
}));

const mount = (path = '/ausencias?from=2026-12-01&to=2026-12-31') => render(<MemoryRouter initialEntries={[path]}><Absences /></MemoryRouter>);
const pdf = name => new File(['%PDF-1.4'], name, { type: 'application/pdf' });

beforeEach(() => { state.reads = 0; window.sessionStorage.clear(); });

describe('Ausências: cartão de ponto', () => {
  it('oferece a pasta no cabeçalho e mostra a área de carga na aba do cartão de ponto', async () => {
    mount();
    expect(screen.getByRole('button', { name: 'Carregar pasta do ponto' })).toBeEnabled();
    const folder = document.querySelector('input[webkitdirectory]');
    expect(folder).toHaveAttribute('accept', '.pdf,application/pdf');
    await userEvent.click(screen.getByRole('tab', { name: 'Cartão de ponto' }));
    expect(screen.getByRole('tab', { name: 'Cartão de ponto' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: 'Carregue a pasta com o ponto dos colaboradores' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Colaborador da ausência')).not.toBeInTheDocument();
  });

  it('lê a pasta, separa banco negativo e positivo, lista as ocorrências e abre o cartão', async () => {
    const user = userEvent.setup();
    mount();
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('maria.pdf'), pdf('joao.pdf')] } });
    const negativeCard = (await screen.findByText('Banco negativo · cobrar', { selector: '.people-kpi-label' })).closest('.people-kpi');
    expect(state.reads).toBe(1);
    expect(screen.getByRole('tab', { name: /Cartão de ponto/ })).toHaveAttribute('aria-selected', 'true');
    expect(negativeCard.querySelector('strong')).toHaveTextContent('1');
    expect(negativeCard).toHaveTextContent('−5:58 h no total');
    expect(screen.getByText('Banco positivo', { selector: '.people-kpi-label' }).closest('.people-kpi')).toHaveTextContent('+17:30 h de crédito');
    expect(screen.getByText('Ausências de dia inteiro', { selector: '.people-kpi-label' }).closest('.people-kpi').querySelector('strong')).toHaveTextContent('1');
    expect(screen.getByText('1 arquivo(s) não lido(s)')).toBeInTheDocument();

    const bank = screen.getByRole('heading', { name: 'Banco de horas' }).closest('section');
    const rows = within(bank).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Maria Exemplo da Silva');
    expect(rows[0]).toHaveTextContent('−5:58');
    expect(rows[0]).toHaveTextContent('Negativo · cobrar');
    expect(rows[1]).toHaveTextContent('Joao Teste Souza');
    expect(rows[1]).toHaveTextContent('+17:30');
    await user.click(within(bank).getByRole('button', { name: /Negativo/ }));
    expect(within(bank).getAllByRole('row')).toHaveLength(2);

    const occurrences = screen.getByRole('heading', { name: 'Ausências, atrasos e descontos' }).closest('section');
    // A tabela tem a versão de mesa e a de celular no DOM; basta a primeira.
    expect(within(occurrences).getAllByText('Falta compensada no banco', { selector: '.timecard-type' })[0]).toBeInTheDocument();
    expect(within(occurrences).getAllByText('Atraso', { selector: '.timecard-type' })[0]).toBeInTheDocument();
    expect(within(occurrences).getAllByText('Entrada às 16:15 (previsto 14:30)')[0]).toBeInTheDocument();

    await user.click(within(bank).getAllByRole('button', { name: 'Maria Exemplo da Silva' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Maria Exemplo da Silva' });
    expect(dialog).toHaveTextContent('Saldo anterior');
    expect(dialog).toHaveTextContent('−4:12');
    expect(dialog).toHaveTextContent('16:15 19:42 20:13 22:30');
  });

  it('mantém a análise ao voltar para a página e limpa quando pedido', async () => {
    const user = userEvent.setup();
    const first = mount('/ausencias?vista=ponto');
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('maria.pdf')] } });
    await screen.findByText('Banco negativo · cobrar', { selector: '.people-kpi-label' });
    expect(Object.keys(window.sessionStorage)).toEqual(['leoflow.timecard.v1:manager:LSM']);
    first.unmount();
    mount('/ausencias?vista=ponto');
    expect(await screen.findByText('Banco negativo · cobrar', { selector: '.people-kpi-label' })).toBeInTheDocument();
    expect(state.reads).toBe(1);
    await user.click(screen.getByRole('button', { name: 'Limpar' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Carregue a pasta com o ponto dos colaboradores' })).toBeInTheDocument());
    expect(window.sessionStorage.length).toBe(0);
  });
});

import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Absences from './Absences';
import TimecardPanel from '@/components/people/timecard/TimecardPanel';
import { FULL_DAY, timecardPageItems } from '@/test/fixtures/timecardPage';

const state = vi.hoisted(() => ({ reads: 0, commands: [], refetches: 0, data: null, bankOnly: false, mismatch: false, editor: null }));
vi.mock('@/hooks/usePeopleWorkspace', () => ({ usePeopleWorkspace: () => ({ data: state.data, refetch: () => { state.refetches += 1; }, scope: { id: 'LSM', generation: 1 }, user: { id: 'manager', role: 'admin', full_name: 'Gestora' } }) }));
vi.mock('@/lib/peopleWorkspaceService', () => ({
  executePeopleCommand: async (request) => {
    state.commands.push(request);
    if (request.payload.type === 'falta') throw Object.assign(new Error('Já existe ausência confirmada nesse horário.'), { code: 'HR_DUPLICATE_ABSENCE' });
    return { record: { id: `hr-${state.commands.length}` } };
  },
}));
// Banco simulado das cargas salvas: a nova vira a atual e a anterior vai para o histórico.
const store = vi.hoisted(() => ({ imports: [], updates: [] }));
vi.mock('@/lib/timecard/timecardStore', async (importOriginal) => ({
  replacementLoss: (await importOriginal()).replacementLoss,
  TIMECARD_KIND_LABELS: { cartao: 'Cartão de ponto', banco: 'Banco de horas', misto: 'Cartão e banco de horas' },
  saveTimecardImport: async (result) => {
    store.imports.forEach(row => { if (row.status === 'current') Object.assign(row, { status: 'archived', archived_at: '2026-12-17T13:00:00.000Z' }); });
    const id = `imp-${store.imports.length + 1}`;
    const kind = result.cards.every(card => card.kind === 'bank') ? 'banco' : 'cartao';
    store.imports.unshift({ id, kind, status: 'current', employees: result.cards.length, period_from: result.cards[0].period.from, period_to: result.cards[0].period.to,
      created_at: '2026-12-17T12:00:00.000Z', created_by_name: 'Gestora', payload: { cards: result.cards, files: result.files, duplicates: result.duplicates, loadedAt: result.loadedAt }, state: {} });
    return { id };
  },
  fetchTimeBank: async () => store.bank || { import: null, links: {}, cards: [], launches: [] },
  fetchTimecardImports: async (id) => {
    const selected = id ? store.imports.find(row => row.id === id) : store.imports.find(row => row.status === 'current');
    return { imports: store.imports.map(({ payload, state, ...row }) => row), selected: selected || null };
  },
  updateTimecardState: async (id, patch) => {
    const row = store.imports.find(item => item.id === id);
    row.state = { ...row.state, ...patch };
    store.updates.push(patch);
    return { id, state: row.state };
  },
  resultFromImport: (selected) => (selected ? { cards: selected.payload.cards, files: selected.payload.files || [], duplicates: selected.payload.duplicates || [], loadedAt: selected.payload.loadedAt,
    launched: selected.state.launched || {}, links: selected.state.links || {}, settings: selected.state.settings || {}, importId: selected.id, status: selected.status,
    archivedAt: selected.archived_at || null, savedAt: selected.created_at, stored: true } : null),
}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', async (importOriginal) => ({ ...(await importOriginal()), getWorkspaceContext: () => ({ id: 'LSM', name: 'LSM', generation: 1, cells: [] }) }));
vi.mock('@/components/people/peopleLazy', () => ({
  LazyPeopleRecordEditor: ({ workspace: _workspace, onClose: _onClose, ...props }) => { state.editor = props; return null; },
  LazyTimecardPanel: (props) => <TimecardPanel {...props} />,
}));
vi.mock('@/lib/timecard/timecardPdfReader', () => ({
  readTimecardFiles: async (files, { onProgress }) => {
    state.reads += 1;
    const { parseTimecardPage, mergeTimecards } = await import('@/lib/timecard/timecardParser');
    if (state.bankOnly) {
      const bank = (code, name, balance) => ({ kind: 'bank', source: 'banco.pdf', pageNumber: 1, period: { from: null, to: '2026-12-15' }, employee: { code, name, role: '', location: '', team: '', category: '' },
        schedules: {}, days: [], totals: { bank_balance: balance, bank_previous: null, bank_credit: null, bank_debit: null }, layout: { fromHeader: true } });
      return { cards: mergeTimecards([bank('900101', 'ANA EXEMPLO', -930), bank('900102', 'BRUNO TESTE', 270)]).cards, duplicates: [], files: [{ name: 'banco.pdf', status: 'ok', pages: 1, cards: 2, bank: 2 }] };
    }
    onProgress?.({ done: 0, total: files.length, current: 'ponto/maria.pdf' });
    const totals = (balance, credit, debit) => [['Horas Trabalhadas', '100:00'], ['Hora Noturna', '010:00'], ['Adicional Noturno', '010:00'], ['Hora Reduzida', '001:00'], ['Horas Abonadas', '000:00'], ['Horas Falta', '000:00'],
      ['Horas Atraso', '000:00'], ['Extras 50%', '000:00'], ['Extras 60%', '000:00'], ['Extras 80%', '000:00'], ['Extras 100%', '000:00'], ['Falta Atest 1/2 Per. Manhã', '000:00'],
      ['Falta Atest 1/2 Per. Tarde', '000:00'], ['Horas Crédito no Mês', credit], ['Horas Débito no Mês', debit], ['Saldo Atual Banco Horas', balance]];
    const maria = parseTimecardPage(timecardPageItems({ rows: [
      { dt: '15', weekday: 'DOM', code: '9997', marks: 'Feriado' },
      { dt: '16', weekday: 'SEG', code: '0241', marks: '16:15 19:42 20:13 22:30', values: { worked: '05:14', night: '00:30', bank_debit: '01:46' } },
    ], totals: totals('005:58-', '000:00', state.mismatch ? '002:46' : '001:46') }), { pageNumber: 1 });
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

beforeEach(() => {
  Object.assign(state, { reads: 0, commands: [], refetches: 0, bankOnly: false, mismatch: false, editor: null });
  Object.assign(store, { imports: [], updates: [], bank: null });
  state.data = { sector_id: 'LSM', from: '2026-12-01', to: '2026-12-31', config: { pilot_enabled: true }, permissions: { manage_hr_records: true },
    employees: [{ id: 'maria', name: 'Maria Exemplo da Silva', corporate_id: '0900001', active: true }, { id: 'joao', name: 'João Souza', corporate_id: null, active: true }],
    employments: [{ id: 'job-maria', employee_id: 'maria', status: 'active', admission_date: '2025-01-01' }, { id: 'job-joao', employee_id: 'joao', status: 'active', admission_date: '2025-01-01' }],
    allocations: [], schedules: [], absences: [] };
  window.sessionStorage.clear();
});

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
    expect(negativeCard).toHaveTextContent('−5:58 h · −0,8 dia(s)');
    expect(screen.getByText('Banco positivo', { selector: '.people-kpi-label' }).closest('.people-kpi')).toHaveTextContent('+17:30 h · +2,3 dia(s)');
    expect(screen.getByText('Ausências de dia inteiro', { selector: '.people-kpi-label' }).closest('.people-kpi').querySelector('strong')).toHaveTextContent('1');
    expect(screen.getByText('1 arquivo(s) não lido(s) ou para conferir')).toBeInTheDocument();
    expect(screen.queryByText(/com aviso de leitura/)).not.toBeInTheDocument();

    const bank = screen.getByRole('heading', { name: 'Banco de horas' }).closest('section');
    const rows = within(bank).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Maria Exemplo da Silva');
    expect(rows[0]).toHaveTextContent('−5:58');
    expect(rows[0]).toHaveTextContent('Negativo · cobrar');
    // Sem jornada no cadastro, o saldo vira dias pelo horário do cartão (14:30 às 22:30 com 30 min de pausa = 7:30).
    expect(rows[0]).toHaveTextContent('−0,8 dia(s) · 7:30 h/dia, horário do cartão');
    expect(rows[1]).toHaveTextContent('+2 dias e 2:30 h');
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

  it('mostra na tela principal quem tem aviso de leitura e abre o cartão pelo aviso', async () => {
    const user = userEvent.setup();
    state.mismatch = true;
    mount();
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('ponto.pdf')] } });
    const warnings = (await screen.findByText(/^1 cartão\(ões\) com aviso de leitura/)).closest('details');
    expect(warnings).toHaveAttribute('open');
    expect(warnings).toHaveTextContent('Maria Exemplo da Silva · A soma dos débitos do banco nos dias não bate com o total do rodapé.');
    await user.click(within(warnings).getByRole('button', { name: 'Maria Exemplo da Silva' }));
    expect(await screen.findByRole('dialog', { name: 'Maria Exemplo da Silva' })).toBeInTheDocument();
  });

  it('salva a carga no sistema, reabre ao voltar e guarda a anterior no histórico com filtro', async () => {
    const user = userEvent.setup();
    const first = mount('/ausencias?vista=ponto');
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('maria.pdf')] } });
    await screen.findByText('Banco negativo · cobrar', { selector: '.people-kpi-label' });
    expect(store.imports.map(row => [row.kind, row.status])).toEqual([['cartao', 'current']]);
    expect(window.sessionStorage.length).toBe(0);
    expect(screen.getByText(/salvo no sistema em/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Limpar' })).not.toBeInTheDocument();
    first.unmount();

    mount('/ausencias?vista=ponto');
    expect(await screen.findByText('Banco negativo · cobrar', { selector: '.people-kpi-label' })).toBeInTheDocument();
    expect(state.reads).toBe(1);

    // Carga nova: vira a atual e a anterior vai para o histórico.
    state.bankOnly = true;
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('banco.pdf')] } });
    let confirm = await screen.findByRole('alertdialog', { name: 'Substituir a carga atual do setor?' });
    expect(confirm).toHaveTextContent('2 colaborador(es) da carga atual não estão na nova: Maria Exemplo da Silva, Joao Teste Souza.');
    expect(confirm).toHaveTextContent('A nova é só de banco de horas');
    expect(store.imports).toHaveLength(1);
    // Sem confirmar, nada muda.
    await user.click(within(confirm).getByRole('button', { name: 'Manter a carga atual' }));
    expect(await screen.findByText(/A carga nova não foi salva/)).toBeInTheDocument();
    expect(store.imports.map(row => [row.kind, row.status])).toEqual([['cartao', 'current']]);
    expect(screen.getByRole('heading', { name: 'Cartão de ponto · 15/11/2026 a 15/12/2026' })).toBeInTheDocument();
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('banco.pdf')] } });
    confirm = await screen.findByRole('alertdialog', { name: 'Substituir a carga atual do setor?' });
    await user.click(within(confirm).getByRole('button', { name: 'Substituir' }));
    expect(await screen.findByRole('heading', { name: 'Banco de horas · até 15/12/2026' })).toBeInTheDocument();
    expect(screen.queryByText(/A carga nova não foi salva/)).not.toBeInTheDocument();
    expect(store.imports.map(row => [row.kind, row.status])).toEqual([['banco', 'current'], ['cartao', 'archived']]);
    const loads = screen.getByLabelText('Carga salva para consultar');
    expect(within(loads).getAllByRole('option').map(option => option.textContent)).toEqual([
      expect.stringMatching(/^Atual · Banco de horas · até 15\/12\/2026 · 2 pessoa\(s\)/),
      expect.stringMatching(/^Histórico · Cartão de ponto · 15\/11\/2026 a 15\/12\/2026 · 2 pessoa\(s\).* por Gestora$/),
    ]);
    await user.selectOptions(screen.getByLabelText('Tipo de carga'), 'cartao');
    expect(within(loads).getAllByRole('option')).toHaveLength(2);
    await user.selectOptions(loads, 'imp-1');
    expect(await screen.findByText('Consulta do histórico.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Cartão de ponto · 15/11/2026 a 15/12/2026' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lançar em Ausências' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Voltar para a carga atual' }));
    expect(await screen.findByRole('heading', { name: 'Banco de horas · até 15/12/2026' })).toBeInTheDocument();
  });

  it('os cards levam direto à informação que mostram, já filtrada', async () => {
    const user = userEvent.setup();
    mount('/ausencias?vista=ponto');
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('ponto.pdf')] } });
    const negative = (await screen.findByText('Banco negativo · cobrar', { selector: '.people-kpi-label' })).closest('button');
    // O único span filho direto do card é o ícone: as regras antigas do módulo pintam esse span como ícone.
    for (const card of document.querySelectorAll('.timecard-kpi')) expect([...card.children].filter(child => child.tagName === 'SPAN').map(child => child.className)).toEqual(['people-absence-kpi-icon']);
    await user.click(negative);
    expect(negative).toHaveAttribute('aria-pressed', 'true');
    const bank = screen.getByRole('heading', { name: 'Banco de horas' }).closest('section');
    expect(within(bank).getByRole('button', { name: /^Negativo/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(bank).getAllByRole('row').slice(1).map(row => row.textContent)).toEqual([expect.stringContaining('Maria Exemplo da Silva')]);

    await user.click(screen.getByText('Ausências de dia inteiro', { selector: '.people-kpi-label' }).closest('button'));
    const occurrences = screen.getByRole('heading', { name: 'Ausências, atrasos e descontos' }).closest('section');
    expect(within(occurrences).getByRole('button', { name: /^Dia inteiro/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(occurrences).getAllByRole('row').slice(1).map(row => row.textContent)).toEqual([expect.stringContaining('Falta compensada no banco')]);

    await user.click(screen.getByText('Horas extras', { selector: '.people-kpi-label' }).closest('button'));
    expect(within(bank).getByRole('button', { name: /^Com horas extras/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(bank).getByText('Nenhum colaborador com esse saldo.')).toBeInTheDocument();

    await user.click(screen.getByText('Colaboradores', { selector: '.people-kpi-label' }).closest('button'));
    expect(within(bank).getAllByRole('row')).toHaveLength(3);
  });

  it('compara os lançamentos com a folha assim que ela é carregada', async () => {
    const user = userEvent.setup();
    state.data.absences = [
      { id: 'a1', employee_id: 'maria', employment_id: 'job-maria', type: 'falta', status: 'confirmed', source: 'declared', starts_at: '2026-11-16T03:00:00Z', ends_at: '2026-11-17T03:00:00Z' },
      { id: 'a2', employee_id: 'joao', employment_id: 'job-joao', type: 'falta', status: 'confirmed', source: 'declared', starts_at: '2026-11-16T03:00:00Z', ends_at: '2026-11-17T03:00:00Z' },
      { id: 'm1', source: 'manual_daily_report', employee_id: null, employment_id: null, reported_name: 'Rita Sem Folha', type: 'falta', status: 'confirmed', started_on: '2026-11-17', ended_on: null, sector_id: 'LSM', shift: '2º Turno', source_report_date: '2026-11-17', cell_name: 'Embalagem' }];
    mount();
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('ponto.pdf')] } });
    const panel = (await screen.findByRole('heading', { name: 'Lançamentos × folha de ponto' }, { timeout: 4000 })).closest('section');
    expect(within(panel).getByText(/1 confere · 1 para conferir/)).toBeInTheDocument();
    const [row] = within(panel).getAllByRole('row').slice(1);
    expect(row).toHaveTextContent('Maria Exemplo da Silva');
    expect(row).toHaveTextContent('Lançado como falta; na folha é atraso');
    await user.click(within(row).getByRole('button', { name: 'Corrigir' }));
    expect(state.editor).toMatchObject({ entity: 'absence', record: { id: 'a1' }, cardSuggestion: { type: 'falta_parcial', label: 'Atraso', starts_at: '2026-11-16T14:30', ends_at: '2026-11-16T16:15' } });
    await user.click(within(panel).getByRole('button', { name: /^Sem folha/ }));
    expect(within(panel).getAllByRole('row').slice(1).map(item => item.textContent)).toEqual([expect.stringContaining('Rita Sem Folha')]);
    expect(within(panel).getAllByRole('link', { name: 'Abrir relatório' })[0]).toHaveAttribute('href', expect.stringContaining('/resumo-diario?date=2026-11-17'));
  });

  it('lança com o nome da folha quem não tem cadastro', async () => {
    const user = userEvent.setup();
    state.data.employees = state.data.employees.filter(row => row.id !== 'joao');
    mount();
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('ponto.pdf')] } });
    await user.click(await screen.findByRole('button', { name: 'Lançar em Ausências' }));
    const dialog = await screen.findByRole('dialog', { name: 'Lançar em Ausências registradas' });
    expect(within(dialog).getByRole('button', { name: 'Lançar 1 ausência(s) de 1 colaborador(es)' })).toBeEnabled();
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Joao Teste Souza/ }), 'Lançar com o nome da folha (sem cadastro)');
    await user.click(within(dialog).getByRole('button', { name: 'Lançar 2 ausência(s) de 2 colaborador(es)' }));
    await within(dialog).findByText(/ausência\(s\) lançada\(s\)/);
    expect(state.commands.find(request => request.operation === 'save_anyone').payload).toMatchObject({ person: { name: 'JOAO TESTE SOUZA', corporate_id: '900002' }, absence: { type: 'falta', source: 'cartao_ponto' } });
  });

  it('lança as faltas e atrasos em Ausências registradas, sem duplicar o que já existe', async () => {
    const user = userEvent.setup();
    mount();
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('ponto.pdf')] } });
    await user.click(await screen.findByRole('button', { name: 'Lançar em Ausências' }));
    const dialog = await screen.findByRole('dialog', { name: 'Lançar em Ausências registradas' });
    expect(within(dialog).getByText('João Souza')).toBeInTheDocument();
    expect(within(dialog).getByText(/nome parecido · confira/)).toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: /Atrasos/ })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /Saídas antecipadas/ })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Lançar 2 ausência(s) de 2 colaborador(es)' }));
    expect(await within(dialog).findByText('1 ausência(s) lançada(s)')).toBeInTheDocument();
    expect(within(dialog).getByText(/1 já estava\(m\) em Ausências/)).toBeInTheDocument();
    const late = state.commands.find(request => request.payload.type === 'falta_parcial');
    expect(late).toMatchObject({ entity: 'absence', operation: 'save', sectorId: 'LSM', generation: 1,
      payload: { employment_id: 'job-maria', type: 'falta_parcial', starts_at: '2026-11-16T17:30:00.000Z', ends_at: '2026-11-16T19:15:00.000Z', status: 'confirmed', source: 'cartao_ponto', time_bank_minutes: 105 } });
    expect(late.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(state.commands.find(request => request.payload.type === 'falta').payload).toMatchObject({ employment_id: 'job-joao', starts_at: '2026-11-16T17:30:00.000Z', ends_at: '2026-11-17T01:30:00.000Z' });
    // A base do filtro da página e a do período da folha, que o comparativo usa.
    expect(state.refetches).toBe(2);
    expect(store.updates.at(-1).launched).toEqual(expect.objectContaining({}));
    expect(Object.keys(store.updates.at(-1).launched)).toHaveLength(2);
    await user.click(within(dialog).getByRole('button', { name: 'Ver em Ausências registradas' }));
    expect(screen.getByRole('tab', { name: 'Ausências registradas' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: /Cartão de ponto/ }));
    expect((await screen.findAllByText('Em Ausências')).length).toBeGreaterThanOrEqual(2);
    await user.click(screen.getByRole('button', { name: 'Lançar em Ausências' }));
    expect(within(await screen.findByRole('dialog', { name: 'Lançar em Ausências registradas' })).getByRole('button', { name: 'Nada para lançar' })).toBeDisabled();
  });

  it('mostra na tabela o que foi abatido depois da folha e o saldo que resta', async () => {
    store.bank = { import: { id: 'imp-1', loaded_on: '2026-12-17' }, links: {}, launches: [{ id: 'x', employee_id: 'maria', type: 'falta', day: '2026-12-22', minutes: 480 }],
      cards: [{ id: '900001|2026-11-15|2026-12-15', code: '900001', name: 'MARIA EXEMPLO DA SILVA', balance: -358, as_of: '2026-12-15' }] };
    mount();
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('ponto.pdf')] } });
    const bank = (await screen.findByRole('heading', { name: 'Banco de horas' })).closest('section');
    store.bank.cards[0].id = store.imports[0].payload.cards[0].id;
    expect(await within(bank).findByRole('columnheader', { name: 'Disponível agora' })).toBeInTheDocument();
    const [maria, joao] = within(bank).getAllByRole('row').slice(1);
    expect(maria).toHaveTextContent('−5:58');
    expect(maria).toHaveTextContent('−13:58−8:00 em 1 ausência');
    expect(joao).toHaveTextContent('+17:30+17:30');
    expect(joao).not.toHaveTextContent('ausência');
  });

  it('esconde o lançamento para quem não pode registrar ausências', async () => {
    state.data.permissions = { manage_hr_records: false, manage_schedules: false };
    mount('/ausencias?vista=ponto');
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('ponto.pdf')] } });
    await screen.findByText('Banco negativo · cobrar', { selector: '.people-kpi-label' });
    expect(screen.queryByRole('button', { name: 'Lançar em Ausências' })).not.toBeInTheDocument();
  });

  it('reconhece o PDF só de banco de horas e mostra os saldos sem ausências nem lançamento', async () => {
    state.bankOnly = true;
    mount('/ausencias?vista=ponto');
    fireEvent.change(document.querySelector('input[webkitdirectory]'), { target: { files: [pdf('banco.pdf')] } });
    expect(await screen.findByRole('heading', { name: 'Banco de horas · até 15/12/2026' })).toBeInTheDocument();
    expect(screen.getByText('Saldo geral do banco', { selector: '.people-kpi-label' }).closest('.people-kpi')).toHaveTextContent('−11:00');
    expect(screen.queryByText('Ausências de dia inteiro', { selector: '.people-kpi-label' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ausências, atrasos e descontos' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lançar em Ausências' })).not.toBeInTheDocument();
    const rows = within(screen.getByRole('heading', { name: 'Banco de horas' }).closest('section')).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Ana Exemplo');
    expect(rows[0]).toHaveTextContent('−15:30');
    expect(rows[0]).toHaveTextContent('—');
  });
});

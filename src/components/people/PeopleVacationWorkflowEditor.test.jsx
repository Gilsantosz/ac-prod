import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addCivilDays } from '@/lib/peopleCapacityDomain';
import PeopleVacationWorkflowEditor from './PeopleVacationWorkflowEditor';
import { vacationApprovalReadiness, simulateVacationTeam } from './peopleVacationPlanning';

vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'lsm', name: 'LSM' }) }));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const start = addCivilDays(today, 40), end = addCivilDays(start, 13);
const form = () => ({ employment_id: 'job', period_id: 'period', start_date: start, end_date: end, notice_date: today, payment_date: '', abono_days: 0, consent_split: true });
const data = () => ({
  permissions: { manage_hr_records: true, approve_vacations: true },
  config: { rules_homologated: true, calendar_homologated: true, balances_homologated: true, official_approvals_enabled: true },
  employees: [{ id: 'person', name: 'Pessoa sintética', corporate_id: 'RH-TESTE' }],
  employers: [{ id: 'employer', name: 'Empregador sintético', validated: true, timezone: 'America/Sao_Paulo' }],
  employments: [{ id: 'job', employee_id: 'person', employer_id: 'employer', calendar_id: 'calendar', admission_date: addCivilDays(today, -1000), regime: 'CLT', status: 'active', validation_status: 'validated', rules_version: 'synthetic-v1', collective_agreement: 'Instrumento sintético conferido' }],
  vacation_periods: [{ id: 'period', employment_id: 'job', acquisition_start: addCivilDays(today, -730), acquisition_end: addCivilDays(today, -366), concession_end: addCivilDays(today, 365), entitlement_days: 30, available_days: 30, reserved_days: 0, validation_status: 'validated', rules_version: 'synthetic-v1' }],
  calendars: [{ id: 'calendar', revision: 1, timezone: 'America/Sao_Paulo', validation_status: 'validated', days: Array.from({ length: 150 }, (_, n) => ({ date: addCivilDays(today, n), is_workday: true, holiday: false, weekly_rest: false, compensatory_rest: false })) }],
  vacations: [],
});
let command, close, saved;
beforeEach(() => { command = vi.fn(); close = vi.fn(); saved = vi.fn(); });
const mount = (props = {}) => render(<MemoryRouter><PeopleVacationWorkflowEditor workspace={{ data: data(), command }} preset={form()} onClose={close} onSaved={saved} filters={{ from: today, to: addCivilDays(today, 120) }} {...props} /></MemoryRouter>);

describe('vacation planning, separate confirmation and revisioned editing', () => {
  it('approves an emergency date without RH references or acquisition completion', async () => {
    const incomplete = data();
    incomplete.config = {};
    incomplete.calendars = [];
    incomplete.employers = [];
    incomplete.vacation_periods[0].acquisition_end = addCivilDays(today, 100);
    incomplete.vacation_periods[0].validation_status = 'pending';
    incomplete.vacation_periods[0].available_days = 0;
    command.mockResolvedValueOnce({ record: { id: 'plan', revision: 2, status: 'requested', ...form() } })
      .mockResolvedValueOnce({ record: { id: 'plan', revision: 3, status: 'approved', approval_kind: 'emergency' } });
    mount({ workspace: { data: incomplete, command }, record: { id: 'plan', revision: 1, status: 'draft', ...form() }, prepare: true });
    expect(screen.getByRole('region', { name: 'Simulação de férias' })).toHaveTextContent('Menor equipe prevista');
    expect(command).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Continuar para confirmação' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Continuar para confirmação' }));
    const confirm = await screen.findByRole('button', { name: 'Confirmar aprovação emergencial' });
    expect(screen.getByText(/A aprovação será registrada em caráter emergencial/)).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox', { name: /Conferi as datas/ }));
    fireEvent.click(confirm);
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(command.mock.calls[1][0]).toMatchObject({ operation: 'approve_visual', payload: { id: 'plan', status: 'approved', emergency: true }, expectedRevision: 2 });
  });
  it('allows approval with no acquisition period while keeping the missing reference as an advisory', () => {
    const incomplete = data(); incomplete.vacation_periods = []; incomplete.config = {};
    mount({ workspace: { data: incomplete, command }, record: { id: 'plan', revision: 1, status: 'draft', ...form(), period_id: null }, prepare: true });
    expect(screen.getByRole('button', { name: 'Continuar para confirmação' })).toBeEnabled();
    expect(screen.getByRole('region', { name: 'Avisos do planejamento' })).toHaveTextContent('não bloqueiam a aprovação');
  });
  it('includes the selected employee corporate registration when sharing an unsaved simulation', () => {
    mount();
    expect(screen.getByText('Mais ações').closest('details')).not.toHaveAttribute('open');
    fireEvent.click(screen.getByText('Mais ações',{selector:'summary'}));
    fireEvent.click(screen.getByRole('button', { name: 'Ver / compartilhar calendário' }));
    expect(screen.getByText('Matrícula: RH-TESTE')).toBeVisible();
    const image = screen.getByAltText(/^Calendário de férias de/);
    expect(decodeURIComponent(image.getAttribute('src'))).toContain('Matrícula: RH-TESTE');
    expect(command).not.toHaveBeenCalled();
  });
  it('keeps the sale visible outside RH documents and clears its days and request date when choosing No', async () => {
    command.mockResolvedValue({ record: { id: 'draft', revision: 1, status: 'draft' } });
    mount({ preset: { ...form(), abono_days: 10, abono_request_date: today } });
    expect(screen.getByLabelText('Vender dias de férias?')).toHaveValue('yes');
    expect(screen.getByLabelText('Quantidade de dias para venda').closest('details')).toBeNull();
    expect(screen.getByLabelText('Data do pedido de venda')).toHaveValue(today);
    fireEvent.change(screen.getByLabelText('Vender dias de férias?'), { target: { value: 'no' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar planejamento' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(command.mock.calls[0][0].payload).toMatchObject({ abono_days: 0, abono_request_date: null, start_date: start, end_date: end });
  });
  it('simulates without a command, then saves only an explicit draft', async () => {
    command.mockResolvedValue({ record: { id: 'draft', revision: 1, status: 'draft' } });
    mount();
    fireEvent.click(screen.getByText('Mais ações',{selector:'summary'}));
    fireEvent.click(screen.getByRole('button', { name: 'Simular período sem gravar' }));
    expect(screen.getByRole('region', { name: 'Simulação de férias' })).toBeInTheDocument();
    expect(command).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar planejamento' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(command.mock.calls[0][0]).toMatchObject({ entity: 'vacation', operation: 'save', payload: { status: 'draft', start_date: start, end_date: end }, expectedRevision: 0 });
    expect(command.mock.calls[0][0].payload).not.toHaveProperty('control_confirmed');
    expect(command.mock.calls[0][0].payload).not.toHaveProperty('legal_validation');
  });
  it('prepares a saved plan and requires a second explicit confirmation with the new revision', async () => {
    command.mockResolvedValueOnce({ record: { id: 'plan', revision: 5, status: 'requested', ...form() } }).mockResolvedValueOnce({ record: { id: 'plan', revision: 6, status: 'approved', ...form() } });
    mount({ record: { id: 'plan', revision: 4, status: 'draft', ...form() }, prepare: true });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar para confirmação' }));
    const confirm = await screen.findByRole('button', { name: 'Confirmar aprovação' });
    expect(confirm).toBeDisabled();
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0][0]).toMatchObject({ operation: 'save', payload: { id: 'plan', status: 'requested' }, expectedRevision: 4 });
    fireEvent.click(screen.getByRole('checkbox', { name: /Conferi as datas/ }));
    fireEvent.click(confirm);
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(command.mock.calls[1][0]).toEqual({ entity: 'vacation', operation: 'approve_visual', payload: { id: 'plan', status: 'approved', emergency: false }, expectedRevision: 5 });
  });
  it('allows preparing approval with incomplete references and keeps their warnings visible', () => {
    const incomplete = data(); incomplete.calendars = []; incomplete.config.official_approvals_enabled = false;
    mount({ workspace: { data: incomplete, command }, record: { id: 'plan', revision: 1, status: 'draft', ...form() }, prepare: true });
    expect(screen.getByRole('button', { name: 'Continuar para confirmação' })).toBeEnabled();
    expect(screen.getByRole('region', { name: 'Avisos do planejamento' })).toHaveTextContent('ainda não foi habilitada');
    fireEvent.click(screen.getByText('Mais ações',{selector:'summary'}));
    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao planejamento' }));
    expect(screen.getByRole('button', { name: 'Salvar planejamento' })).toBeEnabled();
    expect(command).not.toHaveBeenCalled();
  });
  it('edits a granted vacation preserving identity/status and requires a fresh date-correction reason', async () => {
    command.mockResolvedValue({ record: { id: 'official', status: 'approved', revision: 10 } });
    mount({ record: { id: 'official', revision: 9, status: 'approved', ...form(), change_reason: 'Motivo antigo não reutilizado' } });
    expect(screen.getByLabelText('Colaborador e vínculo')).toBeDisabled();
    expect(screen.getByLabelText('Período aquisitivo')).toBeDisabled();
    expect(screen.getByLabelText('Motivo da correção das datas')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Quantidade de dias corridos'), { target: { value: '15' } });
    expect(screen.getByRole('button', { name: 'Salvar alterações e revalidar' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Motivo da correção das datas'), { target: { value: 'Correção conferida com empregado e RH' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações e revalidar' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(command.mock.calls[0][0]).toMatchObject({ operation: 'save', expectedRevision: 9, payload: { id: 'official', status: 'approved', change_reason: 'Correção conferida com empregado e RH', end_date: addCivilDays(end, 1) } });
  });
  it('retains inputs and the saved plan on a server refusal at final confirmation', async () => {
    command.mockResolvedValueOnce({ record: { id: 'plan', status: 'requested', revision: 5, ...form() } }).mockRejectedValueOnce(new Error('Saldo mudou; atualize antes de confirmar.'));
    mount({ record: { id: 'plan', status: 'draft', revision: 4, ...form() }, prepare: true });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar para confirmação' }));
    await screen.findByRole('button', { name: 'Confirmar aprovação' });
    fireEvent.click(screen.getByRole('checkbox', { name: /Conferi as datas/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar aprovação' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Saldo mudou');
    expect(close).not.toHaveBeenCalled(); expect(saved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Voltar à revisão' }));
    expect(screen.getByLabelText('Primeiro dia de férias')).toHaveValue(start);
  });
  it('does not allow an operational-only profile to write through the legal editor', () => {
    const restricted = data(); restricted.permissions = { manage_schedules: true };
    mount({ workspace: { data: restricted, command } });
    expect(screen.getByRole('button', { name: 'Salvar planejamento' })).toBeDisabled();
  });
});

describe('legal readiness matches final command prerequisites', () => {
  it('compares the actual roster with a hypothetical leave without mutating it or double counting an absence', () => {
    const input = data(); input.employees.push({ id: 'other', name: 'Outra pessoa sintética', active: true });
    const original = structuredClone(input);
    expect(simulateVacationTeam({ data: input, form: form() })).toEqual({ registeredPeople: 2, before: 2, after: 1 });
    expect(input).toEqual(original);
    input.vacations.push({ id: 'current', employment_id: 'job', employee_id: 'person', start_date: start, end_date: end, status: 'draft' });
    expect(simulateVacationTeam({ data: input, form: form(), record: input.vacations[0] })).toEqual({ registeredPeople: 2, before: 1, after: 1 });
  });
  it('keeps future notice/payment dates, unknown employer and inconsistent rule versions pending', () => {
    const input = data(); input.employers[0].validated = false; input.employments[0].rules_version = 'different';
    const result = vacationApprovalReadiness({ data: input, form: { ...form(), notice_date: addCivilDays(today, 1), payment_date: addCivilDays(today, 1) }, today });
    expect(result.ready).toBe(true);
    expect(result.warnings.map(item => item.code)).toEqual(expect.arrayContaining(['EMPLOYER_PENDING', 'RULE_VERSION_PENDING', 'FUTURE_NOTICE_DATE', 'FUTURE_PAYMENT_DATE']));
  });
  it('requires split consent and a long parcel even when there is only one partial request', () => {
    const result = vacationApprovalReadiness({ data: data(), form: { ...form(), end_date: addCivilDays(start, 4), consent_split: false }, today });
    expect(result.warnings.map(item => item.code)).toEqual(expect.arrayContaining(['SPLIT_CONSENT', 'SPLIT_FIRST_LONG']));
  });
  it('requires the notice document while preserving the ability to plan without it', () => {
    const result = vacationApprovalReadiness({ data: data(), form: { ...form(), notice_date: '' }, today });
    expect(result.warnings.map(item => item.code)).toContain('NOTICE_MISSING');
  });
});



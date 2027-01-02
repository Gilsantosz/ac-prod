import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const mocks = vi.hoisted(() => ({ contactsRefetch: vi.fn(), manual: vi.fn(), action: vi.fn(), refetch: vi.fn(), scheduleAction: vi.fn(), scheduleRefetch: vi.fn(), contacts: [], groups: [], members: [], connection: {}, schedules: [], gatewayError: null, scopeKey: 'sector:actor:1' }));
vi.mock('@/lib/telegramReports', () => ({ telegramReportAction: mocks.manual }));
vi.mock('@/lib/whatsappReports', () => ({ whatsappReportAction: mocks.action, whatsappReportTypes: [{value:'daily_production',label:'Resumo diário de produção',description:'Produção por item e turno.'},{value:'production_goals',label:'Produção e metas por célula',description:'Metas por célula.'},{value:'production_alerts',label:'Alertas produtivos',description:'Refugo e paradas.'},{value:'lot_progress',label:'Andamento dos lotes',description:'Posição atual dos lotes.'},{value:'system_alerts',label:'Alertas do sistema em tempo real',realtime:true,description:'Alertas novos.'},{value:'item_tracking',label:'Acompanhar lote, pedido ou peça',realtime:true,description:'Etapas.'}], isRealtimeReportType: value => ['system_alerts','item_tracking'].includes(value), whatsappStateLabels: { connected: 'WhatsApp conectado', stopped: 'WhatsApp pausado' }, whatsappDeliveryLabels: { sent: 'Enviado pelo serviço' } }));
vi.mock('./WhatsAppContactDialog', () => ({default: () => null}));
vi.mock('@/hooks/useCells', () => ({ useCells: () => ({ activeCells: [{ id: 'cut', name: 'Corte', sourceName: 'Corte' }, { id: 'pack', name: 'Embalagem', sourceName: 'Embalagem ' }] }) }));
vi.mock('@/hooks/useReportContacts', () => ({ useReportContacts: () => ({ data: { contacts: mocks.contacts, groups: mocks.groups }, refetch: mocks.contactsRefetch }), useReportGroupMembers: () => ({ data: mocks.members }) }));
vi.mock('@/hooks/useWhatsAppReports', () => ({ useWhatsAppReports: () => ({ data: mocks.connection, error: mocks.gatewayError, refetch: mocks.refetch }) }));
vi.mock('@/hooks/useWhatsAppSchedules', () => ({ useWhatsAppSchedules: () => ({ data: { schedules: mocks.schedules, runs: [] }, scopeKey: mocks.scopeKey, refetch: mocks.scheduleRefetch }) }));
vi.mock('@/lib/whatsappSchedules', () => ({ whatsappScheduleAction: mocks.scheduleAction, whatsappTrackingSearch: query => mocks.scheduleAction('tracking_search', { query }).then(result => result.results), whatsappScheduleStatusLabels: { sent: 'Enviado pelo serviço' }, whatsappScheduleError: code => code }));
import Controls from './WhatsAppReportControls';
const typeLabels = { daily_production: 'Resumo diário de produção', production_goals: 'Produção e metas por célula', production_alerts: 'Alertas produtivos', lot_progress: 'Andamento dos lotes', system_alerts: 'Alertas do sistema em tempo real', item_tracking: 'Acompanhar lote, pedido ou peça' };
async function chooseTypes(user, values) {
  for (const [value, label] of Object.entries(typeLabels)) {
    const box = screen.getByRole('checkbox', { name: 'Tipo de relatório: ' + label });
    if (box.checked !== values.includes(value)) await user.click(box);
  }
}

beforeEach(() => {
  mocks.contacts = [{ id: 'contact', name: 'Contato de teste', report_phone: '+551199998888', report_delivery_enabled: true, managed_cells: ['Corte'] }];
  mocks.groups = []; mocks.members = [];
  mocks.connection = { state: 'connected', phoneSuffix: '5386', reports: [], canConfigure: false };
  mocks.schedules = []; mocks.gatewayError = null; mocks.scopeKey = 'sector:actor:1';
  mocks.scheduleAction.mockReset().mockImplementation(async (action, body) => {
    if (action === 'save') {
      const schedule = { ...body.schedule, id: body.schedule.id || 'schedule-1', version: (body.schedule.version || 0) + 1, nextRunAt: body.schedule.enabled ? '2030-11-17T10:15:00Z' : null };
      mocks.schedules = mocks.schedules.filter(item => item.id !== schedule.id).concat(schedule);
      return { success: true, schedule };
    }
    if (action === 'toggle') {
      const schedule = { ...mocks.schedules.find(item => item.id === body.id), version: body.version + 1, enabled: body.enabled, nextRunAt: body.enabled ? '2030-11-17T10:15:00Z' : null };
      mocks.schedules = mocks.schedules.map(item => item.id === schedule.id ? schedule : item);
      return { success: true, schedule };
    }
    mocks.schedules = mocks.schedules.filter(item => item.id !== body.id);
    return { success: true };
  });
  mocks.scheduleRefetch.mockReset().mockResolvedValue({});
  mocks.manual.mockReset().mockResolvedValue({ success: true, text: 'PRODUÇÃO POSITIVA 12 chapas', hasProduction: true });
  mocks.action.mockReset().mockImplementation(async (action, body) => action === 'prepare'
    ? { success: true, id: `job-${body.contactId}`, text: `RELATÓRIO ${body.contactId}`, hasProduction: true }
    : { success: true, state: 'queued' });
  mocks.refetch.mockReset().mockResolvedValue({});
  mocks.contactsRefetch.mockReset().mockResolvedValue({});
});

describe('WhatsApp report delivery', () => {
  it('andamento dos lotes usa todas as células com o nome do banco e recusa destinatário parcial', async () => {
    const user = userEvent.setup(); render(<Controls />);
    await user.click(screen.getByRole('button', { name: 'Agendar envio', exact: true }));
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await chooseTypes(user, ['lot_progress']);
    expect(screen.queryByRole('group', { name: 'Células do agendamento' })).toBeNull();
    await user.type(screen.getByLabelText('Nome do agendamento WhatsApp'), 'COMETA');
    await user.click(screen.getByRole('button', { name: 'Salvar agendamento', exact: true }));
    expect(await screen.findByRole('alert')).toHaveTextContent('O destinatário não recebe: Embalagem');
    expect(mocks.scheduleAction).not.toHaveBeenCalled();
    mocks.contacts[0].managed_cells = ['Corte', 'Embalagem'];
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), '');
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await user.click(screen.getByRole('button', { name: 'Salvar agendamento', exact: true }));
    await waitFor(() => expect(mocks.scheduleAction).toHaveBeenCalledWith('save', { schedule: expect.objectContaining({ reportType: 'lot_progress', cells: ['Corte', 'Embalagem '] }) }));
  });

  it('prepares one message per selected report type and contact', async () => {
    const user = userEvent.setup(); render(<Controls />);
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await chooseTypes(user, ['daily_production', 'production_goals']);
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    expect(await screen.findByRole('button', { name: 'Enviar 2 mensagens' })).toBeVisible();
    expect(mocks.action.mock.calls.filter(([action]) => action === 'prepare').map(([, body]) => body.reportType)).toEqual(['daily_production', 'production_goals']);
    expect(screen.getByRole('option', { name: 'Contato de teste · Produção e metas por célula' })).toBeInTheDocument();
  });

  it('schedules real-time alerts and stage tracking as separate 15-minute schedules', async () => {
    mocks.contacts[0].managed_cells = ['Corte', 'Embalagem'];
    const base = mocks.scheduleAction.getMockImplementation();
    mocks.scheduleAction.mockImplementation(async (action, body) => action === 'tracking_search'
      ? { success: true, results: [{ kind: 'order', batchId: '44444444-4444-4444-8444-444444444444', orderNumber: '780001', label: 'Pedido 780001 · Lote 14001' }] }
      : base(action, { ...body, schedule: body.schedule && { ...body.schedule, id: undefined } }));
    const user = userEvent.setup(); render(<Controls />);
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await chooseTypes(user, ['system_alerts', 'item_tracking']);
    expect(screen.getByRole('button', { name: 'Agendar envio', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByLabelText('Frequência do WhatsApp')).toBeNull();
    await user.type(screen.getByLabelText('Nome do agendamento WhatsApp'), 'Tempo real');
    await user.click(screen.getByLabelText('Falha de coleta'));
    await user.click(screen.getByRole('button', { name: 'Salvar agendamento', exact: true }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Busque e escolha o lote, pedido ou peça');
    await user.type(screen.getByLabelText('Buscar lote, pedido ou peça'), '7800');
    await user.click(screen.getByRole('button', { name: 'Buscar' }));
    await user.click(await screen.findByLabelText('Pedido 780001 · Lote 14001'));
    await user.click(screen.getByRole('button', { name: 'Salvar agendamento', exact: true }));
    expect(await screen.findByText('2 agendamentos salvos e ativos.')).toBeVisible();
    const saves = mocks.scheduleAction.mock.calls.filter(([action]) => action === 'save').map(([, body]) => body.schedule);
    expect(saves[0]).toMatchObject({ name: 'Tempo real · Alertas do sistema em tempo real', reportType: 'system_alerts', frequency: 'every_15_minutes', timeLocal: '00:00', dateMode: 'current_day', alertSeverities: ['critical', 'high'], cells: ['Corte', 'Embalagem '] });
    expect(saves[0].alertTypes).not.toContain('collection_error');
    expect(saves[1]).toMatchObject({ reportType: 'item_tracking', frequency: 'every_15_minutes', cells: ['Corte', 'Embalagem '], tracking: { kind: 'order', orderNumber: '780001', label: 'Pedido 780001 · Lote 14001' } });
    expect(saves[1]).not.toHaveProperty('alertTypes');
    expect(mocks.action).not.toHaveBeenCalled();
  });


  it('flags a paused contact and enables delivery without leaving the screen', async () => {
    mocks.contacts[0].report_delivery_enabled = false;
    mocks.contacts[0].report_email = '';
    mocks.manual.mockImplementation(async body => { if (body.action === 'save_external_contact') mocks.contacts[0].report_delivery_enabled = true; return { success: true, contact: { id: 'contact' } }; });
    const user = userEvent.setup(); const view = render(<Controls />);
    expect(screen.getByRole('option', { name: 'Contato de teste (recebimento pausado)' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    expect(screen.getByText(/O recebimento de Contato de teste está pausado/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Ativar recebimento' }));
    await waitFor(() => expect(mocks.manual).toHaveBeenCalledWith({ action: 'save_external_contact', contactId: 'contact', name: 'Contato de teste', phone: '+551199998888', email: '', cells: ['Corte'], enabled: true }));
    expect(mocks.contactsRefetch).toHaveBeenCalled();
    view.rerender(<Controls />);
    expect(screen.queryByRole('button', { name: 'Ativar recebimento' })).toBeNull();
  });
  it('keeps goals optional and requires a fresh manual preview after the choice changes', async () => {
    const user = userEvent.setup(); render(<Controls />);
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    const goals = screen.getByRole('checkbox', { name: 'Incluir metas na mensagem' });
    expect(goals).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    expect(await screen.findByRole('button', { name: 'Enviar pelo LeoFlow' })).toBeVisible();
    expect(mocks.action).toHaveBeenLastCalledWith('prepare', expect.objectContaining({ includeGoals: false }));
    await user.click(goals);
    expect(screen.queryByRole('button', { name: 'Enviar pelo LeoFlow' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    expect(await screen.findByRole('button', { name: 'Enviar pelo LeoFlow' })).toBeVisible();
    expect(mocks.action).toHaveBeenLastCalledWith('prepare', expect.objectContaining({ includeGoals: true }));
    await chooseTypes(user, ['production_alerts']);
    expect(screen.queryByRole('checkbox', { name: 'Incluir metas na mensagem' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    await screen.findByRole('button', { name: 'Enviar pelo LeoFlow' });
    expect(mocks.action.mock.calls.at(-1)[1]).not.toHaveProperty('includeGoals');
  });

  it('passes the goals choice to the copy/share preview when the connection is paused', async () => {
    mocks.connection.state = 'stopped';
    const user = userEvent.setup(); render(<Controls />);
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await user.click(screen.getByRole('checkbox', { name: 'Incluir metas na mensagem' }));
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    await screen.findByText('PRODUÇÃO POSITIVA 12 chapas');
    expect(mocks.manual).toHaveBeenCalledWith(expect.objectContaining({ action: 'preview_message', includeGoals: true }));
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it('persists and reloads the scheduled goals choice while retaining version and pause state', async () => {
    mocks.schedules = [{ id: 'schedule-goals', version: 4, name: 'Resumo com metas', recipient: { kind: 'contact', id: 'contact' }, reportType: 'daily_production', includeGoals: true, frequency: 'daily', timeLocal: '07:00', dateMode: 'previous_day', cells: ['Corte'], shifts: ['1º Turno'], enabled: false }];
    const user = userEvent.setup(); render(<Controls />);
    await user.click(screen.getByRole('button', { name: 'Editar agendamento Resumo com metas' }));
    const goals = screen.getByRole('checkbox', { name: 'Incluir metas na mensagem' });
    expect(goals).toBeChecked(); expect(screen.getByText('Incluídas na mensagem')).toBeVisible();
    await user.click(goals);
    expect(screen.getByText('Sem metas na mensagem')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Salvar alterações do agendamento' }));
    await screen.findByText('Agendamento salvo e pausado.');
    expect(mocks.scheduleAction).toHaveBeenCalledWith('save', { schedule: expect.objectContaining({ id: 'schedule-goals', version: 4, enabled: false, includeGoals: false }) });
    await user.click(screen.getByRole('button', { name: 'Editar agendamento Resumo com metas' }));
    expect(screen.getByRole('checkbox', { name: 'Incluir metas na mensagem' })).not.toBeChecked();
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it('preserves the manual preview and share flow when the connection is paused', async () => {
    mocks.connection.state = 'stopped';
    const user = userEvent.setup(); render(<Controls />);
    expect(screen.getByText('WhatsApp pausado')).toBeVisible();
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    expect(await screen.findByText('PRODUÇÃO POSITIVA 12 chapas')).toBeVisible();
    expect(mocks.manual).toHaveBeenCalledWith(expect.objectContaining({ action: 'preview_message', contactId: 'contact', cells: ['Corte'] }));
    expect(mocks.action).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Abrir WhatsApp para conferir' })).toHaveAttribute('href', expect.stringContaining('https://api.whatsapp.com/send?phone=551199998888&text='));
    expect(screen.queryByRole('button', { name: 'Enviar pelo LeoFlow' })).toBeNull();
  });

  it('prepares a server snapshot and sends only after the user confirms it', async () => {
    const user = userEvent.setup(); render(<Controls />);
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    expect(await screen.findByText('RELATÓRIO contact')).toBeVisible();
    expect(mocks.action).toHaveBeenCalledTimes(1);
    expect(mocks.action).toHaveBeenCalledWith('prepare', expect.objectContaining({ contactId: 'contact', cells: ['Corte'], requestId: expect.any(String) }));
    await user.click(screen.getByRole('button', { name: 'Enviar pelo LeoFlow' }));
    await waitFor(() => expect(mocks.action).toHaveBeenCalledWith('send', { id: 'job-contact', confirmed: true }));
    expect(await screen.findByRole('button', { name: 'Envio solicitado' })).toBeDisabled();
    expect(screen.queryByRole('link', { name: 'Abrir WhatsApp para conferir' })).toBeNull();
  });

  it('prepares each group member with their own scope and sends separate job identifiers', async () => {
    mocks.contacts.push({ id: 'contact2', name: 'Segundo contato', report_phone: '+551199997777', report_delivery_enabled: true, managed_cells: ['Embalagem'] });
    mocks.groups = [{ id: 'group', name: 'Grupo interno' }];
    mocks.members = [{ group_id: 'group', contact_id: 'contact' }, { group_id: 'group', contact_id: 'contact2' }];
    const user = userEvent.setup(); render(<Controls />);
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'group:group');
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    const send = await screen.findByRole('button', { name: 'Enviar para 2 contatos' });
    expect(mocks.action).toHaveBeenCalledWith('prepare', expect.objectContaining({ contactId: 'contact2', cells: ['Embalagem'] }));
    expect(mocks.action.mock.calls.every(([, body]) => !body.phone && !body.text)).toBe(true);
    await user.selectOptions(screen.getByLabelText('Prévia por destinatário'), '1');
    expect(screen.getByText('RELATÓRIO contact2')).toBeVisible();
    await user.click(send);
    await waitFor(() => expect(mocks.action).toHaveBeenCalledWith('send', { id: 'job-contact2', confirmed: true }));
    expect(mocks.action).toHaveBeenCalledWith('send', { id: 'job-contact', confirmed: true });
  });

  it('blocks a group with unavailable members and hides pairing controls from nonadministrators', async () => {
    mocks.groups = [{ id: 'group', name: 'Grupo incompleto' }];
    mocks.members = [{ group_id: 'group', external_email: 'synthetic@example.test' }];
    mocks.connection.qr = 'sensitive-test-fixture';
    const user = userEvent.setup(); render(<Controls />);
    expect(screen.queryByRole('button', { name: 'Conectar WhatsApp' })).toBeNull();
    expect(screen.queryByAltText('QR Code para conectar o WhatsApp ao LeoFlow')).toBeNull();
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'group:group');
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Todos os membros precisam estar cadastrados');
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it('distinguishes a failed connection lookup from an empty production period', async () => {
    mocks.gatewayError = new Error('Serviço indisponível');
    const user = userEvent.setup(); render(<Controls />);
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível consultar a conexão');
    expect(screen.queryByText(/Nenhuma quantidade positiva/)).toBeNull();
    expect(mocks.manual).not.toHaveBeenCalled(); expect(mocks.action).not.toHaveBeenCalled();
  });

  it('explains an empty report without enabling or performing a send', async () => {
    mocks.action.mockResolvedValue({ success: true, hasProduction: false, text: 'Sem apontamentos' });
    const user = userEvent.setup(); render(<Controls />);
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    const preview = screen.getByRole('region', { name: 'Prévia do relatório WhatsApp' });
    expect(await within(preview).findByRole('status')).toHaveTextContent('Escolha outra data produtiva');
    expect(within(preview).getByRole('button', { name: 'Nenhuma produção para enviar' })).toBeDisabled();
    expect(mocks.action).toHaveBeenCalledTimes(1);
  });

  it('keeps a send failure beside the preview action and focuses its explanation', async () => {
    mocks.action.mockImplementation(async action => {
      if (action === 'send') throw new Error('A prévia expirou. Gere uma nova prévia.');
      return { success: true, id: 'job-contact', hasProduction: true, text: 'Produção válida' };
    });
    const user = userEvent.setup(); render(<Controls />);
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    await user.click(await screen.findByRole('button', { name: 'Enviar pelo LeoFlow' }));
    const alert = await within(screen.getByRole('region', { name: 'Prévia do relatório WhatsApp' })).findByRole('alert');
    expect(alert).toHaveTextContent('A prévia expirou'); expect(alert).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Envio solicitado' })).toBeNull();
  });

  it('saves a weekly intent, reopens it and pauses without preparing or sending a message', async () => {
    const user = userEvent.setup(); render(<Controls />);
    await user.click(screen.getByRole('button', { name: 'Agendar envio', exact: true }));
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await chooseTypes(user, ['production_goals']);
    await user.type(screen.getByLabelText('Nome do agendamento WhatsApp'), 'Metas da manhã');
    await user.selectOptions(screen.getByLabelText('Frequência do WhatsApp'), 'weekly');
    await user.clear(screen.getByLabelText('Horário do WhatsApp em Brasília'));
    await user.type(screen.getByLabelText('Horário do WhatsApp em Brasília'), '07:15');
    await user.click(screen.getByLabelText('Terça-feira'));
    await user.click(screen.getByRole('button', { name: 'Salvar agendamento', exact: true }));
    expect(await screen.findByText('Agendamento salvo e ativo.')).toBeVisible();
    expect(mocks.scheduleAction).toHaveBeenCalledWith('save', { schedule: { name: 'Metas da manhã', recipient: { kind: 'contact', id: 'contact' }, cells: ['Corte'], shifts: ['1º Turno', '2º Turno', '3º Turno'], reportType: 'production_goals', frequency: 'weekly', timeLocal: '07:15', daysOfWeek: [1, 3, 4, 5], dateMode: 'previous_day', enabled: true } });
    expect(mocks.action).not.toHaveBeenCalled(); expect(mocks.manual).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Enviar agora', exact: true }));
    await user.click(screen.getByRole('button', { name: 'Editar agendamento Metas da manhã' }));
    expect(screen.getByLabelText('Horário do WhatsApp em Brasília')).toHaveValue('07:15');
    expect(screen.getByLabelText('Frequência do WhatsApp')).toHaveValue('weekly');
    expect(screen.getByRole('checkbox', { name: 'Tipo de relatório: Produção e metas por célula' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Tipo de relatório: Resumo diário de produção' })).not.toBeChecked();
    expect(screen.getByLabelText('Terça-feira')).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Pausar envio automático' }));
    expect(await screen.findByRole('button', { name: 'Ativar envio automático' })).toBeVisible();
    expect(mocks.scheduleAction).toHaveBeenCalledWith('toggle', { id: 'schedule-1', version: 1, enabled: false });
    await user.click(screen.getByRole('button', { name: 'Salvar alterações do agendamento' }));
    expect(await screen.findByText('Agendamento salvo e pausado.')).toBeVisible();
    expect(mocks.scheduleAction.mock.calls.filter(([action]) => action === 'save').at(-1)[1].schedule).toMatchObject({ id: 'schedule-1', version: 2, enabled: false });
  });

  it('saves a one-time date separately from the production period and confirms deletion', async () => {
    const user = userEvent.setup(); render(<Controls />);
    await user.click(screen.getByRole('button', { name: 'Agendar envio', exact: true }));
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await user.type(screen.getByLabelText('Nome do agendamento WhatsApp'), 'Envio único');
    await user.selectOptions(screen.getByLabelText('Frequência do WhatsApp'), 'once');
    await user.type(screen.getByLabelText('Data do envio WhatsApp'), '2030-11-17');
    await user.selectOptions(screen.getByLabelText('Período da produção agendada'), 'current_day');
    await user.click(screen.getByRole('button', { name: 'Salvar agendamento', exact: true }));
    expect(await screen.findByText('Agendamento salvo e ativo.')).toBeVisible();
    const saved = mocks.scheduleAction.mock.calls[0][1].schedule;
    expect(saved).toMatchObject({ frequency: 'once', runDate: '2030-11-17', dateMode: 'current_day' });
    expect(saved.date).toBeUndefined(); expect(saved.daysOfWeek).toBeUndefined();
    await user.click(screen.getByRole('button', { name: 'Excluir agendamento Envio único' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Envio único');
    expect(mocks.scheduleAction).toHaveBeenCalledTimes(1);
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Excluir agendamento', exact: true }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(mocks.scheduleAction).toHaveBeenCalledWith('delete', { id: 'schedule-1', version: 1 });
  });

  it('retains the schedule draft when saving fails and rejects paused recipients locally', async () => {
    mocks.contacts[0].report_delivery_enabled = false;
    const user = userEvent.setup(); const view = render(<Controls />);
    await user.click(screen.getByRole('button', { name: 'Agendar envio', exact: true }));
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await user.type(screen.getByLabelText('Nome do agendamento WhatsApp'), 'Rascunho preservado');
    await user.click(screen.getByRole('button', { name: 'Salvar agendamento', exact: true }));
    expect(await screen.findByRole('alert')).toHaveTextContent('recebimento habilitado');
    expect(mocks.scheduleAction).not.toHaveBeenCalled();
    mocks.contacts[0].report_delivery_enabled = true;
    view.rerender(<Controls />);
    mocks.scheduleAction.mockRejectedValueOnce(new Error('A data e o horário escolhidos já passaram.'));
    await user.click(screen.getByRole('button', { name: 'Salvar agendamento', exact: true }));
    expect(await screen.findByRole('alert')).toHaveTextContent('já passaram');
    expect(screen.getByLabelText('Nome do agendamento WhatsApp')).toHaveValue('Rascunho preservado');
    expect(screen.queryByText('Agendamento salvo e ativo.')).toBeNull();
  });

  it.each(['production_alerts', 'lot_progress'])('previews and schedules %s with its own content and period semantics', async reportType => {
    mocks.action.mockResolvedValue({ success: true, hasProduction: false, text: reportType === 'lot_progress' ? 'Nenhum lote autorizado nesta consulta.' : 'Nenhum alerta encontrado.' });
    // O COMETA exige um destinatário com todas as células do setor.
    if (reportType === 'lot_progress') mocks.contacts[0].managed_cells = ['Corte', 'Embalagem'];
    const user = userEvent.setup(); render(<Controls />);
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await chooseTypes(user, [reportType]);
    if (reportType === 'lot_progress') {
      expect(screen.queryByLabelText('Data produtiva do WhatsApp')).toBeNull();
      expect(screen.queryByLabelText('Turno do WhatsApp')).toBeNull();
      expect(screen.getByText('Posição atual na consulta')).toBeVisible();
    } else expect(screen.getByLabelText('Data produtiva do WhatsApp')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    expect(await screen.findByRole('button', { name: 'Nenhum conteúdo para enviar' })).toBeDisabled();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText(/Nenhuma quantidade positiva/)).toBeNull();
    expect(mocks.action).toHaveBeenCalledWith('prepare', expect.objectContaining({ reportType, contactId: 'contact', cells: reportType === 'lot_progress' ? ['Corte', 'Embalagem'] : ['Corte'] }));
    await user.click(screen.getByRole('button', { name: 'Agendar envio', exact: true }));
    await user.type(screen.getByLabelText('Nome do agendamento WhatsApp'), 'Relatório de teste');
    if (reportType === 'lot_progress') {
      expect(screen.queryByLabelText('Período da produção agendada')).toBeNull();
      expect(screen.queryByRole('group', { name: 'Turnos do agendamento' })).toBeNull();
      expect(screen.getByText('Posição atual dos lotes em cada execução')).toBeVisible();
    }
    await user.click(screen.getByRole('button', { name: 'Salvar agendamento', exact: true }));
    expect(await screen.findByText('Agendamento salvo e ativo.')).toBeVisible();
    expect(mocks.scheduleAction).toHaveBeenCalledWith('save', { schedule: expect.objectContaining({ reportType, dateMode: reportType === 'lot_progress' ? 'current_day' : 'previous_day', recipient: { kind: 'contact', id: 'contact' } }) });
    expect(mocks.action.mock.calls.some(([action]) => action === 'send')).toBe(false);
  });

  it('discards a pending schedule result after actor or permissions change', async () => {
    let finish;
    mocks.scheduleAction.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const user = userEvent.setup(); const view = render(<Controls />);
    await user.click(screen.getByRole('button', { name: 'Agendar envio', exact: true }));
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await user.type(screen.getByLabelText('Nome do agendamento WhatsApp'), 'Agenda da sessão anterior');
    await user.click(screen.getByRole('button', { name: 'Salvar agendamento', exact: true }));
    await waitFor(() => expect(mocks.scheduleAction).toHaveBeenCalledTimes(1));
    mocks.scopeKey = 'sector:other-actor:2'; view.rerender(<Controls />);
    finish({ success: true, schedule: { id: 'old-schedule', name: 'Agenda da sessão anterior', enabled: true } });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Salvando…' })).toBeNull());
    expect(screen.getByLabelText('Nome do agendamento WhatsApp')).toHaveValue('');
    expect(screen.getByLabelText('Contato do WhatsApp')).toHaveValue('');
    expect(screen.queryByText('Agendamento salvo e ativo.')).toBeNull();
    expect(mocks.scheduleRefetch).not.toHaveBeenCalled();
  });
});

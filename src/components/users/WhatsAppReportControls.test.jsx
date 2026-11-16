import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const mocks = vi.hoisted(() => ({ manual: vi.fn(), action: vi.fn(), refetch: vi.fn(), contacts: [], groups: [], members: [], connection: {} }));
vi.mock('@/lib/telegramReports', () => ({ telegramReportAction: mocks.manual }));
vi.mock('@/lib/whatsappReports', () => ({ whatsappReportAction: mocks.action, whatsappReportTypes: [{value:'daily_production',label:'Resumo diário de produção',description:'Produção por item e turno.'},{value:'production_goals',label:'Produção e metas por célula',description:'Metas por célula.'}], whatsappStateLabels: { connected: 'WhatsApp conectado', stopped: 'WhatsApp pausado' }, whatsappDeliveryLabels: { sent: 'Enviado pelo serviço' } }));
vi.mock('./WhatsAppContactDialog', () => ({default: () => null}));
vi.mock('@/hooks/useCells', () => ({ useCells: () => ({ activeCells: [{ id: 'cut', name: 'Corte' }, { id: 'pack', name: 'Embalagem' }] }) }));
vi.mock('@/hooks/useReportContacts', () => ({ useReportContacts: () => ({ data: { contacts: mocks.contacts, groups: mocks.groups } }), useReportGroupMembers: () => ({ data: mocks.members }) }));
vi.mock('@/hooks/useWhatsAppReports', () => ({ useWhatsAppReports: () => ({ data: mocks.connection, refetch: mocks.refetch }) }));
import Controls from './WhatsAppReportControls';

beforeEach(() => {
  mocks.contacts = [{ id: 'contact', name: 'Contato de teste', report_phone: '+551199998888', report_delivery_enabled: true, managed_cells: ['Corte'] }];
  mocks.groups = []; mocks.members = [];
  mocks.connection = { state: 'connected', phoneSuffix: '5386', reports: [], canConfigure: false };
  mocks.manual.mockReset().mockResolvedValue({ success: true, text: 'PRODUÇÃO POSITIVA 12 chapas', hasProduction: true });
  mocks.action.mockReset().mockImplementation(async (action, body) => action === 'prepare'
    ? { success: true, id: `job-${body.contactId}`, text: `RELATÓRIO ${body.contactId}`, hasProduction: true }
    : { success: true, state: 'queued' });
  mocks.refetch.mockReset().mockResolvedValue({});
});

describe('WhatsApp report delivery', () => {
  it('preserves the manual preview and share flow when the connection is paused', async () => {
    mocks.connection.state = 'stopped';
    const user = userEvent.setup(); render(<Controls />);
    expect(screen.getByText('WhatsApp pausado')).toBeVisible();
    await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'), 'contact:contact');
    await user.click(screen.getByRole('button', { name: 'Conferir relatório' }));
    expect(await screen.findByText('PRODUÇÃO POSITIVA 12 chapas')).toBeVisible();
    expect(mocks.manual).toHaveBeenCalledWith(expect.objectContaining({ action: 'preview_message', contactId: 'contact', cells: ['Corte'] }));
    expect(mocks.action).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Abrir WhatsApp para conferir' })).toHaveAttribute('href', expect.stringContaining('https://wa.me/551199998888?text='));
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
});

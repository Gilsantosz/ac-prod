import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const service = vi.hoisted(() => ({
  applyExternalPackagingChunk: vi.fn(), confirmExternalPackaging: vi.fn(), downloadExternalPackagingFile: vi.fn(),
  loadExternalPackaging: vi.fn(), previewExternalPackaging: vi.fn(), readExternalPackagingFile: vi.fn(),
  stopExternalPackaging: vi.fn(), loadExternalPackagingResolution: vi.fn(), resolveExternalPackaging: vi.fn(), refreshExternalPackagingPreview: vi.fn(), resolveExternalPackagingMany: vi.fn(),
  loadExternalPackagingCustomerDivergences: vi.fn(), authorizeExternalPackagingCustomerDivergence: vi.fn(),
}));
const job = vi.hoisted(() => ({ user: null, context: null, generation: 0 }));
const getFileJob = vi.hoisted(() => vi.fn());
vi.mock('@/lib/fileProcessingService', async importOriginal => ({
  ...await importOriginal(),
  getFileJob,
}));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: job.user }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: job.context }) }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ sectorRuntime: { snapshot: () => ({ enabled: true, frozen: false, context: job.context }) } }));
vi.mock('@/lib/externalPackagingService', () => ({ ...service, EXTERNAL_PACKAGING_MAPPING_FIELDS: ['identifier', 'lot', 'order', 'quantity', 'machining', 'description', 'customer'] }));
import { decodeExternalCompletionCsv } from '@/lib/externalCompletionCsv.mjs';
import ExternalPackagingPanel from './ExternalPackagingPanel';
import ExternalPackagingPermissionPanel from '@/components/users/ExternalPackagingPermissionPanel';

// Existing operational scenarios open the newly collapsed detail section explicitly.
function renderExpanded(ui) {
  const result = render(ui);
  const expand = () => { const button=screen.queryByRole('button',{ name:'Ver faltantes e histórico' }); if(button) fireEvent.click(button); };
  expand();
  return { ...result, rerender: next => { result.rerender(next); expand(); } };
}

const base = { can_mutate: true, sector_id: 'sector-lsm', lot_code: '15924', active: null, latest: null, history: [], rows: [], has_more: false };
const summary = { id: 'import-1', file_name: 'faltantes.csv', state: 'preview', created_at: '2026-10-17T15:00:00Z', total: 3, processed: 0, missing_count: 1, completion_count: 2, conflict_count: 0, invalid_count: 0, can_apply: true, errors: [] };
const missing = { piece_id: 'piece-1', traceability_code: '000000000000750647100000002', order_number: '00146377', piece_name: 'BASE TESTE', source_row: 2, replacement_code: 'REP-100', result: 'replacement_requested', reason: 'Peça ainda não embalada.' };
const selected = new File(['Lote;Pedido;Código de barras;Quantidade\n15924;00146377;000000000000750647100000002;1,0000'], 'faltantes.csv', { type: 'text/csv' });
const parsed = decodeExternalCompletionCsv(new TextEncoder().encode('Lote;Pedido;Código de barras;Quantidade\n15924;00146377;000000000000750647100000002;1,0000'));
const readResult = { parsed, mapping: parsed.mapping };
const declaration = () => screen.getByRole('checkbox', { name: /Declaro que o CSV contém a lista completa/ });

beforeEach(() => {
  vi.clearAllMocks();
  job.generation += 1;
  job.user = { id: `operator-${job.generation}`, active: true, permission_version: 1 };
  job.context = { id: 'sector-lsm', accountId: job.user.id, generation: job.generation };
  service.loadExternalPackaging.mockResolvedValue(base);
  service.readExternalPackagingFile.mockResolvedValue(readResult);
  service.previewExternalPackaging.mockResolvedValue(summary);
  service.confirmExternalPackaging.mockResolvedValue({ ...summary, state: 'applying' });
  service.applyExternalPackagingChunk.mockResolvedValue({ ...summary, state: 'completed', processed: 3 });
  service.downloadExternalPackagingFile.mockResolvedValue(undefined);
  service.stopExternalPackaging.mockResolvedValue({ ...summary, state: 'stopped', processed: 1 });
});
afterEach(()=>{cleanup();vi.unstubAllEnvs();});

it('uses only authorized pending-PCP metadata while preparing a preview and never confirms it as an application',async()=>{
 vi.stubEnv('VITE_DURABLE_FILE_JOBS_V1','true');
 service.loadExternalPackaging.mockResolvedValue({...base,metadata_only:true,waiting_pcp:true,durable_processing:true});
 render(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" lightweight/>);
 await userEvent.click(await screen.findByRole('button',{name:'Conciliar faltantes por CSV'}));
 const dialog=screen.getByRole('dialog');await userEvent.upload(within(dialog).getByLabelText('CSV de peças ainda não embaladas'),selected);
 await userEvent.click(declaration());const prepare=within(dialog).getByRole('button',{name:'Gerar prévia sem aplicar'});
 await waitFor(()=>expect(prepare).toBeEnabled());await userEvent.click(prepare);
 await waitFor(()=>expect(service.previewExternalPackaging).toHaveBeenCalledOnce());
 expect(service.confirmExternalPackaging).not.toHaveBeenCalled();expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
 expect(service.loadExternalPackaging.mock.calls.every(call=>call[4]===true)).toBe(true);
});

it('starts collapsed with the current file summary and expands details without reloading or losing the file', async () => {
  service.loadExternalPackaging.mockResolvedValue({...base,active:{...summary,state:'completed'},rows:[missing]});
  const {rerender}=render(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
  await screen.findByText(/faltantes.csv · 1 faltantes/);
  expect(screen.getByRole('button',{name:'Ver faltantes e histórico'})).toHaveAttribute('aria-expanded','false');
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button',{name:'Ver faltantes e histórico'}));
  expect(screen.getByRole('table')).toBeVisible();
  await userEvent.click(screen.getByRole('button',{name:'Recolher faltantes e histórico'}));
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(service.loadExternalPackaging).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole('button',{name:'Ver faltantes e histórico'}));
  rerender(<ExternalPackagingPanel batchId="batch-2" sectorId="sector-lsm" />);
  await waitFor(()=>expect(service.loadExternalPackaging).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('button',{name:'Ver faltantes e histórico'})).toHaveAttribute('aria-expanded','false');
});

it('shows the saved CSV during a lot-detail read failure without opening history or fetching again', async () => {
  const official = { ...summary, file_name: '15974.12.csv', state: 'completed', declared_missing_quantity: 27 };
  const rows = Array.from({ length: 27 }, (_, index) => ({
    ...missing, source_row: index + 2, source_description: `Item CSV ${index + 1}`,
    match_method: index < 19 ? 'order_item' : 'order_scope',
    piece_id: index < 19 ? `piece-${index + 1}` : null,
  }));
  service.loadExternalPackaging.mockResolvedValue({ ...base, active: official, latest: official, history: [official], rows });
  const { rerender } = render(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" lightweight showSavedMissingRows />);
  const table = await screen.findByRole('table');
  expect(screen.getByRole('button', { name: 'Ver histórico' })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('Histórico dos arquivos (1)')).not.toBeVisible();
  expect(within(table).getAllByRole('row')).toHaveLength(4);
  await userEvent.click(screen.getByRole('button', { name: 'Ver mais faltantes' }));
  expect(within(table).getAllByRole('row')).toHaveLength(28);
  expect(within(table).getByText('Descrição no CSV: Item CSV 27')).toBeVisible();
  expect(within(table).getAllByText('Faltante do pedido · associado por lote + pedido')).toHaveLength(8);

  rerender(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" lightweight />);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(service.loadExternalPackaging).toHaveBeenCalledTimes(1);
  expect(service.loadExternalPackaging.mock.calls[0][4]).toBe(true);
});

it('does not automatically show a newer draft as the official missing CSV', async () => {
  service.loadExternalPackaging.mockResolvedValue({
    ...base, active: { ...summary, state: 'completed' }, latest: { ...summary, id: 'new-preview' }, rows: [missing],
  });
  render(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" lightweight showSavedMissingRows />);
  await screen.findByText(/faltantes.csv · 1 faltantes/);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ver faltantes e histórico' })).toHaveAttribute('aria-expanded', 'false');
});

it('shows the saved durable preview and its declared quantity without expanding history or reuploading', async () => {
  vi.stubEnv('VITE_DURABLE_FILE_JOBS_V1', 'true');
  const ready = { ...summary, declared_missing_quantity: 27, missing_count: 19 };
  const receipt = { durable: true, job_id: 'prepare-1', kind: 'external_preview', state: 'queued', batch_id: 'batch-1', sector_id: 'sector-lsm' };
  service.loadExternalPackaging.mockResolvedValue({ ...base, durable_processing: true });
  service.previewExternalPackaging.mockResolvedValueOnce(receipt);
  getFileJob.mockImplementationOnce(async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, durable_processing: true, latest: ready });
    return { ...receipt, state: 'completed' };
  });

  render(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
  await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), selected);
  await userEvent.click(declaration());
  await userEvent.click(screen.getByRole('button', { name: 'Gerar prévia sem aplicar' }));

  expect(await screen.findByText(/CSV recebido\. Na fila/)).toBeVisible();
  const review = await screen.findByRole('button', { name: 'Revisar prévia' }, { timeout: 3000 });
  expect(screen.getByText('27 peças faltantes declaradas.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Ver faltantes e histórico' })).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(review);
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText('Prévia salva · faltantes.csv')).toBeVisible();
  expect(within(dialog).getByRole('button', { name: 'Aplicar relatório oficial' })).toBeDisabled();
  expect(service.readExternalPackagingFile).toHaveBeenCalledOnce();
  expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
});

it('queues the same validated durable preview for application with one click, even when it waits for PCP', async () => {
  const receipt = { durable: true, job_id: 'prepare-1', kind: 'external_preview', state: 'waiting_pcp', batch_id: 'batch-1', sector_id: 'sector-lsm' };
  const execution = { ...receipt, job_id: 'apply-1', kind: 'external', state: 'queued', resource_id: summary.id };
  service.loadExternalPackaging.mockResolvedValue({ ...base, durable_processing: true, waiting_pcp: true, metadata_only: true });
  service.previewExternalPackaging.mockResolvedValueOnce(receipt);
  getFileJob.mockImplementationOnce(async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, durable_processing: true, latest: summary });
    return { ...receipt, state: 'completed', resource_id: summary.id };
  }).mockResolvedValue(execution);
  service.confirmExternalPackaging.mockResolvedValue(execution);

  render(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" lightweight />);
  await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
  await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), selected);
  await userEvent.click(declaration());
  await userEvent.click(screen.getByRole('button', { name: 'Aplicar relatório oficial' }));

  expect(await screen.findByText(/A aplicação começa automaticamente/)).toBeVisible();
  await waitFor(() => expect(service.confirmExternalPackaging).toHaveBeenCalledExactlyOnceWith('import-1', '15924', 'sector-lsm'), { timeout: 4000 });
  expect(service.previewExternalPackaging).toHaveBeenCalledOnce();
  expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Revisar prévia' })).not.toBeInTheDocument();
}, 10_000);

it.each([
  ['conflito na prévia', { ...summary, can_apply: false, conflict_count: 1 }, /O relatório contém conflitos/],
  ['prévia substituída', { ...summary, id: 'another-import' }, /A conciliação ou o acesso ao lote mudou/],
])('não confirma automaticamente com %s', async (_case, latest, error) => {
  const receipt = { durable: true, job_id: 'prepare-1', kind: 'external_preview', state: 'queued', batch_id: 'batch-1', sector_id: 'sector-lsm' };
  service.previewExternalPackaging.mockResolvedValueOnce(receipt);
  getFileJob.mockImplementationOnce(async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest });
    return { ...receipt, state: 'completed', resource_id: summary.id };
  });
  render(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
  await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), selected);
  await userEvent.click(declaration());
  await userEvent.click(screen.getByRole('button', { name: 'Aplicar relatório oficial' }));
  expect(await within(screen.getByRole('dialog')).findByText(error, {}, { timeout: 4000 })).toBeVisible();
  expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
}, 10_000);

it('keeps the durable job failure visible after refreshing the panel', async () => {
  const receipt = { job_id: 'prepare-2', kind: 'external_preview', state: 'queued' };
  const failure = 'A composição do PCP mudou. Envie o relatório novamente.';
  service.loadExternalPackaging.mockResolvedValueOnce({ ...base, preparation: receipt });
  getFileJob.mockResolvedValueOnce({ ...receipt, state: 'failed', error: failure });

  render(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);

  expect(await screen.findByText(failure, {}, { timeout: 3000 })).toHaveAttribute('role', 'alert');
  await waitFor(() => expect(service.loadExternalPackaging).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('alert')).toHaveTextContent(failure);
  expect(screen.getByRole('button', { name: 'Conciliar faltantes por CSV' })).toBeEnabled();
});

it('shows file validation in the compact dialog and blocks application until reading finishes', async () => {
  let finishRead;
  service.readExternalPackagingFile.mockImplementationOnce(()=>new Promise(resolve=>{finishRead=resolve;}));
  render(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
  await userEvent.click(await screen.findByRole('button',{name:'Conciliar faltantes por CSV'}));
  const dialog=screen.getByRole('dialog');
  await userEvent.upload(within(dialog).getByLabelText('CSV de peças ainda não embaladas'),selected);
  expect(within(dialog).getByRole('progressbar',{name:'Lendo e validando o CSV'})).not.toHaveAttribute('aria-valuenow');
  expect(within(dialog).getByRole('button',{name:'Aplicar relatório oficial'})).toBeDisabled();
  expect(within(dialog).getByRole('button',{name:'Fechar'})).toBeDisabled();
  expect(service.previewExternalPackaging).not.toHaveBeenCalled();
  await act(async()=>finishRead(readResult));
  expect(within(dialog).queryByRole('progressbar')).not.toBeInTheDocument();
  expect(within(dialog).getByRole('button',{name:'Aplicar relatório oficial'})).toBeDisabled();
  expect(declaration()).not.toBeChecked();
});

describe('painel de faltantes de embalagem por arquivo', () => {
  it('mostra quantas reposições saíram da fila por conclusão no relatório oficial', async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, active: { ...summary, state: 'completed', replacement_completion_count: 2 } });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    expect(await screen.findByText(/concluída\(s\) pelo relatório oficial e retirada\(s\) da fila ativa/)).toHaveTextContent('2 reposição(ões)');
  });

  it('confere o progresso salvo após timeout e retoma o mesmo arquivo sem repetir a confirmação', async () => {
    const running = { ...summary, state: 'applying', processed: 1 };
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: running });
    service.applyExternalPackagingChunk.mockRejectedValueOnce(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }))
      .mockResolvedValueOnce({ ...running, state: 'completed', processed: 3 });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Retomar processamento' }));
    await waitFor(() => expect(service.applyExternalPackagingChunk).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(service.previewExternalPackaging).not.toHaveBeenCalled();
    expect(service.applyExternalPackagingChunk.mock.calls.every(([id]) => id === running.id)).toBe(true);
  });

  it('reconhece bloco confirmado quando a resposta se perdeu e evita uma nova aplicação', async () => {
    const running = { ...summary, state: 'applying', processed: 1 };
    const done = { ...summary, state: 'completed', processed: 3 };
    service.loadExternalPackaging.mockResolvedValueOnce({ ...base, latest: running }).mockResolvedValueOnce({ ...base, latest: running })
      .mockResolvedValue({ ...base, latest: done, active: done });
    service.applyExternalPackagingChunk.mockRejectedValueOnce(new Error('Failed to fetch'));
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Retomar processamento' }));
    await screen.findByText(/Relatório oficial aplicado:/);
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledOnce();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });
  it('shows lot/order products as pending with source quantities and keeps physical identities separate', async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, can_mutate: false,
      active: { ...summary, state: 'completed', declared_missing_quantity: 4, missing_count: 1, order_scope_missing_count: 3, external_missing_count: 3, outside_pcp_missing_count: 0 },
      rows: [{ piece_id: null, order_number: '146482', source_row: 48, source_machining: 'SORPIVO.0001107', source_description: 'PORTA PIVOTANTE 2167X710X30MM', source_customer: 'CLIENTE DO CSV', source_quantity: 3, match_method: 'order_scope', result: 'external_missing' }],
    });
    renderExpanded(<ExternalPackagingPanel batchId="batch-15926" sectorId="sector-lsm" />);
    expect(await screen.findByText('Arquivo vigente: faltantes.csv')).toBeInTheDocument();
    expect(screen.getByText('3 faltante(s) associados por lote + pedido')).toBeInTheDocument();
    expect(screen.getByText('Faltante do pedido · associado por lote + pedido')).toBeInTheDocument();
    expect(screen.getByText('Lote + pedido · vínculo do produto informado no CSV · linha 48')).toBeInTheDocument();
    expect(screen.getByText('Descrição no CSV: PORTA PIVOTANTE 2167X710X30MM')).toBeInTheDocument();
    expect(screen.getByText('Quantidade declarada na linha do CSV: 3')).toBeInTheDocument();
    expect(screen.getByText(/Os 4 faltantes declarados no arquivo/)).toBeInTheDocument();
    expect(screen.queryByText('Faltante fora do PCP · documentado')).not.toBeInTheDocument();
    expect(screen.getByText(/Rastreabilidade no LeoFlow:/)).toHaveTextContent('Não identificada');
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });

  it('keeps the empty panel visible after the server confirms read-only access', async () => {
    let finishLoad;
    service.loadExternalPackaging.mockImplementationOnce(() => new Promise(resolve => { finishLoad = resolve; }));
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    const panel=screen.getByRole('region',{name:'Conciliação de embalagem por CSV'});
    await act(async()=>{finishLoad({...base,can_mutate:false});});
    expect(screen.getByRole('region',{name:'Conciliação de embalagem por CSV'})).toBe(panel);
    expect(screen.getByText(/Seu perfil tem acesso de consulta/)).toBeInTheDocument();
    expect(screen.getByText('Nenhum arquivo de faltantes foi confirmado para este lote.')).toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'Conciliar faltantes por CSV'})).not.toBeInTheDocument();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });
  it('shows persisted missing pieces and original file to viewers without granting mutation controls', async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, can_mutate: false, active: { ...summary, state: 'completed' }, rows: [missing] });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    expect(await screen.findByText('Arquivo vigente: faltantes.csv')).toBeInTheDocument();
    expect(screen.getByText('00146377')).toHaveClass('font-bold');
    expect(screen.getByText(/000000000000750647100000002/)).toBeInTheDocument();
    expect(screen.getByText('Reposição solicitada')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Conciliar faltantes por CSV' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Baixar CSV original' }));
    expect(service.downloadExternalPackagingFile).toHaveBeenCalledWith('import-1', 'sector-lsm');
  });

  it('shows both source and current codes for a unique lot/order/Item match and counts exact versus compound matches', async () => {
    const matched = { ...summary, state: 'completed', exact_match_count: 1, compound_match_count: 1 };
    service.loadExternalPackaging.mockResolvedValue({ ...base, can_mutate: false, active: matched, rows: [
      { ...missing, traceability_code: '10001234', source_identifier: '000000000000750647100000002', source_machining: 'BASE.TESTE', match_method: 'order_item' },
      { ...missing, piece_id: 'piece-2', source_row: 3, traceability_code: '10005678', source_identifier: '10005678', match_method: 'barcode' },
    ] });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    expect(await screen.findByText('10001234')).toBeInTheDocument();
    expect(screen.getByText('000000000000750647100000002')).toBeInTheDocument();
    expect(screen.getByText('BASE.TESTE')).toBeInTheDocument();
    expect(screen.getByText('Lote + pedido + Item · linha 2')).toBeInTheDocument();
    expect(screen.getByText('Código de barras exato · linha 3')).toBeInTheDocument();
    expect(screen.getByText(/Peças associadas/)).toHaveTextContent('1 por código de barras · 1 por Lote + pedido + Item');
    expect(screen.getAllByText(/Código no CSV/)).toHaveLength(1);
  });

  it('shows source description and customer for a missing-list Item match without inventing a source barcode', async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, rows: [{ ...missing, source_identifier: '', source_machining: 'TRA01.000538836', source_description: 'CONTRA FRENTE GAVETA NA ORIGEM', source_customer: 'CLIENTE SINTÉTICO', match_method: 'order_item' }] });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    expect(await screen.findByText('TRA01.000538836')).toBeInTheDocument();
    expect(screen.getByText('Descrição no CSV: CONTRA FRENTE GAVETA NA ORIGEM')).toBeInTheDocument();
    expect(screen.getByText('Cliente no CSV: CLIENTE SINTÉTICO')).toBeInTheDocument();
    expect(screen.getByText('Lote + pedido + Item · linha 2')).toBeInTheDocument();
    expect(screen.queryByText(/Código no CSV:/)).not.toBeInTheDocument();
    expect(screen.getByText(missing.traceability_code)).toBeInTheDocument();
  });
  it.each(['order_item_group', 'order_spec_group'])('labels %s as quantity equivalence, separating source lines from missing pieces and physical identification', async matchMethod => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, active: { ...summary, state: 'completed', total: 10, source_row_count: 1, declared_missing_quantity: 3, missing_count: 3, completion_count: 7, exact_match_count: 0, compound_match_count: 0, group_match_count: 3 }, rows: [{ ...missing, source_identifier: '', source_machining: 'TRA01.000538836', source_quantity: 3, source_unit: 1, match_context: { group_population: 10, group_missing_requested: 3 }, match_method: matchMethod }] });
    renderExpanded(<ExternalPackagingPanel batchId="batch-group" sectorId="sector-lsm" />);
    expect(await screen.findByText('Quantidade por equivalência · linha 2')).toBeInTheDocument();
    expect(screen.getByText(/Peça vinculada ao grupo no LeoFlow:/)).toHaveTextContent(missing.traceability_code);
    expect(screen.getByText('Sem identificação física individual pelo código de barras.')).toBeInTheDocument();
    expect(screen.queryByText(/Rastreabilidade no LeoFlow:/)).not.toBeInTheDocument();
    expect(screen.getByText('Quantidade declarada na linha do CSV: 3')).toBeInTheDocument();
    expect(screen.getByText('Unidade alocada na linha: 1/3')).toBeInTheDocument();
    expect(screen.getByText('Grupo: 10 peças · 3 faltantes · 7 no complemento.')).toBeInTheDocument();
    expect(screen.getByText(/Arquivo:/)).toHaveTextContent('Arquivo: 1 linha · 3 peças faltantes declaradas.');
    expect(screen.getByText(/Peças associadas:/)).toHaveTextContent('3 por equivalência de quantidade');
  });

  it('enables server preview for a declared missing-list file without barcode using mapped Item, description and customer', async () => {
    const original = 'Lote (Número)\tPedido (Número)\tCliente - Razão social (Cliente)\tItem\tItem - Descrição (Item)\tQuantidade\n15921\t146389\tCLIENTE SINTÉTICO\tTRA01.000538836\tCONTRA FRENTE GAVETA\t1,0000';
    const parsedWithoutBarcode = decodeExternalCompletionCsv(new TextEncoder().encode(original));
    const chosen = new File([original], 'faltantes-sem-barcode.csv', { type: 'text/csv' });
    service.readExternalPackagingFile.mockResolvedValue({ parsed: parsedWithoutBarcode, mapping: parsedWithoutBarcode.mapping });
    service.loadExternalPackaging.mockResolvedValue({ ...base, lot_code: '15921' });
    renderExpanded(<ExternalPackagingPanel batchId="batch-15921" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), chosen);
    expect(await screen.findByText('Código de barras na origem / rastreabilidade (opcional)')).toBeInTheDocument();
    expect(screen.getByText('Item / código da peça na origem (opcional)')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Coluna: Código de barras na origem / rastreabilidade' })).toHaveValue('-1');
    expect(screen.getByRole('combobox', { name: 'Coluna: Descrição da peça na origem' })).toHaveValue('4');
    expect(screen.getByRole('combobox', { name: 'Coluna: Cliente na origem' })).toHaveValue('2');
    await userEvent.click(declaration());
    const previewButton = screen.getByRole('button', { name: 'Gerar prévia sem aplicar' });
    expect(previewButton).toBeEnabled();
    await userEvent.click(previewButton);
    expect(service.previewExternalPackaging).toHaveBeenCalledWith({ batchId: 'batch-15921', file: chosen, mapping: parsedWithoutBarcode.mapping }, 'sector-lsm');
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });
  it('accepts three declared missing pieces in one row and permits confirmation only after the server approves the equivalent group', async () => {
    const original = 'Lote;Pedido;Item;Quantidade;Descrição;Cliente\n15924;146389;TRA01.000538836;3,0000;PEÇA SINTÉTICA;CLIENTE SINTÉTICO';
    const parsedGroup = decodeExternalCompletionCsv(new TextEncoder().encode(original));
    const chosen = new File([original], 'grupo.csv', { type: 'text/csv' });
    const group = { ...summary, file_name: 'grupo.csv', total: 10, missing_count: 3, completion_count: 7, source_row_count: 1, declared_missing_quantity: 3, group_match_count: 3 };
    service.readExternalPackagingFile.mockResolvedValue({ parsed: parsedGroup, mapping: parsedGroup.mapping });
    service.previewExternalPackaging.mockResolvedValue(group);
    renderExpanded(<ExternalPackagingPanel batchId="batch-group" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), chosen);
    await userEvent.click(declaration());
    expect(screen.getByText(/grupo.csv · 1 registros/)).toHaveTextContent('3 peças faltantes declaradas');
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: group });
    await userEvent.click(screen.getByRole('button', { name: 'Gerar prévia sem aplicar' }));
    await screen.findByText('Prévia salva · grupo.csv');
    const confirm = screen.getByRole('button', { name: 'Aplicar relatório oficial' });
    expect(confirm).toBeEnabled();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });
  it('allows preview without barcode or Item when description and customer are mapped and populated', async () => {
    const original = 'Lote;Pedido;Descrição;Cliente;Quantidade\n15924;146389;PEÇA SINTÉTICA;CLIENTE SINTÉTICO;3';
    const parsedSpec = decodeExternalCompletionCsv(new TextEncoder().encode(original));
    const chosen = new File([original], 'grupo-por-produto.csv', { type: 'text/csv' });
    service.readExternalPackagingFile.mockResolvedValue({ parsed: parsedSpec, mapping: parsedSpec.mapping });
    renderExpanded(<ExternalPackagingPanel batchId="batch-spec" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), chosen);
    expect(await screen.findByText('Descrição da peça na origem (obrigatório sem código de barras e Item)')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Coluna: Código de barras na origem / rastreabilidade' })).toHaveValue('-1');
    expect(screen.getByRole('combobox', { name: 'Coluna: Item / código da peça na origem' })).toHaveValue('-1');
    await userEvent.click(declaration());
    const preview = screen.getByRole('button', { name: 'Gerar prévia sem aplicar' });
    expect(preview).toBeEnabled();
    await userEvent.click(preview);
    expect(service.previewExternalPackaging).toHaveBeenCalledWith({ batchId: 'batch-spec', file: chosen, mapping: parsedSpec.mapping }, 'sector-lsm');
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });
  it.each([['', 'CLIENTE'], ['PEÇA', '']])('blocks a code-free file if description or customer is blank: %s / %s', async (description, customer) => {
    const original = `Lote;Pedido;Descrição;Cliente;Quantidade\n15924;146389;${description};${customer};3`;
    const parsedSpec = decodeExternalCompletionCsv(new TextEncoder().encode(original));
    service.readExternalPackagingFile.mockResolvedValue({ parsed: parsedSpec, mapping: parsedSpec.mapping });
    renderExpanded(<ExternalPackagingPanel batchId="batch-spec" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), new File([original], 'incompleto.csv', { type: 'text/csv' }));
    await userEvent.click(declaration());
    expect(screen.getByRole('button', { name: 'Gerar prévia sem aplicar' })).toBeDisabled();
    expect(screen.getByText(/Informe o código de barras, o Item/)).toBeInTheDocument();
    expect(service.previewExternalPackaging).not.toHaveBeenCalled();
  });

  it('shows an unmatched source barcode only as CSV evidence when the backend repeats it in traceability_code', async () => {
    const sourceIdentifier = '146400000000750745900000002';
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: { ...summary, can_apply: false, invalid_count: 1 }, rows: [{
      piece_id: null, traceability_code: sourceIdentifier, source_identifier: sourceIdentifier,
      order_number: null, source_machining: 'BASE.TESTE', piece_name: null, source_row: 8,
      match_method: null, result: 'invalid', reason: 'Peça não identificada no lote selecionado.',
    }] });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    const sourceCode = await screen.findByText(sourceIdentifier);
    const row = sourceCode.closest('tr');
    expect(within(row).getByText('Pedido no LeoFlow não identificado')).toBeInTheDocument();
    expect(within(row).getByText('Não identificada').closest('p')).toHaveTextContent('Rastreabilidade no LeoFlow: Não identificada');
    expect(sourceCode.closest('p')).toHaveTextContent(`Código no CSV: ${sourceIdentifier}`);
    expect(within(row).getAllByText(sourceIdentifier)).toHaveLength(1);
    expect(within(row).queryByText('146400')).not.toBeInTheDocument();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });

  it('explains unique compound matching and blocks a preview with ambiguous Item or unknown pieces', async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: {
      ...summary, can_apply: false, invalid_count: 2, exact_match_count: 0, compound_match_count: 1,
      errors: ['Mais de uma peça corresponde ao mesmo lote, pedido e Item.', 'Item sem correspondência no lote selecionado.'],
    } });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Revisar prévia' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/lote \+ pedido existentes bastam para aceitar a linha/)).toBeInTheDocument();
    expect(within(dialog).getByText('Mais de uma peça corresponde ao mesmo lote, pedido e Item.')).toBeInTheDocument();
    expect(within(dialog).getByText('Item sem correspondência no lote selecionado.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Aplicar relatório oficial' })).toBeDisabled();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });

  it('validates and applies an official complete missing list in one action after declaration', async () => {
    const onApplied = vi.fn();
    const completed = { ...summary, state: 'completed', processed: 3 };
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" onApplied={onApplied} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/lote inteiro/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Não gera leitura fictícia/)).toBeInTheDocument();
    await userEvent.upload(within(dialog).getByLabelText('CSV de peças ainda não embaladas'), selected);
    const apply = within(dialog).getByRole('button', { name: 'Aplicar relatório oficial' });
    expect(apply).toBeDisabled();
    expect(service.previewExternalPackaging).not.toHaveBeenCalled();
    await userEvent.click(declaration());
    service.loadExternalPackaging
      .mockResolvedValueOnce({ ...base, latest: summary, rows: [missing] })
      .mockResolvedValue({ ...base, active: completed, latest: completed, rows: [missing] });
    expect(apply).toBeEnabled();
    expect(screen.queryByLabelText('Confirmação do lote')).not.toBeInTheDocument();
    await userEvent.click(apply);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(service.previewExternalPackaging).toHaveBeenCalledWith({ batchId: 'batch-1', file: selected, mapping: parsed.mapping }, 'sector-lsm');
    expect(service.confirmExternalPackaging).toHaveBeenCalledExactlyOnceWith('import-1', '15924', 'sector-lsm');
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledExactlyOnceWith('import-1', 'sector-lsm');
    expect(onApplied).toHaveBeenCalledOnce();
    expect(await screen.findByText('Arquivo vigente: faltantes.csv')).toBeInTheDocument();
    expect(screen.getByText('Peças concluídas no complemento').closest('div')).toHaveTextContent('2');
    expect(screen.getByRole('status')).toHaveTextContent('Relatório oficial aplicado: 2 peças do complemento concluídas até Embalagem. Os 1 faltantes declarados no arquivo não receberam baixa');
  });

  it('applies a persisted valid preview with declaration and one click, without reupload or another preview', async () => {
    const completed = { ...summary, state: 'completed', processed: 3 };
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: summary });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Revisar prévia' }));
    const apply = screen.getByRole('button', { name: 'Aplicar relatório oficial' });
    expect(apply).toBeDisabled();
    await userEvent.click(declaration());
    service.loadExternalPackaging
      .mockResolvedValueOnce({ ...base, latest: summary })
      .mockResolvedValue({ ...base, latest: completed, active: completed });
    await userEvent.click(apply);
    expect(await screen.findByText('Arquivo vigente: faltantes.csv')).toBeInTheDocument();
    expect(service.previewExternalPackaging).not.toHaveBeenCalled();
    expect(service.confirmExternalPackaging).toHaveBeenCalledExactlyOnceWith('import-1', '15924', 'sector-lsm');
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledOnce();
  });

  it('prevents duplicate clicks and does not confirm a preview returned after the lot scope changes', async () => {
    let finishPreview;
    service.previewExternalPackaging.mockImplementation(() => new Promise(resolve => { finishPreview = resolve; }));
    const onApplied = vi.fn();
    const { rerender } = renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" onApplied={onApplied} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), selected);
    await userEvent.click(declaration());
    await userEvent.dblClick(screen.getByRole('button', { name: 'Aplicar relatório oficial' }));
    expect(service.previewExternalPackaging).toHaveBeenCalledOnce();
    service.loadExternalPackaging.mockResolvedValue({ ...base, lot_code: '15925' });
    rerender(<ExternalPackagingPanel batchId="batch-2" sectorId="sector-lsm" onApplied={onApplied} />);
    await act(async () => { finishPreview(summary); });
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
    expect(onApplied).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('recognizes an identical already accepted report without confirming or applying it again', async () => {
    const completed = { ...summary, state: 'completed', processed: 3 };
    const newer = { ...summary, id: 'different-preview', file_name: 'outro.csv' };
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: newer, active: completed });
    service.previewExternalPackaging.mockResolvedValue(completed);
    const onApplied = vi.fn();
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" onApplied={onApplied} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), selected);
    await userEvent.click(declaration());
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar relatório oficial' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(service.previewExternalPackaging).toHaveBeenCalledOnce();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
    expect(onApplied).toHaveBeenCalledOnce();
    expect(screen.getByText('Arquivo vigente: faltantes.csv')).toBeInTheDocument();
  });

  it('accepts the original lot of the Promob file on a rework order', async () => {
    const original = 'Lote;Pedido;Item;Quantidade\n15924;146389;TRA01.000538836;1';
    const parsedOriginal = decodeExternalCompletionCsv(new TextEncoder().encode(original));
    service.readExternalPackagingFile.mockResolvedValue({ parsed: parsedOriginal, mapping: parsedOriginal.mapping });
    service.loadExternalPackaging.mockResolvedValue({ ...base, lot_code: '15924-AT1' });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), new File([original], 'assistencia.csv', { type: 'text/csv' }));
    await userEvent.click(declaration());
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar relatório oficial' }));
    await waitFor(() => expect(service.previewExternalPackaging).toHaveBeenCalledOnce());
  });

  it('blocks an official report mapped to another lot before any preview or operational effect', async () => {
    const original = 'Lote;Pedido;Item;Quantidade\n15925;146389;TRA01.000538836;1';
    const parsedWrongLot = decodeExternalCompletionCsv(new TextEncoder().encode(original));
    service.readExternalPackagingFile.mockResolvedValue({ parsed: parsedWrongLot, mapping: parsedWrongLot.mapping });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), new File([original], 'outro-lote.csv', { type: 'text/csv' }));
    await userEvent.click(declaration());
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar relatório oficial' }));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('O lote do arquivo deve ser 15924. Nenhuma baixa foi aplicada.');
    expect(service.previewExternalPackaging).not.toHaveBeenCalled();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
  });

  it('keeps a conflicting automatic server preview for review and never confirms or applies it', async () => {
    const conflict = { ...summary, can_apply: false, conflict_count: 1, errors: ['Peça já embalada consta na lista de faltantes.'] };
    service.previewExternalPackaging.mockResolvedValue(conflict);
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), selected);
    await userEvent.click(declaration());
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: conflict });
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar relatório oficial' }));
    expect(await screen.findByText('Prévia salva · faltantes.csv')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Aplicar relatório oficial' })).toBeDisabled();
    expect(screen.getAllByText(/O relatório contém conflitos ou linhas inválidas/)).not.toHaveLength(0);
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
  });

  it.each([
    ['permission revoked', { ...base, can_mutate: false, latest: summary }],
    ['lot changed', { ...base, lot_code: '15925', latest: summary }],
    ['preview replaced', { ...base, latest: { ...summary, id: 'new-preview' } }],
  ])('does not apply a saved preview if the fresh server scope changes: %s', async (_description, fresh) => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: summary });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Revisar prévia' }));
    await userEvent.click(declaration());
    service.loadExternalPackaging.mockResolvedValue(fresh);
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar relatório oficial' }));
    await waitFor(() => expect(screen.getAllByText('A conciliação ou o acesso ao lote mudou. Atualize e revise o relatório antes de aplicar.')).not.toHaveLength(0));
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
  });

  it('honors conflicts returned by a fresh saved-preview read instead of trusting the earlier approval', async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: summary });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Revisar prévia' }));
    await userEvent.click(declaration());
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: { ...summary, can_apply: false, conflict_count: 1 } });
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar relatório oficial' }));
    await waitFor(() => expect(screen.getAllByText(/O relatório contém conflitos ou linhas inválidas/)).not.toHaveLength(0));
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
  });

  it('reuses the saved validated report after a confirmation failure and only applies after a successful retry', async () => {
    const onApplied = vi.fn();
    service.confirmExternalPackaging.mockRejectedValueOnce(new Error('Confirmação indisponível.'));
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" onApplied={onApplied} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), selected);
    await userEvent.click(declaration());
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: summary });
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar relatório oficial' }));
    await waitFor(() => expect(screen.getAllByText('Confirmação indisponível.')).not.toHaveLength(0));
    expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
    expect(onApplied).not.toHaveBeenCalled();
    const completed = { ...summary, state: 'completed', processed: 3 };
    service.loadExternalPackaging
      .mockResolvedValueOnce({ ...base, latest: summary })
      .mockResolvedValue({ ...base, latest: completed, active: completed });
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar relatório oficial' }));
    await screen.findByText('Arquivo vigente: faltantes.csv');
    expect(service.previewExternalPackaging).toHaveBeenCalledOnce();
    expect(service.confirmExternalPackaging).toHaveBeenCalledTimes(2);
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledOnce();
    expect(onApplied).toHaveBeenCalledOnce();
  });

  it('refuses confirmation of a saved preview after selecting a new local file or changing mapping', async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: summary });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Revisar prévia' }));
    expect(screen.getByRole('button', { name: 'Aplicar relatório oficial' })).toBeInTheDocument();
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), selected);
    await screen.findByText(/faltantes.csv · 1 registros/);
    expect(screen.getByRole('button', { name: 'Aplicar relatório oficial' })).toBeDisabled();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });

  it('shows invalid source rows and prevents server preview for duplicates', async () => {
    const duplicateParsed = decodeExternalCompletionCsv(new TextEncoder().encode('Lote;Pedido;Código de barras;Quantidade\n15924;1;001;1\n15924;2;001;1'));
    service.readExternalPackagingFile.mockResolvedValue({ parsed: duplicateParsed, mapping: duplicateParsed.mapping });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), selected);
    await userEvent.click(declaration());
    expect(await screen.findByText('2 linha(s) precisam de correção. Nenhuma baixa será confirmada.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gerar prévia sem aplicar' })).toBeDisabled();
    expect(service.previewExternalPackaging).not.toHaveBeenCalled();
  });

  it('blocks server conflicts instead of treating them as a completed import', async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: { ...summary, can_apply: false, conflict_count: 1, errors: ['Peça já embalada consta na lista de faltantes.'] } });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Revisar prévia' }));
    expect(screen.getByText('Peça já embalada consta na lista de faltantes.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Aplicar relatório oficial' })).toBeDisabled();
  });

  it('resumes a saved partial operation and reports a failure without retrying or claiming completion', async () => {
    const onApplied = vi.fn();
    const applying = { ...summary, state: 'applying', processed: 1 };
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: applying });
    service.applyExternalPackagingChunk.mockRejectedValue(new Error('Conexão interrompida.'));
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" onApplied={onApplied} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Retomar processamento' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Conexão interrompida.*permanece salvo/);
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledOnce();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(onApplied).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Retomar processamento' })).toBeEnabled();
  });

  it('stops a non-progressing chunk loop instead of issuing unlimited mutation calls', async () => {
    const applying = { ...summary, state: 'applying', processed: 1 };
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: applying });
    service.applyExternalPackagingChunk.mockResolvedValue(applying);
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Retomar processamento' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('processamento não avançou');
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledOnce();
  });

  it('continues confirmed chunks after leaving the consultation page and exposes progress on return', async () => {
    const onApplied = vi.fn();
    const applying = { ...summary, state: 'applying', processed: 1 };
    let finishChunk;
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: applying });
    service.applyExternalPackagingChunk.mockImplementationOnce(() => new Promise(resolve => { finishChunk = resolve; }))
      .mockResolvedValue({ ...applying, state: 'completed', processed: 3 });
    const { unmount } = renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" onApplied={onApplied} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Retomar processamento' }));
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledOnce();
    unmount();
    await act(async () => finishChunk({ ...applying, processed: 2 }));
    await waitFor(() => expect(service.applyExternalPackagingChunk).toHaveBeenCalledTimes(2));
    expect(onApplied).not.toHaveBeenCalled();
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: { ...applying, state: 'completed', processed: 3 }, active: { ...applying, state: 'completed', processed: 3 } });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" onApplied={onApplied} />);
    expect(await screen.findByText('Arquivo vigente: faltantes.csv')).toBeInTheDocument();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledTimes(2);
  });

  it('starts an explicitly confirmed job even when its confirmation response arrives after route navigation', async () => {
    let confirm;
    const onApplied = vi.fn();
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: summary });
    service.confirmExternalPackaging.mockImplementationOnce(() => new Promise(resolve => { confirm = resolve; }));
    const page = renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" onApplied={onApplied} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Revisar prévia' }));
    await userEvent.click(declaration());
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar relatório oficial' }));
    expect(service.confirmExternalPackaging).toHaveBeenCalledOnce();
    page.unmount();
    await act(async () => confirm({ ...summary, state: 'applying' }));
    await waitFor(() => expect(service.applyExternalPackagingChunk).toHaveBeenCalledOnce());
    expect(onApplied).not.toHaveBeenCalled();
  });

  it('pauses the confirmed runner when the account permission scope changes instead of applying the next chunk', async () => {
    let finish;
    const onApplied = vi.fn();
    const applying = { ...summary, state: 'applying', processed: 1 };
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: applying });
    service.applyExternalPackagingChunk.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const page = renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" onApplied={onApplied} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Retomar processamento' }));
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledOnce();
    job.user = { ...job.user, permission_version: 2 };
    job.context = { ...job.context, generation: job.context.generation + 1 };
    page.rerender(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" onApplied={onApplied} />);
    await act(async () => finish({ ...applying, processed: 2 }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Retomar processamento' })).toBeEnabled());
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledOnce();
    expect(onApplied).not.toHaveBeenCalled();
  });

  it('runs confirmed imports for different batches concurrently', async () => {
    const applyingA = { ...summary, id: 'import-a', state: 'applying', processed: 1 };
    const applyingB = { ...summary, id: 'import-b', state: 'applying', processed: 1 };
    const finish = {};
    service.loadExternalPackaging.mockImplementation(batch => Promise.resolve({ ...base, latest: batch === 'batch-a' ? applyingA : applyingB }));
    service.applyExternalPackagingChunk.mockImplementation(id => new Promise(resolve => { finish[id] = resolve; }));
    render(<><div data-testid="batch-a"><ExternalPackagingPanel batchId="batch-a" sectorId="sector-lsm" /></div><div data-testid="batch-b"><ExternalPackagingPanel batchId="batch-b" sectorId="sector-lsm" /></div></>);
    const a = within(screen.getByTestId('batch-a')), b = within(screen.getByTestId('batch-b'));
    await userEvent.click(await a.findByRole('button', { name: 'Retomar processamento' }));
    await userEvent.click(await b.findByRole('button', { name: 'Retomar processamento' }));
    expect(service.applyExternalPackagingChunk.mock.calls.map(([id]) => id)).toEqual(['import-a', 'import-b']);
    await act(async () => { finish['import-a']({ ...applyingA, state: 'completed', processed: 3 }); finish['import-b']({ ...applyingB, state: 'completed', processed: 3 }); });
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledTimes(2);
  });

  it('requires a concrete interruption confirmation and retains applied effects and the previous active file', async () => {
    const applying = { ...summary, state: 'applying', processed: 1 };
    const active = { ...summary, id: 'prior-import', file_name: 'anterior.csv', state: 'completed', processed: 3 };
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: applying, active });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Interromper restante' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Foram processadas 1 de 3 peças/)).toBeInTheDocument();
    expect(within(dialog).getByText(/não desfaz os blocos aplicados/)).toBeInTheDocument();
    expect(within(dialog).getByText(/CSV original e o histórico serão preservados/)).toBeInTheDocument();
    expect(service.stopExternalPackaging).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Voltar' }));
    expect(service.stopExternalPackaging).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Interromper restante' }));
    const stopped = { ...summary, state: 'stopped', processed: 1 };
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: stopped, active, history: [stopped, active] });
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar interrupção' }));
    expect(await screen.findByText(/Conciliação interrompida após 1 de 3 peças/)).toBeInTheDocument();
    expect(service.stopExternalPackaging).toHaveBeenCalledWith('import-1', 'sector-lsm');
    expect(service.stopExternalPackaging).toHaveBeenCalledOnce();
    expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(screen.getByText('Arquivo vigente: anterior.csv')).toBeInTheDocument();
    expect(screen.getByText(/Interrompida · efeitos aplicados preservados/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conciliar faltantes por CSV' })).toBeEnabled();
  });

  it('pauses scheduling after the current chunk before allowing the user to interrupt remaining chunks', async () => {
    const applying = { ...summary, state: 'applying', processed: 1 };
    let finishChunk;
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: applying });
    service.applyExternalPackagingChunk.mockImplementation(() => new Promise(resolve => { finishChunk = resolve; }));
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Retomar processamento' }));
    await userEvent.click(screen.getByRole('button', { name: 'Interromper restante' }));
    expect(screen.getByRole('button', { name: 'Confirmar interrupção' })).toBeDisabled();
    expect(screen.getByText(/Nenhum novo bloco será iniciado/)).toBeInTheDocument();
    finishChunk({ ...applying, processed: 2 });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirmar interrupção' })).toBeEnabled());
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledOnce();
    expect(service.stopExternalPackaging).not.toHaveBeenCalled();
  });

  it('pages retained missing rows without omitting later rows', async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, active: { ...summary, state: 'completed' }, rows: [missing], has_more: true });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Ver mais faltantes' }));
    const next = await screen.findByRole('button', { name: 'Próxima' });
    service.loadExternalPackaging.mockResolvedValue({ ...base, active: { ...summary, state: 'completed' }, rows: [{ ...missing, source_row: 102, traceability_code: 'FINAL-001' }], has_more: false });
    await userEvent.click(next);
    expect(await screen.findByText(/FINAL-001/)).toBeInTheDocument();
    expect(service.loadExternalPackaging).toHaveBeenLastCalledWith('batch-1', 'sector-lsm', undefined, 100);
    expect(screen.getByRole('button', { name: 'Próxima' })).toBeDisabled();
  });

  it('keeps saved preview counts visible while initially showing only three missing pieces', async () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({ ...missing, piece_id: `piece-${index + 1}`, source_row: index + 2, piece_name: `PRODUTO ${index + 1}` }));
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: { ...summary, total: 2103, missing_count: 7, completion_count: 2096 }, rows });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    const expand = await screen.findByRole('button', { name: 'Ver mais faltantes' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(expand.getAttribute('aria-controls'))).toContainElement(screen.getByRole('table'));
    expect(screen.getAllByRole('row')).toHaveLength(4);
    expect(screen.getByText('PRODUTO 1')).toBeInTheDocument();
    expect(screen.queryByText('PRODUTO 4')).not.toBeInTheDocument();
    expect(screen.getByText('Peças faltantes no CSV').closest('div')).toHaveTextContent('7');
    expect(screen.getByText('Peças candidatas à baixa').closest('div')).toHaveTextContent('2.096');
    expect(screen.getByText('Exibindo 1–3 unidades ou pendências da conciliação · há mais resultados')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Próxima' })).not.toBeInTheDocument();
    await userEvent.click(expand);
    expect(screen.getByRole('button', { name: 'Recolher faltantes' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('row')).toHaveLength(8);
    expect(screen.getByText('PRODUTO 7')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Recolher faltantes' }));
    expect(screen.queryByText('PRODUTO 7')).not.toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(4);
    expect(service.loadExternalPackaging).toHaveBeenCalledOnce();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
  });

  it('loads later pages only on demand and returns to the first three pieces when collapsed', async () => {
    const rows = Array.from({ length: 100 }, (_, index) => ({ ...missing, piece_id: `piece-${index + 1}`, source_row: index + 2, piece_name: `PRODUTO ${index + 1}` }));
    const first = { ...base, active: { ...summary, state: 'completed', missing_count: 101 }, rows, has_more: true };
    service.loadExternalPackaging.mockResolvedValue(first);
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Ver mais faltantes' }));
    expect(screen.getByText('PRODUTO 100')).toBeInTheDocument();
    expect(service.loadExternalPackaging).toHaveBeenCalledOnce();
    service.loadExternalPackaging.mockResolvedValue({ ...first, rows: [{ ...missing, source_row: 102, piece_name: 'PRODUTO 101' }], has_more: false });
    await userEvent.click(screen.getByRole('button', { name: 'Próxima' }));
    expect(await screen.findByText('PRODUTO 101')).toBeInTheDocument();
    expect(screen.getByText('Exibindo 101–101 unidades ou pendências da conciliação')).toBeInTheDocument();
    expect(service.loadExternalPackaging).toHaveBeenLastCalledWith('batch-1', 'sector-lsm', undefined, 100);
    service.loadExternalPackaging.mockResolvedValue(first);
    await userEvent.click(screen.getByRole('button', { name: 'Recolher faltantes' }));
    expect(await screen.findByText('PRODUTO 1')).toBeInTheDocument();
    expect(screen.queryByText('PRODUTO 4')).not.toBeInTheDocument();
    expect(screen.queryByText('PRODUTO 101')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ver mais faltantes' })).toHaveAttribute('aria-expanded', 'false');
    expect(service.loadExternalPackaging).toHaveBeenLastCalledWith('batch-1', 'sector-lsm', undefined, 0);
  });

  it('reloads persisted rows with a compact initial view and resets expansion when changing lots', async () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({ ...missing, piece_id: `piece-${index + 1}`, source_row: index + 2, piece_name: `PRODUTO ${index + 1}` }));
    service.loadExternalPackaging.mockResolvedValue({ ...base, active: { ...summary, state: 'completed' }, rows });
    const { rerender } = renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Ver mais faltantes' }));
    expect(screen.getByText('PRODUTO 7')).toBeInTheDocument();
    rerender(<ExternalPackagingPanel batchId="batch-2" sectorId="sector-lsm" />);
    expect(await screen.findByRole('button', { name: 'Ver mais faltantes' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('PRODUTO 7')).not.toBeInTheDocument();
    expect(screen.getByText('PRODUTO 1')).toBeInTheDocument();
    expect(service.readExternalPackagingFile).not.toHaveBeenCalled();
  });

  it('does not add expansion or pagination controls when the retained result fits in the compact view', async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, active: { ...summary, state: 'completed' }, rows: [missing] });
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByText('Exibindo 1–1 unidades ou pendências da conciliação')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ver mais faltantes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Próxima' })).not.toBeInTheDocument();
  });

  it('reports scoped persisted data to the parent and clears its selection after a failed refresh', async () => {
    const selection = { import_id: 'import-1', missing_piece_ids: ['piece-1'], missing_count: 1 };
    const result = { ...base, active: { ...summary, state: 'completed' }, rows: [missing], selection };
    const onDataLoaded = vi.fn();
    service.loadExternalPackaging.mockResolvedValue(result);
    const { rerender } = renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" onDataLoaded={onDataLoaded} />);
    await screen.findByRole('table');
    expect(onDataLoaded).toHaveBeenNthCalledWith(1, null);
    expect(onDataLoaded).toHaveBeenLastCalledWith(result);
    const nextCallback = vi.fn();
    rerender(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" onDataLoaded={nextCallback} />);
    expect(service.loadExternalPackaging).toHaveBeenCalledOnce();
    service.loadExternalPackaging.mockRejectedValue(new Error('Consulta indisponível.'));
    await userEvent.click(screen.getByRole('button', { name: 'Atualizar conciliação de embalagem' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Consulta indisponível.');
    expect(nextCallback).toHaveBeenLastCalledWith(null);
    expect(onDataLoaded).toHaveBeenCalledTimes(2);
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });

  it('reloads persisted data for a new refresh token without resetting the upload draft or declaration', async () => {
    const onDataLoaded = vi.fn();
    const original = { ...base, batch_id: 'batch-1', active: { ...summary, state: 'completed' }, rows: [missing] };
    const updated = { ...original, active: { ...original.active, id: 'import-2', file_name: 'faltantes-atualizados.csv' }, rows: [{ ...missing, traceability_code: 'ATUALIZADO-002' }] };
    service.loadExternalPackaging.mockResolvedValue(original);
    const { rerender } = renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" refreshToken={0} onDataLoaded={onDataLoaded} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), selected);
    await userEvent.click(declaration());
    expect(screen.getByRole('button', { name: 'Gerar prévia sem aplicar' })).toBeEnabled();
    service.loadExternalPackaging.mockResolvedValue(updated);
    rerender(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" refreshToken={1} onDataLoaded={onDataLoaded} />);
    await waitFor(() => expect(onDataLoaded).toHaveBeenLastCalledWith(updated));
    expect(service.loadExternalPackaging).toHaveBeenCalledTimes(2);
    expect(service.loadExternalPackaging).toHaveBeenLastCalledWith('batch-1', 'sector-lsm', expect.any(AbortSignal), 0);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(declaration()).toBeChecked();
    expect(screen.getByText(/faltantes.csv · 1 registros/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gerar prévia sem aplicar' })).toBeEnabled();
    rerender(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" refreshToken={1} onDataLoaded={onDataLoaded} />);
    expect(service.loadExternalPackaging).toHaveBeenCalledTimes(2);
    expect(service.previewExternalPackaging).not.toHaveBeenCalled();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });

  it('ignores a refresh response from the previous lot after the consultation scope changes', async () => {
    const onDataLoaded = vi.fn();
    const original = { ...base, batch_id: 'batch-1', active: { ...summary, state: 'completed' }, rows: [missing] };
    const changed = { ...base, batch_id: 'batch-2', lot_code: '15925', active: { ...summary, id: 'import-2', state: 'completed', file_name: 'novo-lote.csv' }, rows: [{ ...missing, traceability_code: 'NOVO-LOTE-002' }] };
    const stale = { ...original, rows: [{ ...missing, traceability_code: 'REFRESH-LOTE-ANTERIOR' }] };
    let finishOldRefresh;
    service.loadExternalPackaging.mockResolvedValue(original);
    const { rerender } = renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" refreshToken={0} onDataLoaded={onDataLoaded} />);
    await screen.findByText('Arquivo vigente: faltantes.csv');
    service.loadExternalPackaging.mockImplementationOnce(() => new Promise(resolve => { finishOldRefresh = resolve; }));
    rerender(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" refreshToken={1} onDataLoaded={onDataLoaded} />);
    await waitFor(() => expect(service.loadExternalPackaging).toHaveBeenCalledTimes(2));
    service.loadExternalPackaging.mockResolvedValue(changed);
    rerender(<ExternalPackagingPanel batchId="batch-2" sectorId="sector-lsm" refreshToken={1} onDataLoaded={onDataLoaded} />);
    expect(await screen.findByText('NOVO-LOTE-002')).toBeInTheDocument();
    await act(async () => { finishOldRefresh(stale); });
    expect(onDataLoaded).toHaveBeenLastCalledWith(changed);
    expect(onDataLoaded).not.toHaveBeenCalledWith(stale);
    expect(screen.queryByText('REFRESH-LOTE-ANTERIOR')).not.toBeInTheDocument();
    expect(screen.getByText('Arquivo vigente: novo-lote.csv')).toBeInTheDocument();
    expect(service.loadExternalPackaging).toHaveBeenCalledTimes(3);
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });

  it('keeps a confirmed chunk operation running when a controlled read refresh arrives', async () => {
    const applying = { ...summary, state: 'applying', processed: 1 };
    const finished = { ...summary, state: 'completed', processed: 3 };
    const onApplied = vi.fn();
    let finishChunk;
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: applying });
    service.applyExternalPackagingChunk
      .mockImplementationOnce(() => new Promise(resolve => { finishChunk = resolve; }))
      .mockResolvedValue(finished);
    const { rerender } = renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" refreshToken={0} onApplied={onApplied} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Retomar processamento' }));
    rerender(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" refreshToken={1} onApplied={onApplied} />);
    await waitFor(() => expect(service.loadExternalPackaging).toHaveBeenCalledTimes(3));
    expect(screen.getByRole('button', { name: 'Retomar processamento' })).toBeDisabled();
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledTimes(1);
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: finished, active: finished });
    await act(async () => { finishChunk({ ...applying, processed: 2 }); });
    expect(await screen.findByText('Arquivo vigente: faltantes.csv')).toBeInTheDocument();
    expect(service.applyExternalPackagingChunk).toHaveBeenCalledTimes(2);
    expect(onApplied).toHaveBeenCalledOnce();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });

  it('replaces an earlier locally created preview summary with a newer persisted preview on refresh', async () => {
    const { rerender } = renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" refreshToken={0} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
    await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), selected);
    await userEvent.click(declaration());
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: summary, rows: [missing] });
    await userEvent.click(screen.getByRole('button', { name: 'Gerar prévia sem aplicar' }));
    await screen.findByText('Prévia salva · faltantes.csv');
    await userEvent.click(screen.getByRole('button', { name: 'Fechar', exact: true }));
    const newer = { ...summary, id: 'import-newer', file_name: 'faltantes-mais-recentes.csv', missing_count: 2, completion_count: 1 };
    service.loadExternalPackaging.mockResolvedValue({ ...base, latest: newer, rows: [missing] });
    rerender(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" refreshToken={1} />);
    expect(await screen.findByText('Prévia salva: faltantes-mais-recentes.csv. Nenhuma baixa desta prévia foi aplicada.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Revisar prévia' }));
    expect(screen.getByText('Prévia salva · faltantes-mais-recentes.csv')).toBeInTheDocument();
    expect(declaration()).not.toBeChecked();
    expect(screen.queryByLabelText('Confirmação do lote')).not.toBeInTheDocument();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });

  it('does not retain a previous lot file or preview after switching lot scope', async () => {
    service.loadExternalPackaging.mockResolvedValue({ ...base, active: { ...summary, state: 'completed' }, rows: [missing] });
    const { rerender } = renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await screen.findByText('Arquivo vigente: faltantes.csv');
    service.loadExternalPackaging.mockResolvedValue({ ...base, lot_code: '15925' });
    rerender(<ExternalPackagingPanel batchId="batch-2" sectorId="sector-lsm" />);
    await screen.findByText('Nenhum arquivo de faltantes foi confirmado para este lote.');
    expect(screen.queryByText(/000000000000750647100000002/)).not.toBeInTheDocument();
  });

  it('exposes the purpose-specific permission separately and retains unrelated permissions', () => {
    const onChange = vi.fn();
    render(<ExternalPackagingPermissionPanel permissions={{ view_order_consultation: true }} onChange={onChange} />);
    const checkbox = screen.getByRole('checkbox', { name: /Conciliar faltantes, confirmar baixas externas/ });
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(onChange).toHaveBeenCalledWith({ view_order_consultation: true, manage_external_packaging: true });
  });
  it.each(['operator', 'supervisor', 'quality_manager', 'manager', 'admin'])('shows CSV access as automatic for %s despite an old false flag', role => {
    const onChange = vi.fn();
    render(<ExternalPackagingPermissionPanel role={role} permissions={{ manage_external_packaging: false }} onChange={onChange} />);
    const checkbox = screen.getByRole('checkbox', { name: /Conciliar faltantes, confirmar baixas externas/ });
    expect(checkbox).toBeChecked();
    expect(checkbox).toBeDisabled();
    expect(screen.getByText(/Disponível automaticamente para este perfil operacional/)).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
  it('resolves a persisted unmatched row without changing the CSV and requires a fresh explicit application', async () => {
    const pending={source_row:18,source_machining:'ACABADO-1',source_description:'PORTA MONTADA',order_number:'146400'};
    const invalid={...summary,invalid_count:1,can_apply:false};
    service.loadExternalPackaging.mockResolvedValue({...base,latest:invalid,pending_rows:[pending]});
    service.loadExternalPackagingResolution.mockResolvedValue({...pending,candidates:[{root_piece_id:'root-1',traceability_code:'10096201',machining_code:'COMP-1',piece_name:'PAINEL DA PORTA',material:'MDF TESTE'}]});
    service.resolveExternalPackaging.mockResolvedValue({...summary,id:'resolved-1'});
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button',{name:'Revisar prévia'}));
    fireEvent.change(screen.getByLabelText('Pendência para revisar'),{target:{value:'18'}});
    await screen.findByRole('checkbox',{name:/10096201/});
    expect(service.loadExternalPackagingResolution).toHaveBeenCalledWith('import-1',18,'sector-lsm',expect.any(AbortSignal));
    const save=screen.getByRole('button',{name:'Salvar decisão e recalcular prévia'});
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox',{name:/10096201/}));
    await userEvent.type(screen.getByLabelText('Justificativa da decisão'),'Composição conferida no pedido real');
    service.loadExternalPackaging.mockResolvedValue({...base,latest:{...summary,id:'resolved-1'},pending_rows:[]});
    await userEvent.click(save);
    await waitFor(()=>expect(service.resolveExternalPackaging).toHaveBeenCalledWith({importId:'import-1',sourceRow:18,mode:'components',rootPieceIds:['root-1'],reason:'Composição conferida no pedido real'},'sector-lsm'));
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
    expect(service.previewExternalPackaging).not.toHaveBeenCalled();
    await waitFor(()=>expect(screen.queryByLabelText('Pendência para revisar')).not.toBeInTheDocument());
  });

  it('shows the customer divergence and accepts it only with a supervisor or administrator password, then recalculates without applying', async () => {
    const divergent={...summary,invalid_count:2,can_apply:false,customer_divergence_count:2,errors:['Cliente divergente da origem da peça física.']};
    const row=(sourceRow,code)=>({source_row:sourceRow,order_number:'148132',traceability_code:code,source_machining:code,source_description:'TAMPO',source_customer:'JCA PLANEJADOS LTDA',pcp_customer:'MARIA NEQUICIANE SILVA DE FARIA'});
    service.loadExternalPackaging.mockResolvedValue({...base,latest:divergent});
    service.loadExternalPackagingCustomerDivergences.mockResolvedValue({import_id:'import-1',rows:[row(12,'TAMB01.00014505'),row(13,'TAMB01.00014506')]});
    service.authorizeExternalPackagingCustomerDivergence.mockResolvedValue({authorized_count:2,authorized_role:'supervisor'});
    service.refreshExternalPackagingPreview.mockResolvedValue({...summary,id:'accepted'});
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button',{name:'Revisar prévia'}));
    const section=await screen.findByRole('region',{name:'Divergência de cliente'});
    expect(await within(section).findAllByText('JCA PLANEJADOS LTDA')).toHaveLength(2);
    expect(within(section).getAllByText('MARIA NEQUICIANE SILVA DE FARIA')).toHaveLength(2);
    expect(service.loadExternalPackagingCustomerDivergences).toHaveBeenCalledWith('import-1','sector-lsm',expect.any(AbortSignal));
    const submit=within(section).getByRole('button',{name:/Autorizar 2 linha/});
    expect(submit).toBeDisabled();
    await userEvent.type(within(section).getByLabelText('E-mail do supervisor ou administrador'),'supervisor@empresa.test');
    await userEvent.type(within(section).getByLabelText('Senha do supervisor ou administrador'),'segredo');
    expect(submit).toBeDisabled();
    await userEvent.type(within(section).getByLabelText('Justificativa da divergência de cliente'),'Cliente corrigido no Promob');
    expect(submit).toBeEnabled();
    service.loadExternalPackaging.mockResolvedValue({...base,latest:{...summary,id:'accepted'}});
    await userEvent.click(submit);
    await waitFor(()=>expect(service.authorizeExternalPackagingCustomerDivergence).toHaveBeenCalledWith({importId:'import-1',sourceRows:[12,13],reason:'Cliente corrigido no Promob',email:'supervisor@empresa.test',password:'segredo'},'sector-lsm'));
    await waitFor(()=>expect(service.refreshExternalPackagingPreview).toHaveBeenCalledWith('import-1','sector-lsm'));
    expect(service.authorizeExternalPackagingCustomerDivergence.mock.invocationCallOrder[0]).toBeLessThan(service.refreshExternalPackagingPreview.mock.invocationCallOrder[0]);
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
    await waitFor(()=>expect(screen.queryByRole('region',{name:'Divergência de cliente'})).not.toBeInTheDocument());
  });

  it('keeps the preview blocked and shows the reason when the supervisor password is refused', async () => {
    const divergent={...summary,invalid_count:1,can_apply:false,customer_divergence_count:1};
    service.loadExternalPackaging.mockResolvedValue({...base,latest:divergent});
    service.loadExternalPackagingCustomerDivergences.mockResolvedValue({import_id:'import-1',rows:[{source_row:12,order_number:'148132',source_customer:'JCA PLANEJADOS LTDA',pcp_customer:'MARIA NEQUICIANE SILVA DE FARIA'}]});
    service.authorizeExternalPackagingCustomerDivergence.mockRejectedValue(new Error('E-mail ou senha do supervisor/administrador incorretos.'));
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button',{name:'Revisar prévia'}));
    const section=await screen.findByRole('region',{name:'Divergência de cliente'});
    await within(section).findByText('JCA PLANEJADOS LTDA');
    await userEvent.type(within(section).getByLabelText('E-mail do supervisor ou administrador'),'supervisor@empresa.test');
    await userEvent.type(within(section).getByLabelText('Senha do supervisor ou administrador'),'errada');
    await userEvent.type(within(section).getByLabelText('Justificativa da divergência de cliente'),'Cliente corrigido no Promob');
    await userEvent.click(within(section).getByRole('button',{name:/Autorizar 1 linha/}));
    expect((await screen.findAllByText('E-mail ou senha do supervisor/administrador incorretos.')).length).toBeGreaterThan(0);
    expect(within(section).getByLabelText('Senha do supervisor ou administrador')).toHaveValue('');
    expect(service.refreshExternalPackagingPreview).not.toHaveBeenCalled();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });

  it('recalculates a saved preview with retained bytes and never applies it automatically', async () => {
    service.loadExternalPackaging.mockResolvedValue({...base,latest:{...summary,invalid_count:1,can_apply:false}});
    service.refreshExternalPackagingPreview.mockResolvedValue({...summary,id:'recalculated'});
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button',{name:'Revisar prévia'}));
    await userEvent.click(screen.getByRole('button',{name:'Recalcular arquivo salvo'}));
    await waitFor(()=>expect(service.refreshExternalPackagingPreview).toHaveBeenCalledWith('import-1','sector-lsm'));
    expect(service.readExternalPackagingFile).not.toHaveBeenCalled();
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  });

  it('submits selected external items together after an explicit justification', async () => {
    const rows=[{source_row:18,order_number:'146400',source_machining:'EXTERNAL-1',source_description:'PUXADOR'}, {source_row:19,order_number:'146401',source_machining:'EXTERNAL-2',source_description:'TUBO'}];
    service.loadExternalPackaging.mockResolvedValue({...base,latest:{...summary,invalid_count:2,can_apply:false},pending_rows:rows});
    service.resolveExternalPackagingMany.mockResolvedValue({...summary,id:'bulk-result'});
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    await userEvent.click(await screen.findByRole('button',{name:'Revisar prévia'}));
    await userEvent.click(screen.getByText('Revisar vários itens fora do PCP em conjunto'));
    await userEvent.click(screen.getByRole('checkbox',{name:/Linha 18/}));
    await userEvent.click(screen.getByRole('checkbox',{name:/Linha 19/}));
    await userEvent.type(screen.getByLabelText('Justificativa dos itens selecionados'),'Ferragens fornecidas fora do PCP de corte');
    await userEvent.click(screen.getByRole('button',{name:'Confirmar 2 linha(s) fora do PCP e recalcular'}));
    await waitFor(()=>expect(service.resolveExternalPackagingMany).toHaveBeenCalledWith({importId:'import-1',sourceRows:[18,19],reason:'Ferragens fornecidas fora do PCP de corte'},'sector-lsm'));
    expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
    expect(service.applyExternalPackagingChunk).not.toHaveBeenCalled();
  });

  it('shows external missing items as documented missing facts rather than completed PCP pieces', async () => {
    service.loadExternalPackaging.mockResolvedValue({...base,active:{...summary,state:'completed',external_missing_count:2,manual_component_count:3},latest:{...summary,state:'completed'},rows:[]});
    renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
    expect(await screen.findByText('2 faltante(s) fora do PCP')).toBeInTheDocument();
    expect(screen.getByText(/3 componente\(s\) mantido\(s\) faltante\(s\)/)).toBeInTheDocument();
  });

});


it('shows completion from the confirmed saved receipt and resets the progress for a new same-name file', async () => {
  const done = { ...summary, state: 'completed', processed: 3 };
  service.loadExternalPackaging.mockResolvedValue({ ...base, latest: done, active: done });
  renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
  const progress = within(screen.getByRole('complementary', { name: 'Resumo e progresso do arquivo' }));
  expect(progress.getByText('Aplicação confirmada').closest('li')).toHaveTextContent('Concluído');
  await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), selected);
  await waitFor(() => expect(service.readExternalPackagingFile).toHaveBeenCalled());
  expect(progress.getByText('Aplicação confirmada').closest('li')).toHaveTextContent('Pendente');
  expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
});

it('uses dropped files through the guarded parser and removes the draft without reactivating a saved preview', async () => {
  let finishRead;
  service.loadExternalPackaging.mockResolvedValue({ ...base, latest: summary });
  service.readExternalPackagingFile.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
  renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
  const input = screen.getByLabelText('CSV de peças ainda não embaladas');
  fireEvent.drop(input.closest('label'), { dataTransfer: { files: [selected] } });
  expect(service.readExternalPackagingFile).toHaveBeenCalledOnce();
  fireEvent.drop(input.closest('label'), { dataTransfer: { files: [selected] } });
  expect(service.readExternalPackagingFile).toHaveBeenCalledOnce();
  await act(async () => finishRead(readResult));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Remover arquivo selecionado' })).toBeEnabled());
  await userEvent.click(declaration());
  await userEvent.click(screen.getByRole('button', { name: 'Remover arquivo selecionado' }));
  expect(declaration()).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Aplicar relatório oficial' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Gerar prévia sem aplicar' })).toBeDisabled();
  expect(service.previewExternalPackaging).not.toHaveBeenCalled();
  expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
  fireEvent.drop(input.closest('label'), { dataTransfer: { files: [new File(['not a CSV'], 'outro.txt', { type: 'text/plain' })] } });
  expect(service.readExternalPackagingFile).toHaveBeenCalledOnce();
  expect(screen.getByRole('alert')).toHaveTextContent('Selecione um arquivo CSV ou TSV.');
});

it('shows mapped location and observation per source row without extending the operational mapping', async () => {
  const content = 'Lote;Pedido;Item;Quantidade;Setor;Observação\n15924;00146377;BASE-1;1;Corte;Conferir bordas';
  const contextParsed = decodeExternalCompletionCsv(new TextEncoder().encode(content));
  service.readExternalPackagingFile.mockResolvedValue({ parsed: contextParsed, mapping: contextParsed.mapping });
  renderExpanded(<ExternalPackagingPanel batchId="batch-1" sectorId="sector-lsm" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Conciliar faltantes por CSV' }));
  await userEvent.upload(screen.getByLabelText('CSV de peças ainda não embaladas'), new File([content], 'com-contexto.csv', { type: 'text/csv' }));
  await userEvent.click(screen.getByText('Localização e observação na prévia do arquivo', { exact: true }));
  expect(screen.getByRole('cell', { name: 'BASE-1', exact: true })).toBeVisible();
  expect(screen.getByRole('cell', { name: 'Corte', exact: true })).toBeVisible();
  expect(screen.getByRole('cell', { name: 'Conferir bordas', exact: true })).toBeVisible();
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Coluna: Localização', exact: true }), '-1');
  expect(screen.queryByRole('cell', { name: 'Corte', exact: true })).not.toBeInTheDocument();
  expect(screen.getByText(/não alteram o cadastro, a localização operacional ou a associação das peças/)).toBeVisible();
  await userEvent.click(declaration());
  await userEvent.click(screen.getByRole('button', { name: 'Gerar prévia sem aplicar' }));
  await waitFor(() => expect(service.previewExternalPackaging).toHaveBeenCalledOnce());
  expect(service.previewExternalPackaging.mock.calls[0][0].mapping).toEqual(contextParsed.mapping);
  expect(service.confirmExternalPackaging).not.toHaveBeenCalled();
});

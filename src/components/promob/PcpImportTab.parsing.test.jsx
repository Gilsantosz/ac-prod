import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createPcpImportSession } from '@/lib/pcpImportSession';
import PcpImportTab from './PcpImportTab';

const mock = vi.hoisted(() => ({ session: null, scope: null, requests: vi.fn(), counter: 0 }));
vi.mock('@/hooks/usePcpImportSession', async () => {
  const { useSyncExternalStore } = await import('react');
  return { usePcpImportSession: () => ({ session: mock.session, scope: mock.scope,
    state: useSyncExternalStore(mock.session.subscribe, mock.session.getSnapshot) }) };
});
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: () => ({ select: () => ({ in: mock.requests }) }) } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({sectorRuntime:{snapshot:()=>({enabled:true,context:{id:mock.scope?.sectorId,generation:mock.scope?.generation,accountId:mock.scope?.accountId}})}}));
vi.mock('./PcpImagesPanel', () => ({ default: () => <div>Imagens PCP</div> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const workers = [];
const rows = (label = 'Painel edi') => [Object.assign(Array(33).fill(''), {
  0: 'PCP', 1: 'AMBIENTE', 2: 'CLIENTE', 5: '560', 6: '169', 7: '18', 11: label,
  12: '1', 13: '000123.USI', 15: 'USINAGEM-A', 16: 'USINAGEM-B', 25: '15921',
  26: 'CORTAR-BORDEAR-USINAR', 28: '146390',
})];
const file = name => ({ name, size: 50, arrayBuffer: async () => new ArrayBuffer(50) });
const makeSession = () => {
  const session = createPcpImportSession(`parse-test-${++mock.counter}`, {
    persistence: { load: async () => null }, runExclusive: async (_, run) => run(),
  });
  session.set('restoring', false);
  return session;
};
const answer = async (worker, rawRows = rows()) => {
  await act(async () => { worker.onmessage({ data: { rawRows } }); });
};
beforeEach(() => {
  workers.length = 0;
  mock.session = makeSession();
  mock.scope = { accountId: 'actor', sectorId: 'one', generation: 1 };
  mock.requests.mockReset().mockResolvedValue({ data: [] });
  vi.stubGlobal('Worker', class {
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() { workers.push(this); }
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('opens the original multiple-file picker below the cutting-plan field without starting an import', () => {
  const { container } = render(<PcpImportTab />);
  const picker = screen.getByLabelText('Selecionar plano e imagens');
  const open = vi.spyOn(picker, 'click').mockImplementation(() => {});
  const button = screen.getByRole('button', { name: 'Selecionar arquivos', exact: true });
  const panel = container.querySelector('.pcp-cutting-plan-panel');
  expect(panel).toContainElement(button);
  expect(container.querySelector('.pcp-upload-dropzone')).not.toContainElement(button);
  expect(panel.querySelector('.pcp-cutting-plan-files').compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(picker).toHaveAttribute('multiple');
  fireEvent.click(button);
  expect(open).toHaveBeenCalledOnce();
  expect(mock.session.getSnapshot().files).toEqual([]);
  expect(mock.requests).not.toHaveBeenCalled();
  expect(workers).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Lote já importado', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Selecionar arquivos', exact: true }));
  expect(open).toHaveBeenCalledTimes(2);
});

it('keeps the dropped files after the browser revokes its FileList', async () => {
  const { container } = render(<PcpImportTab />);
  const plan = file('drop.csv'), image = file('00012345.PNG');
  const files = { 0: plan, 1: image, length: 2 };
  fireEvent.drop(container.querySelector('.pcp-upload-dropzone'), { dataTransfer: { files } });
  // DataTransfer enters protected mode as soon as the drop event ends.
  delete files[0];
  delete files[1];
  files.length = 0;
  await waitFor(() => expect(workers).toHaveLength(1));
  await answer(workers[0]);
  await waitFor(() => expect(mock.session.getSnapshot().fileItems[0]?.preview?.file_name).toBe(plan.name));
  expect(mock.session.getSnapshot().images).toEqual([image]);
});

it('separates a plan and images from one selection, shows validation and avoids duplicate image selection', async () => {
  render(<PcpImportTab />);
  const plan=file('mixed.csv'), image=file('00012345.PNG');
  fireEvent.change(screen.getByLabelText('Selecionar plano e imagens'), { target:{files:[plan,image]} });
  await waitFor(() => expect(workers).toHaveLength(1));
  expect(await screen.findByRole('progressbar',{name:'Preparando arquivos'})).not.toHaveAttribute('aria-valuenow');
  expect(mock.session.getSnapshot().files).toEqual([plan]);
  expect(mock.session.getSnapshot().images).toEqual([image]);
  const imported=rows(); imported[0][23]='00012345.PNG';
  await answer(workers[0],imported);
  const importButton = await screen.findByRole('button',{name:/Importar 1 Arquivo.*1 Peças/});
  await waitFor(() => expect(importButton).toBeEnabled());
  expect(screen.getByText(/2 arquivo\(s\) selecionado\(s\) · 1 imagem\(ns\) vinculada\(s\)/)).toBeVisible();
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Selecionar plano e imagens'),{target:{files:[image]}});
  await waitFor(() => expect(screen.getByLabelText('Selecionar plano e imagens')).toBeEnabled());
  expect(mock.session.getSnapshot().images).toEqual([image]);
  expect(workers).toHaveLength(1);
});

it('accepts images before a plan and never parses images or an unsupported file as a cutting plan', async () => {
  render(<PcpImportTab />);
  fireEvent.drop(screen.getByText('Arraste o plano de corte e as imagens aqui').parentElement.parentElement,
    {dataTransfer:{files:[file('drawing.webp'),file('ignored.pdf')]}});
  await waitFor(() => expect(mock.session.getSnapshot().images.map(x=>x.name)).toEqual(['drawing.webp']));
  expect(mock.session.getSnapshot().files).toEqual([]);
  expect(mock.requests).not.toHaveBeenCalled();
  expect(workers).toHaveLength(0);
  expect(screen.getByText('Aguardando plano de corte')).toBeVisible();
});

it('keeps an existing-lot image upload separate from a new plan import', async () => {
  render(<PcpImportTab />);
  fireEvent.click(screen.getByRole('button',{name:'Lote já importado'}));
  fireEvent.change(screen.getByLabelText('Selecionar plano e imagens'),{target:{files:[file('new.csv'),file('drawing.bmp')]}});
  expect(mock.session.getSnapshot().files).toEqual([]);
  await waitFor(() => expect(mock.session.getSnapshot().images.map(x=>x.name)).toEqual(['drawing.bmp']));
  expect(workers).toHaveLength(0);
  expect(screen.getByRole('button',{name:'Lote já importado'})).toHaveAttribute('aria-pressed','true');
});

it('keeps navigation responsive while parsing and publishes the same guarded PCP identity and machining sides', async () => {
  const click = vi.fn();
  render(<><button onClick={click}>Navegar</button><PcpImportTab preselectedFile={file('worker.csv')} clearPreselected={vi.fn()} /></>);
  await waitFor(() => expect(workers).toHaveLength(1));
  expect(mock.session.getSnapshot().loading).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Navegar' }));
  expect(click).toHaveBeenCalledTimes(1);
  expect(mock.requests).not.toHaveBeenCalled();
  await answer(workers[0]);
  await screen.findByRole('button', { name: /Importar 1 Arquivo.*1 Peças/ });
  expect(mock.session.getSnapshot().fileItems[0].preview.validRows[0]).toMatchObject({
    pieceCode: '000123.USI', machiningCode: 'USINAGEM-A', machiningSideA: 'USINAGEM-A',
    machiningSideB: 'USINAGEM-B', machiningSource: 'pcp:P/Q', physicalBarcode: '', manualJoinery: false,
  });
  expect(workers[0].terminate).toHaveBeenCalledTimes(1);
});

it('continues preparation after route unmount and returns to the same completed preview', async () => {
  const source = file('resume.csv');
  const first = render(<PcpImportTab preselectedFile={source} clearPreselected={vi.fn()} />);
  await waitFor(() => expect(workers).toHaveLength(1));
  const previousSession = mock.session;
  first.unmount();
  expect(workers[0].terminate).not.toHaveBeenCalled();
  expect(previousSession.getSnapshot().loading).toBe(true);
  await answer(workers[0], rows('Preparado em segundo plano'));
  await waitFor(()=>expect(previousSession.getSnapshot().loading).toBe(false));
  render(<PcpImportTab />);
  await screen.findByRole('button', { name: /Importar 1 Arquivo.*1 Peças/ });
  expect(workers).toHaveLength(1);
  expect(previousSession.getSnapshot().fileItems[0].preview.validRows[0].pieceName).toBe('Preparado em segundo plano');
});

it('never publishes the old preview into another sector after a scope change', async () => {
  const tree = render(<PcpImportTab preselectedFile={file('old-sector.csv')} clearPreselected={vi.fn()} />);
  await waitFor(() => expect(workers).toHaveLength(1));
  const oldSession = mock.session;
  mock.session = makeSession();
  mock.scope = { accountId: 'actor', sectorId: 'two', generation: 2 };
  tree.rerender(<PcpImportTab />);
  await waitFor(() => expect(workers[0].terminate).toHaveBeenCalledTimes(1));
  await answer(workers[0]);
  expect(oldSession.getSnapshot().fileItems).toEqual([]);
  expect(oldSession.getSnapshot().loading).toBe(false);
  expect(mock.session.getSnapshot().files).toEqual([]);
  expect(mock.session.getSnapshot().fileItems).toEqual([]);
  expect(mock.requests).not.toHaveBeenCalled();
});

it('cancels a superseded file and only accepts the latest selected source', async () => {
  const tree = render(<PcpImportTab preselectedFile={file('first.csv')} clearPreselected={vi.fn()} />);
  await waitFor(() => expect(workers).toHaveLength(1));
  tree.rerender(<PcpImportTab preselectedFile={file('second.csv')} clearPreselected={vi.fn()} />);
  await waitFor(() => expect(workers).toHaveLength(2));
  expect(workers[0].terminate).toHaveBeenCalledTimes(1);
  await answer(workers[0], rows('Resultado antigo'));
  expect(mock.session.getSnapshot().fileItems).toEqual([]);
  await answer(workers[1]);
  await screen.findByRole('button', { name: /Importar 1 Arquivo.*1 Peças/ });
  expect(mock.session.getSnapshot().fileItems.map(item => item.file.name)).toEqual(['second.csv']);
});

it('finishes duplicate checking in the owned session after navigation away', async () => {
  let resolve;
  mock.requests.mockImplementation(() => new Promise(done => { resolve = done; }));
  const tree = render(<PcpImportTab preselectedFile={file('duplicates.csv')} clearPreselected={vi.fn()} />);
  await waitFor(() => expect(workers).toHaveLength(1));
  await answer(workers[0]);
  await waitFor(() => expect(mock.requests).toHaveBeenCalledTimes(1));
  const session = mock.session;
  tree.unmount();
  await act(async () => { resolve({ data: [] }); });
  await waitFor(()=>expect(session.getSnapshot().loading).toBe(false));
  expect(session.getSnapshot().fileItems).toHaveLength(1);
});

it('keeps grouped customer/order totals and invalid rows while avoiding repeated full-row aggregation', async () => {
  render(<PcpImportTab preselectedFile={file('groups.csv')} clearPreselected={vi.fn()} />);
  await waitFor(() => expect(workers).toHaveLength(1));
  const first = rows()[0];
  const second = Object.assign([...first], { 2: 'CLIENTE 2', 11: 'SORRENTO', 12: '2', 13: '000124.USI', 28: '146391' });
  const third = Object.assign([...second], { 11: 'Componente sem código', 12: '3', 13: '' });
  await answer(workers[0], [first, second, third]);
  await waitFor(() => expect(mock.session.getSnapshot().fileItems).toHaveLength(1));
  expect(mock.session.getSnapshot().fileItems[0].preview).toMatchObject({
    total_lines: 3, total_pieces: 3, valid_lines: 2, valid_pieces: 2, error_lines: 1,
    unlabelled_routed_lines: 1, manual_joinery_lines: 1, lots_count: 2, orders_count: 2,
    customers_count: 2, covers_count: 2,
    groups: [expect.objectContaining({ clientLotCode: '146391', pieces: 2, validPieces: 1, manualJoineryPieces: 1 }),
      expect.objectContaining({ clientLotCode: '146390', pieces: 1, validPieces: 1, manualJoineryPieces: 0 })],
    errors: [expect.objectContaining({ row_number: 3, errors: expect.arrayContaining([expect.stringMatching(/Linha sem código de barras/)]) })],
  });
});
